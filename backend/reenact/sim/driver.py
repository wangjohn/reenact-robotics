"""The driver layer. This is the only code that moves the arm, and it rejects any
motion outside the limits it publishes in its reference.

It is shaped like a Model Hardware Standard driver (a reference listing capabilities
and enforced limits) but does not use the standard.
"""

from __future__ import annotations

import contextlib
import itertools
import math

import mujoco
import numpy as np

from .model import FINGER_OPEN, TIPS_BELOW_TCP
from .world import FINGER_CLEARANCE, FPS, HOME, World

REFERENCE = {
    "device": "simulated-ur5e",
    "version": 2,  # raise it when the driver comes to refuse moves it made before: skills last run on an older one are flagged
    "kind": "simulation",
    "simulator": f"MuJoCo {mujoco.__version__}",
    "capabilities": ["move_to", "grip", "move_until", "wait"],
    "grasp": "two parallel fingers; a closed grip holds what is between them rigidly, so the wrist can tilt it",
    "tool": "points down, turned about the vertical by yaw, and tilted about the finger axis by up to 90 degrees",
    "limits": {
        "workspace": {"min": [-0.6, 0.15, 0.008], "max": [0.6, 0.8, 0.6]},
        "max_speed_m_s": 0.5,
        "max_tilt_deg": 90,
    },
}

TRAVEL_HEIGHT = 0.3
MIN_GRASP_HEIGHT = TIPS_BELOW_TCP + 0.002  # the tool point no lower: fingertips just off the surface under a flat thing
RELEASE_GAP = 0.003  # a placed thing is let go this far above the surface
APPROACH = 0.04  # meters: the last stretch down to a target, taken slowly
APPROACH_SPEED = 0.12  # meters a second
MAX_DROP = 0.02  # or up to this much higher, if the fingers cannot go lower
MAX_BIN_DROP = 0.08  # or this much, over a bin with things sticking up from it
CLEARANCE = 0.06  # travel at least this far above where the move ends
INK_GAP = 0.003  # a marker's tip this close to a sheet leaves ink: the arm counts as arrived within 2 mm, so less would clip the start of a stroke
INK_STEP = 0.0025  # a dragged marker leaves a mark this often
INK_LENGTH = "0.6 m"  # what one marker's ink dots (model.INK_DOTS) come to at that spacing
STAND_TILT = -90.0  # tilted this way, the UR5e's wrist sits above the tool, not between it and the table
PLAN_BUDGET = 40  # most straight lines and swings tried while planning one series of moves
SWING_SPEED = 1.5  # radians a second: the fastest joint, swinging to another arm pose
REHEARSE_MARGIN = 0.001  # meters: how near a rehearsed arm may come to something before it counts as touching
GRASP_CLEARANCES = (FINGER_CLEARANCE, FINGER_CLEARANCE / 2)  # meters each side: how far past a thing the fingers open to grasp it
MOVES_ASIDE = 2  # at most this many things are set out of the way to reach one the fingers cannot get around
ASIDE_GAP = 0.04  # meters: a thing set out of the way is at least this far from everything else, and from the workspace's edge
FINGER_REACH = 0.012  # half the width of a fingertip pad: how close to a thing's end a grasp can be


class DriverError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _half_turn(degrees: float) -> float:
    """The same gripper pose within -90..90 degrees (it looks the same turned half way round), so the wrist never winds up."""
    return (degrees + 90) % 180 - 90


def tool_frame(yaw: float, tilt: float = 0.0) -> np.ndarray:
    """The tool's orientation: pointing straight down with the fingers opening along the yaw direction, then tilted
    by `tilt` degrees about the finger axis. Columns: finger axis, the other side axis, approach (where it points)."""
    c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    down = np.array([[c, s, 0], [s, -c, 0], [0, 0, -1.0]])
    ct, st = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    return down @ np.array([[1, 0, 0], [0, ct, -st], [0, st, ct]])


def _check_limits(target: np.ndarray, speed: float, tilt: float) -> None:
    """Every motion, planned or not, stays inside the limits the reference publishes."""
    limits = REFERENCE["limits"]
    if speed <= 0 or speed > limits["max_speed_m_s"] + 1e-9:
        raise DriverError("over_speed", f"Speed {speed} m/s exceeds the limit of {limits['max_speed_m_s']} m/s")
    lo, hi = np.array(limits["workspace"]["min"]), np.array(limits["workspace"]["max"])
    if np.any(target < lo - 1e-9) or np.any(target > hi + 1e-9):
        raise DriverError("outside_workspace", f"Target {np.round(target, 3).tolist()} is outside the workspace")
    if abs(tilt) > limits["max_tilt_deg"] + 1e-9:
        raise DriverError("over_tilt", f"Tilt {tilt} degrees is beyond the limit of {limits['max_tilt_deg']}")


class Driver:
    """Moves the arm. Low-level motions (move_to, grip, move_until, wait) are all a program needs; pick, place,
    push and draw are routines built from them, kept here because every skill uses them."""

    def __init__(self, world: World, keep_clear=()):
        """keep_clear: points of the table (x, y) the task puts things at. Nothing is set out of the way there."""
        self.world = world
        self.keep_clear = [np.asarray(spot, dtype=float) for spot in keep_clear]
        self._ik_data = mujoco.MjData(world.model)
        self._pen_at: np.ndarray | None = None  # the last mark of the stroke being drawn, while a marker is down on a sheet
        self._pen_down: np.ndarray | None = None  # where its tip was the last time it was down
        self._q = world.data.qpos[:6].copy()  # last commanded arm joints
        self._rest = self._q.copy()  # the arm's pose at the start: elbow up, out of the way
        m = world.model
        self._robot = frozenset(b for b in range(m.nbody) if m.body(b).name.startswith("robot/") and m.body(b).name != "robot/base")
        self._hand = frozenset(b for b in self._robot if m.body(b).name in ("robot/gripper", "robot/finger_left", "robot/finger_right"))
        # By body id: its name, and whether planning must keep clear of it (the table and every thing)
        self._names = [m.body(b).name for b in range(m.nbody)]
        self._solid = [n == "world" or world.scene.thing(n) is not None for n in self._names]
        self._leaving: str | None = None  # a thing just let go of, that the fingers may brush while backing off it
        self.yaw = 0.0  # gripper rotation about the vertical, degrees
        self.tilt = 0.0  # gripper tilt about its finger axis, degrees; 0 points straight down

    @property
    def joints(self) -> np.ndarray:
        """The arm's joints as last commanded."""
        return self._q.copy()

    @property
    def position(self) -> np.ndarray:
        return self.world.tcp

    # --- inverse kinematics -----------------------------------------------------

    def _solve(self, target: np.ndarray, yaw: float, tilt: float, seed: np.ndarray) -> np.ndarray:
        """Damped least squares on the tool position and orientation (see tool_frame)."""
        m, d = self.world.model, self._ik_data
        site = self.world.tcp_site
        want = np.zeros(4)
        mujoco.mju_mat2Quat(want, tool_frame(yaw, tilt).reshape(9))
        q = seed.copy()
        jacp, jacr = np.zeros((3, m.nv)), np.zeros((3, m.nv))
        quat, conj, diff, rot = np.zeros(4), np.zeros(4), np.zeros(4), np.zeros(3)
        lo, hi = m.jnt_range[:6, 0], m.jnt_range[:6, 1]
        for _ in range(100):
            d.qpos[:6] = q
            mujoco.mj_kinematics(m, d)
            mujoco.mj_comPos(m, d)
            dp = target - d.site_xpos[site]
            mujoco.mju_mat2Quat(quat, d.site_xmat[site])
            mujoco.mju_negQuat(conj, quat)
            mujoco.mju_mulQuat(diff, want, conj)
            mujoco.mju_quat2Vel(rot, diff, 1.0)
            if np.linalg.norm(dp) < 2e-4 and np.linalg.norm(rot) < 2e-3:
                return q
            mujoco.mj_jacSite(m, d, jacp, jacr, site)
            jac = np.vstack([jacp[:, :6], jacr[:, :6]])
            dq = jac.T @ np.linalg.solve(jac @ jac.T + 1e-4 * np.eye(6), np.hstack([dp, rot]))
            q = np.clip(q + np.clip(dq, -0.3, 0.3), lo, hi)
        raise DriverError("unreachable", f"The arm cannot reach {np.round(target, 3).tolist()} with the tool tilted {round(tilt)} degrees")

    # --- raw motion: every move goes through here -------------------------------

    def move_to(self, target, yaw: float | None = None, speed: float | None = None, tilt: float | None = None) -> None:
        """Move the tool point in a straight line to a target, turning and tilting the tool on the way."""
        speed = REFERENCE["limits"]["max_speed_m_s"] if speed is None else speed
        target = np.asarray(target, dtype=float)
        end_tilt = self.tilt if tilt is None else float(tilt)
        _check_limits(target, speed, end_tilt)
        try:
            frames = list(self._path(self.position, self.yaw, self.tilt, self._q, target, yaw, end_tilt, speed))
        except DriverError:  # no straight line (a wrist joint at its end, say): swing to another arm pose if clear
            self.follow(self.plan([(target, yaw, end_tilt, speed)]))
            return
        self.follow([(target, frames)])

    def _settle(self, target) -> None:
        for _ in range(FPS):  # let the arm settle on the target
            if np.linalg.norm(self.position - target) < 0.002:
                return
            self._step()
        if np.linalg.norm(self.position - target) > 0.01:
            raise DriverError("blocked", f"The arm could not get to {np.round(target, 3).tolist()}; something is in the way")

    def _path(self, start, start_yaw, start_tilt, seed, target, yaw, end_tilt, speed):
        """The joints, step by step, that move the tool in a straight line from one pose to another: (yaw, tilt,
        joints) for each frame. Pointing straight down, the gripper looks the same turned half way round, so then
        it takes the shorter turn."""
        start, target = np.asarray(start, dtype=float), np.asarray(target, dtype=float)
        end_yaw = start_yaw if yaw is None else (self._down_turn(start_yaw, yaw, seed) if end_tilt == 0 == start_tilt else yaw)
        steps = max(1, math.ceil(np.linalg.norm(target - start) / (speed / FPS)),
                    math.ceil(abs(end_yaw - start_yaw) / (90 / FPS)), math.ceil(abs(end_tilt - start_tilt) / (90 / FPS)))
        q = seed
        for i in range(1, steps + 1):
            y = start_yaw + (end_yaw - start_yaw) * i / steps
            t = start_tilt + (end_tilt - start_tilt) * i / steps
            q = self._solve(start + (target - start) * i / steps, y, t, q)
            yield y, t, q

    def _down_turn(self, start_yaw: float, yaw: float, seed) -> float:
        """Pointing straight down, the gripper looks the same turned half way round: of the yaws that look like
        `yaw`, the nearest to start_yaw that keeps the last wrist joint inside its range (turning the tool about
        the vertical turns that joint one way or the other, by the same angle)."""
        m, d = self.world.model, self._ik_data
        d.qpos[:6] = seed
        mujoco.mj_kinematics(m, d)
        sense = 1.0 if d.xaxis[5][2] > 0 else -1.0  # with the joint axis pointing down, turning the tool up turns it down
        lo, hi = m.jnt_range[5] + [0.3, -0.3]
        options = sorted((yaw + k * 180 for k in range(-4, 5)), key=lambda y: abs(y - start_yaw))
        for option in options:
            if lo <= seed[5] + sense * math.radians(option - start_yaw) <= hi:
                return option
        return options[0]

    def plan(self, moves, swing: bool = True, allowed=frozenset()) -> list[tuple[np.ndarray, list]]:
        """Work out a series of moves on the arm alone, without moving anything, and check them against everything
        where it is now. Each move is (target, yaw, tilt), None keeping the yaw or tilt, and an optional speed: a
        straight line of the tool point. Where a straight line cannot be made (out of reach, or the arm or what it
        holds would touch the table, another thing or the arm), or where it leaves the arm posed so that a later
        move cannot be made, the arm may instead swing its joints to another pose holding the tool the same way
        at that move's target. Returns each move's target and its frames, for follow(); raises
        DriverError("unreachable") naming the first problem if no way through is found."""
        robot = self._robot
        with self._rehearsing():
            # What it touches already (a thing just let go of, the one beside what it just picked) it may move away from.
            touching = self._touching(self._q, robot) | set(allowed)
            budget = [PLAN_BUDGET if swing else 0]
            return self._plan(list(moves), 0, (self.position, self.yaw, self.tilt, self._q), robot, (touching, set(allowed)), budget)

    @contextlib.contextmanager
    def _rehearsing(self):
        """While working a move out: the arm sags and lags a little behind its commands, so a near miss counts as a touch."""
        m = self.world.model
        margins = m.geom_margin.copy()
        m.geom_margin[np.isin(m.geom_bodyid, list(self._robot))] = REHEARSE_MARGIN
        try:
            yield
        finally:
            m.geom_margin[:] = margins

    def _plan(self, moves, i, state, robot, touches, budget) -> list[tuple[np.ndarray, list]]:
        """touches: what the arm may touch on its first move (what it starts against), and on every move (the paper
        it draws on)."""
        if i == len(moves):
            return []
        pos, yaw, tilt, q = state
        target, want_yaw, want_tilt, *rest = moves[i]
        speed = rest[0] if rest else REFERENCE["limits"]["max_speed_m_s"]
        target = np.asarray(target, dtype=float)
        want_tilt = tilt if want_tilt is None else float(want_tilt)
        _check_limits(target, speed, want_tilt)
        allowed = touches[0] if i == 0 else touches[1]
        problem = None
        try:
            straight = list(self._path(pos, yaw, tilt, q, target, want_yaw, want_tilt, speed))
            problem = next(filter(None, (self._touches(f[2], robot, allowed) for f in straight)), None)
        except DriverError as error:
            straight, problem = [], str(error)
        options = iter([straight]) if not problem else iter(())
        end_yaw = straight[-1][0] if straight else (yaw if want_yaw is None else want_yaw)
        if budget[0] > 0:
            # A swing may not pass through what the arm starts against, only a straight line out from it.
            options = itertools.chain(options, self._swings(q, yaw, tilt, target, end_yaw, want_tilt, robot, touches[1]))
        for frames in options:
            budget[0] -= 1
            try:
                return [(target, frames), *self._plan(moves, i + 1, (target, *frames[-1]), robot, touches, budget)]
            except DriverError as error:
                problem = problem or str(error)
            if budget[0] < 0:
                break
        raise DriverError("unreachable", problem or "No clear way for the arm was found")

    def _swings(self, q, yaw, tilt, target, end_yaw, end_tilt, robot, allowed):
        """Frames that swing the joints from q to other arm poses holding the tool at the target, turned and tilted
        so, without touching anything on the way, nearest first. Other poses are found by starting the solver from
        the wrist joints turned each other way they can be, unwound, and from the arm's starting pose."""
        seeds = []
        unwound = q.copy()
        unwound[3:] = (unwound[3:] + math.pi) % (2 * math.pi) - math.pi
        for base, d3, sign4, d5 in itertools.product((q, unwound, self._rest), (0, math.pi, -math.pi), (1, -1), (0, math.pi, -math.pi)):
            seed = base.copy()
            seed[3] += d3
            seed[4] *= sign4
            seed[5] += d5
            seeds.append(seed)
        options = [q]  # the current pose is not a swing
        for seed in seeds:
            try:
                end = self._solve(target, end_yaw, end_tilt, seed)
            except DriverError:
                continue
            if not any(np.abs(end - other).max() < 0.05 for other in options):
                options.append(end)
        for end in sorted(options[1:], key=lambda e: np.abs(e - q).max()):
            steps = max(1, math.ceil(np.abs(end - q).max() / (SWING_SPEED / FPS)))
            frames = [(yaw + (end_yaw - yaw) * i / steps, tilt + (end_tilt - tilt) * i / steps, q + (end - q) * i / steps)
                      for i in range(1, steps + 1)]
            if not any(self._touches(f[2], robot, allowed) for f in reversed(frames)):  # the end first: it is the likeliest touch
                yield frames

    def _touching(self, q, robot) -> set[str]:
        """The things the arm or what it holds touches with its joints at q."""
        found = set()
        while (touch := self._touch(q, robot, found)) and touch[0] != "itself":
            found.add(touch[0])
        return found

    def _touches(self, q, robot, allowed=frozenset()) -> str | None:
        """What the arm or what it holds would touch with its joints at q, as a sentence, or None. Things named in
        allowed (the table is "world") are left out."""
        touch = self._touch(q, robot, allowed)
        return touch and touch[1]

    def _touch(self, q, robot, allowed) -> tuple[str, str] | None:
        """The name of the first thing touched ("world" for the table, "itself" for the arm), and a sentence."""
        w = self.world
        m, d = w.model, self._ik_data
        d.qpos[:] = w.data.qpos
        d.qpos[:6] = q
        held = m.body(w.held).id if w.held else None
        if held is not None:  # the held thing goes where the tool takes it
            mujoco.mj_kinematics(m, d)
            site, tool = w.tcp_site, w.data.site_xmat[w.tcp_site].reshape(3, 3)
            turn = d.site_xmat[site].reshape(3, 3) @ tool.T
            adr = m.jnt_qposadr[m.body_jntadr[held]]
            d.qpos[adr:adr + 3] = d.site_xpos[site] + turn @ (w.data.xpos[held] - w.data.site_xpos[site])
            mujoco.mju_mat2Quat(d.qpos[adr + 3:adr + 7], (turn @ w.data.xmat[held].reshape(3, 3)).reshape(9))
        mujoco.mj_forward(m, d)
        if not d.ncon:
            return None
        bodies = m.geom_bodyid[np.array([[c.geom1, c.geom2] for c in d.contact[: d.ncon]])]
        near = np.array([c.dist < REHEARSE_MARGIN for c in d.contact[: d.ncon]])
        for (a, b), close in zip(bodies.tolist(), near):
            if not close:
                continue
            carrying = {a, b} & (robot | {held})
            if not carrying or ({a, b} <= robot | {held} and held in (a, b)):
                continue
            if a in robot and b in robot:
                return "itself", "The arm would touch itself"
            other = b if a in carrying else a
            name = self._names[other]
            if self._solid[other] and name not in allowed:
                return name, f"{'The arm' if carrying & robot else w.held} would touch {'the table' if name == 'world' else name}"
        return None

    def follow(self, segments) -> None:
        """Make planned moves (see plan)."""
        for target, frames in segments:
            for self.yaw, self.tilt, self._q in frames:
                self._step()
            self._settle(target)

    def _step(self) -> None:
        w = self.world
        w.advance(self._q, 1 / FPS)
        pushing = w.grip == 0 and not w.held  # closed, empty fingers are a pusher
        hits = [h for h in w.arm_contacts() if not (pushing and h != "table" and not w.thing(h).fixed) and h != self._leaving]
        if hits:
            raise DriverError("collision", f"The gripper would collide with {hits[0]}")
        pressed = w.pressed_into() if w.held else None
        if pressed:
            raise DriverError("collision", f"{w.held} would be pressed into {pressed}")
        if w.held and w.thing(w.held).marks:
            self._ink(w.held)

    def _ink(self, name: str) -> None:
        """A held marker leaves ink where its lower end touches a sheet: a mark where it comes down, then one every
        INK_STEP along the way it is dragged, however fast it moves (a mark per step of time left gaps while the arm sped up)."""
        w = self.world
        tip = w.tip(name)
        if not any(t.shape == "sheet" and t.covers(tip[:2]) and tip[2] - w.top(t.name) < INK_GAP for t in w.scene.things):
            if self._pen_at is not None:  # lifted: the line runs to where the tip last was, so a closed shape closes
                w.mark(self._pen_down, name)
            self._pen_at = None
            return
        here, spots = np.array(tip[:2]), []
        self._pen_down = here
        if self._pen_at is None:
            spots, self._pen_at = [here], here
        while np.linalg.norm(here - self._pen_at) >= INK_STEP:
            self._pen_at = self._pen_at + (here - self._pen_at) / np.linalg.norm(here - self._pen_at) * INK_STEP
            spots.append(self._pen_at)
        for spot in spots:
            if not w.mark(spot, name):
                raise DriverError("no_ink", f"{name} ran out of ink: it holds about {INK_LENGTH} of line. Draw less, or smaller")

    def wait(self, seconds: float) -> None:
        for _ in range(max(1, round(seconds * FPS))):
            self.world.advance(self._q, 1 / FPS)

    def open_to(self, width: float) -> None:
        """Open (or close) the empty fingers to a width between their tips, in meters, at most as wide as they go."""
        w = self.world
        if w.held:
            raise DriverError("already_holding", f"The gripper is holding {w.held}; open it to let go first")
        w.grip = float(np.clip(width / 2, 0.0, FINGER_OPEN))
        self.wait(0.2)

    def grip(self, close: bool) -> str | None:
        """Close the fingers: a movable thing between them is held rigidly, and with nothing between them the closed
        fingers can push things. Open them: let go. Returns what is held."""
        w = self.world
        if not close:
            w.let_go()
            self.wait(0.2)
            return None
        if w.held:
            return w.held
        between = w.between_fingers()
        if between:
            self._fits(between)
            w.hold(between)
        else:
            w.grip = 0.0
        self.wait(0.2)
        return between

    def move_until(self, direction, max_distance: float, speed: float = 0.05) -> float:
        """Move the tool along a direction until the gripper or what it holds touches something, at most
        max_distance meters. Returns how far it went. Raises if nothing was touched."""
        w = self.world
        way = np.asarray(direction, dtype=float)
        if np.linalg.norm(way) < 1e-9:
            raise DriverError("no_direction", "move_until needs a direction")
        way = way / np.linalg.norm(way)
        start = self.position
        step = speed / FPS
        for i in range(1, math.ceil(max_distance / step) + 1):
            target = start + way * min(i * step, max_distance)
            try:
                self.move_to(target, speed=speed)
            except DriverError as error:
                if error.code not in ("collision", "blocked"):
                    raise
                return float(np.linalg.norm(self.position - start))
            if w.touching():
                return float(np.linalg.norm(self.position - start))
        raise DriverError("no_contact", f"Touched nothing within {max_distance} m")

    def go(self, target, yaw: float | None = None, tilt: float | None = None, *, straight: bool = False,
           speed: float | None = None) -> None:
        """The low-level move a program makes: straight there (which may push things on the way, as when sliding
        or pushing something), or up, over and down without touching anything (see travel_to)."""
        if straight:
            self.move_to(target, yaw, speed=speed, tilt=tilt)
        else:
            self.travel_to(target, yaw, tilt, speed=speed)

    def travel_to(self, target, yaw: float | None = None, tilt: float | None = 0.0, speed: float | None = None) -> None:
        """Lift, travel at a safe height, turn and tilt over the target, then descend: planned and checked first
        (see plan), so the arm swings to another pose if it must rather than hitting something on the way."""
        target = np.asarray(target, dtype=float)
        here = self.position
        height = max(TRAVEL_HEIGHT, target[2] + CLEARANCE)  # over a tall stack, travel higher
        moves = []
        if np.linalg.norm(here[:2] - target[:2]) > 1e-4:
            moves = [([here[0], here[1], height], None, None), ([target[0], target[1], height], None, None)]
        # Turn and tilt high over the spot: a long move while tilting can swing the elbow into the wrist.
        # Come down fast, then slowly for the last few centimeters, where the arm must not overshoot or lag.
        near = [target[0], target[1], min(max(height, here[2]), target[2] + APPROACH)]
        moves += [([target[0], target[1], max(height, here[2])], yaw, tilt), (near, None, None),
                  (target, None, None, APPROACH_SPEED if speed is None else speed)]
        self.follow(self.plan(moves))

    # --- routines built from the motions above ------------------------------------

    def _fits(self, name: str) -> None:
        width = min(self.world.thing(name).size[:2])
        if width > 2 * FINGER_OPEN:
            raise DriverError("too_wide", f"{name} is {width * 100:.0f} cm across, wider than the gripper opens ({2 * FINGER_OPEN * 100:.0f} cm)")

    def _grasps(self, name: str, along: float = 0.0):
        """The ways to grasp a thing from above, best first, as (tool point, yaw), the fingers opened for each as it
        comes. Where its neighbors leave little room the fingers open less, or grasp a long thing nearer an end."""
        w = self.world
        thing = w.thing(name)
        self._fits(name)
        yaw = w.yaw(name) + (0 if thing.size[0] <= thing.size[1] else 90)
        end = max(thing.size[:2]) / 2 - FINGER_REACH
        for shift, clearance in itertools.product((0.0, end, -end) if along == 0 and end > FINGER_REACH else (along,), GRASP_CLEARANCES):
            self.open_to(min(thing.size[:2]) + 2 * clearance)  # no wider than it needs: its neighbors stay put
            p = w.position(name) + w.length_axis(name) * shift
            yield np.array([p[0], p[1], max(p[2], w.surface_height(p[:2], ignore=name) + MIN_GRASP_HEIGHT)]), yaw

    def _hand_touches(self, target, yaw: float) -> tuple[str, str] | None:
        """What the gripper would touch with the tool point at a target, pointing down: its name and a sentence, or None."""
        with self._rehearsing():
            try:
                return self._touch(self._solve(np.asarray(target), yaw, 0.0, self._q), self._hand, frozenset())
            except DriverError:
                return None  # not reachable from this pose: the planner looks for another

    def no_room(self, name: str, along: float = 0.0) -> str | None:
        """Why the fingers cannot get around a movable thing where it lies, or None if there is room for a grasp.
        Only the fingers move."""
        problems = [self._hand_touches(grasp, yaw) for grasp, yaw in self._grasps(name, along)]
        return problems[0][1] if all(problems) else None

    def _spot_aside(self, name: str) -> np.ndarray:
        """A clear point of the table to set a thing down out of the way: the nearest to where it lies that is well
        clear of every other thing and of the places the task puts things (keep_clear)."""
        w = self.world
        workspace = REFERENCE["limits"]["workspace"]
        lo, hi = np.array(workspace["min"][:2]) + ASIDE_GAP, np.array(workspace["max"][:2]) - ASIDE_GAP

        def radius(thing):  # of the circle its footprint fits in
            return np.linalg.norm(thing.size[:2]) / 2

        taken = [(w.position(t.name)[:2], radius(t)) for t in w.scene.things if t.name != name] + [(spot, 0.0) for spot in self.keep_clear]
        room = radius(w.thing(name)) + ASIDE_GAP
        here = w.position(name)[:2]
        for reach, turn in itertools.product(np.arange(0.08, 0.4, 0.04), np.radians(range(0, 360, 30))):
            spot = here + reach * np.array([math.cos(turn), math.sin(turn)])
            if np.all((spot >= lo) & (spot <= hi)) and all(np.linalg.norm(spot - p) > room + r for p, r in taken):
                return spot
        raise DriverError("no_room", f"There is no clear place on the table to move {name} out of the way")

    def _set_aside(self, name: str) -> bool:
        """Set a thing down out of the way, if it can be: a movable thing the fingers can get around, that does not
        already lie where the task puts things, with a clear place to go."""
        w = self.world
        thing = w.scene.thing(name)  # None for the table
        if not thing or thing.fixed or any(np.linalg.norm(w.position(name)[:2] - spot) < ASIDE_GAP for spot in self.keep_clear):
            return False
        try:
            spot = self._spot_aside(name)
            self.pick(name, aside=0)
        except DriverError as error:
            if error.code != "no_room":
                raise
            return False
        self.place(spot)
        return True

    def pick(self, name: str, along: float = 0.0, aside: int = MOVES_ASIDE) -> list[str]:
        """Grasp a thing from above, fingers across its narrow side, `along` meters from its center along its length.
        Where the things beside it leave the fingers no room, set one of them down out of the way first (at most
        `aside` of them) and try again. Returns the things moved out of the way."""
        w = self.world
        thing = w.thing(name)
        if thing.fixed:
            raise DriverError("fixed", f"{name} is fixed and cannot be picked up")
        if w.held:
            raise DriverError("already_holding", f"The gripper is already holding {w.held}")
        problem, beside = None, []
        for grasp, yaw in self._grasps(name, along):
            touch = self._hand_touches(grasp, yaw)  # no arm pose helps where the gripper itself has no room
            blocked = touch and touch[1]
            try:
                if not blocked:
                    self.travel_to(grasp, yaw)
                    break
            except DriverError as error:
                if error.code != "unreachable":
                    raise
                blocked = str(error)
            problem = problem or blocked
            if touch and touch[0] not in (name, *beside):
                beside.append(touch[0])
        else:
            for other in beside if aside else ():
                if self._set_aside(other):
                    return [other, *self.pick(name, along, aside - 1)]
            raise DriverError("no_room", f"The fingers cannot get around {name}: {problem[0].lower()}{problem[1:]}")
        if w.between_fingers() != name:  # the same test a program's own grip step makes
            raise DriverError("nothing_to_grasp", f"{name} is not between the fingers")
        w.hold(name)
        self.wait(0.2)
        return []

    def _hold_near_end(self) -> float:
        """Make sure the held thing is held near the end of its length that the tool points toward once tilted to
        STAND_TILT, so that tilting the wrist stands it on end, held end on top, with the gripper clear of the table.
        A pen or pencil is held by its blunt end, so that its tip is what comes down. Sets it down and grasps it
        again if needed. Returns the direction, on the table, from its center toward the held end."""
        w = self.world
        name = w.held
        want = max(0.0, max(w.thing(name).size) / 2 - FINGER_REACH)
        for _ in range(4):  # a regrasp can come out half a turn round, and so at the wrong end: one more puts it right
            length = w.length_axis(name)
            offset = float((self.position - w.position(name)) @ length)
            side = 1.0 if length @ tool_frame(self.yaw, STAND_TILT)[:, 2] >= 0 else -1.0
            tip_up = w.thing(name).marks and side < 0  # tilting would raise its tip: the hand has to come at it the other way round
            if abs(offset) >= want - 0.004 and np.sign(offset) == side and not tip_up:
                return math.degrees(math.atan2(length[1], length[0])) + (0 if side > 0 else 180)
            self.move_to([self.position[0], self.position[1], w.surface_height(w.position(name)[:2], ignore=name) + RELEASE_GAP + self.position[2] - w.bottom(name)])
            w.let_go()
            self.wait(0.3)
            if tip_up:
                # Pointing down the gripper looks the same half a turn round, so a turn is taken the short way: three
                # sixths of a turn, well above the pen, bring the hand round to face the other end.
                high = [self.position[0], self.position[1], TRAVEL_HEIGHT]
                self.move_to(high)
                for _ in range(3):
                    self.move_to(high, yaw=self.yaw + 60)
                side = 1.0
            if self.no_room(name, side * want):  # beside its end, where it lies: take it somewhere clear first
                self.pick(name)
                self.place(self._spot_aside(name))
            self.pick(name, along=side * want)
        raise DriverError("no_grasp", f"Could not hold {name} near its end to stand it up")

    def _carried(self, point, yaw: float, tilt: float) -> np.ndarray:
        """Where a point on the held thing would be from the tool point with the tool turned and tilted so: the
        thing turns with the tool."""
        tool = self.world.data.site_xmat[self.world.tcp_site].reshape(3, 3)
        return tool_frame(yaw, tilt) @ tool.T @ (np.asarray(point, dtype=float) - self.position)

    def _held_offsets(self, yaw: float, tilt: float) -> tuple[np.ndarray, float]:
        """With the tool turned and tilted so, where the tool point would be from the held thing's center, and how
        high above its bottom."""
        w = self.world
        name = w.held
        tool = w.data.site_xmat[w.tcp_site].reshape(3, 3)
        rot = tool_frame(yaw, tilt) @ tool.T @ w.data.xmat[w.model.body(name).id].reshape(3, 3)
        center_to_tcp = -self._carried(w.position(name), yaw, tilt)
        half_height = float(np.abs(rot[2]) @ np.asarray(w.thing(name).size) / 2)
        return center_to_tcp, float(center_to_tcp[2] + half_height)

    def _stand_pose(self, held_end: float, facing: float | None, moves, allowed=frozenset()) -> list:
        """Plan moves that stand the held thing on end, held end on top: the tool tilted STAND_TILT, pointing toward
        the held end, turned about the vertical so that end faces `facing` (either way round), or any way if facing
        is None. `moves` gives the moves for a tool yaw; the first yaw whose moves the arm can make is planned."""
        towards = [held_end + _half_turn(facing - held_end), held_end + _half_turn(facing - held_end) + 180] \
            if facing is not None else [held_end + k * 45 for k in (0, 2, 6, 4, 1, 7, 3, 5)]
        problem = None
        # Every way round in straight lines first. A swing of the joints carries the held thing along an arc, and a
        # pen's tip would trail across the paper on its way to the first stroke.
        for swing, toward in itertools.product((False, True), towards):
            yaw = toward + 90  # a tool tilted -90 points 90 degrees clockwise of its finger axis
            try:
                return self.plan(moves(self.yaw + (yaw - self.yaw + 180) % 360 - 180), swing=swing, allowed=allowed)
            except DriverError as error:
                problem = problem or str(error)
        raise DriverError("unreachable", f"The arm cannot stand it up there. {problem}")

    def place(self, xy, yaw: float | None = None, *, drop_from: float | None = None, stand: bool = False) -> None:
        """Set the held thing down at a point, on whatever surface is there, optionally turned to face a direction
        (for a thing stood on end, the way its thin side faces). With stand, the wrist tilts it on end first. With
        drop_from, let go at that height instead (into a bin)."""
        w = self.world
        name = w.held
        if name is None:
            raise DriverError("not_holding", "The gripper is not holding anything")
        height = max(TRAVEL_HEIGHT, w.surface_height(xy) + CLEARANCE + max(w.thing(name).size))
        if stand:
            held_end = self._hold_near_end()
            here = self.position
            surface = w.surface_height(xy, ignore=name)

            def moves(tool_yaw):
                center_to_tcp, bottom_to_tcp = self._held_offsets(tool_yaw, STAND_TILT)
                aim = [xy[0] + center_to_tcp[0], xy[1] + center_to_tcp[1]]
                low = surface + RELEASE_GAP + bottom_to_tcp
                # Tilt over the spot, not on the way: a long move while tilting can swing the elbow into the wrist.
                return [([here[0], here[1], height], None, 0.0), ([xy[0], xy[1], height], None, 0.0),
                        ([xy[0], xy[1], height], tool_yaw, STAND_TILT), ([*aim, height], None, None),
                        ([*aim, low], None, None),
                        # let go here, then up out from around it, and level the wrist over the spot
                        ([*aim, low + 0.04], None, None), ([*aim, height], None, None), ([*aim, height], None, 0.0)]
            segments = self._stand_pose(held_end, yaw, moves)
            self.follow(segments[:5])
            w.let_go()
            self.wait(0.5)
            self._leaving = name  # the fingers may brush it on the way up: the placing step checks it still stands
            try:
                self.follow(segments[5:])
            finally:
                self._leaving = None
            return
        tool_yaw = None if yaw is None else self.yaw + _half_turn(yaw - w.yaw(name))
        here = self.position
        # Lift and turn it as it will be set down (the wrist may take the turn either way round, which moves the
        # held thing differently), then aim its center from where it really is, and lower its bottom onto the surface.
        self.follow(self.plan([([here[0], here[1], height], None, 0.0), ([here[0], here[1], height], tool_yaw, 0.0)]))
        self.wait(0.3)  # a long thing swung round lags a little in the hand: let it settle before measuring
        center_to_tcp = self.position - w.position(name)
        bottom_to_tcp = self.position[2] - w.bottom(name)
        surface = self._surface_under(name, xy) if drop_from is None else drop_from
        aim = [xy[0] + center_to_tcp[0], xy[1] + center_to_tcp[1]]
        self.follow(self.plan([([*aim, height], None, None)]))
        # Where a finger would hit something beside the spot (a block laid tight against another), let go a little
        # higher, where the fingertips clear it, and let it drop the rest of the way.
        low = surface + RELEASE_GAP + bottom_to_tcp
        problem = None
        for drop in np.arange(0.0, (MAX_DROP if drop_from is None else MAX_BIN_DROP) + 1e-9, 0.004):
            try:
                self.follow(self.plan([([*aim, low + drop], None, None)], swing=False))
                break
            except DriverError as error:
                problem = problem or str(error)
        else:
            # The arm itself may be what is in the way: a long drawing can leave its elbow low. Let it swing to another
            # pose over the spot and come down once more.
            try:
                self.follow(self.plan([([*aim, height - 0.02], None, None), ([*aim, low], None, None)]))
            except DriverError:
                raise DriverError("blocked", f"Cannot set {name} down there: {problem[0].lower()}{problem[1:]}") from None
        w.let_go()
        self.wait(0.5)

    def _surface_under(self, name: str, xy) -> float:
        """The highest surface under where the held thing's footprint will be, centered at xy as it is turned now:
        a thing laid across two others rests on them though there is a gap under its middle."""
        w = self.world
        rot = w.data.xmat[w.model.body(name).id].reshape(3, 3)[:2]
        half = [rot[:, k] * w.thing(name).size[k] / 2 * 0.8 for k in range(3)]
        center = np.asarray(xy, dtype=float)[:2]
        points = [center + sum(sign * h for sign, h in zip(signs, half)) for signs in itertools.product((-1, 0, 1), repeat=3)]
        return max(w.surface_height(p, ignore=name) for p in points)

    def push(self, name: str, direction: float, through: float = 0.03) -> None:
        """Push a thing with the closed fingers toward a direction in degrees (0 is the robot's right, 90 away from
        it), at three quarters of its height, `through` meters past its near face."""
        w = self.world
        if w.held:
            raise DriverError("already_holding", f"The gripper is holding {w.held}")
        if w.thing(name).fixed:
            raise DriverError("fixed", f"{name} is fixed and cannot be pushed")
        p = w.position(name)
        way = np.array([math.cos(math.radians(direction)), math.sin(math.radians(direction)), 0.0])
        rot = w.data.xmat[w.model.body(name).id].reshape(3, 3)
        reach = float(np.abs(rot.T @ way) @ np.array(w.thing(name).size) / 2)  # center to its face, along the push
        height = max(p[2] + w.half_height(name) / 2, MIN_GRASP_HEIGHT)
        behind = np.array([p[0], p[1], height]) - way * (reach + 0.03)
        self.travel_to(behind + [0, 0, 0.05], direction + 90)
        self.grip(close=True)
        self.move_to(behind)
        self.move_to(np.array([p[0], p[1], height]) - way * (reach - through), speed=0.15)
        self.move_to(behind, speed=0.15)
        self.move_to([self.position[0], self.position[1], TRAVEL_HEIGHT])
        self.grip(close=False)
        self.wait(1.5)  # let whatever was knocked over come to rest

    def draw(self, sheet: str, strokes: list[list[np.ndarray]], lift: float = 0.015, speed: float = 0.08) -> None:
        """Draw on a sheet with the held marker: the wrist tilts it tip down, and each stroke is traced through its
        points (on the table, in meters) with the tip on the paper. Then it is tilted level again, still held."""
        w = self.world
        name = w.held
        if name is None or not w.thing(name).marks:
            holding = f"{name} does not write" if name else "The gripper is empty"
            raise DriverError("no_marker", f'{holding}: draw needs a held thing that has "marks": true in the scene')
        if w.thing(sheet).shape != "sheet":
            raise DriverError("not_paper", f"{sheet} is not a sheet to draw on")
        held_end = self._hold_near_end()
        here = self.position
        touch = w.top(sheet) + 0.0002  # just on the paper

        def moves(tool_yaw):
            tip = self._carried(w.tip(name), tool_yaw, STAND_TILT)

            def at(x, y, z):  # where the tool point is with the tip at x, y, z
                return [x - tip[0], y - tip[1], z - tip[2]]
            first = strokes[0][0]
            path = [([here[0], here[1], TRAVEL_HEIGHT], None, 0.0), (at(*first, TRAVEL_HEIGHT), None, 0.0)]
            path.append((at(*first, TRAVEL_HEIGHT), tool_yaw, STAND_TILT))
            for stroke in strokes:
                path.append((at(*stroke[0], touch + lift), None, None))
                path += [(at(x, y, touch), None, None, speed) for x, y in stroke]
                path.append((at(*stroke[-1], touch + lift), None, None, speed))
            last = strokes[-1][-1]
            return path + [(at(*last, TRAVEL_HEIGHT), None, None), (at(*last, TRAVEL_HEIGHT), None, 0.0)]
        self.follow(self._stand_pose(held_end, None, moves, allowed={sheet}))

    def home(self) -> None:
        self.travel_to(HOME, 0.0)
