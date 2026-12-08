"""The driver layer. This is the only code that moves the arm, and it rejects any
motion outside the limits it publishes in its reference.

It is shaped like a Model Hardware Standard driver (a reference listing capabilities
and enforced limits) but does not use the standard.
"""

from __future__ import annotations

import itertools
import math

import mujoco
import numpy as np

from .model import FINGER_OPEN
from .world import FPS, HOME, World

REFERENCE = {
    "device": "simulated-ur5e",
    "kind": "simulation",
    "simulator": f"MuJoCo {mujoco.__version__}",
    "capabilities": ["move_to", "pick", "place", "stand", "push", "draw"],
    "grasp": "top-down only; a held thing can be turned about the vertical, or turned in the hand to stand on end",
    "limits": {
        "workspace": {"min": [-0.6, 0.15, 0.008], "max": [0.6, 0.8, 0.6]},
        "max_speed_m_s": 0.5,
    },
}

TRAVEL_HEIGHT = 0.3
GRASP_TOLERANCE = 0.015
MIN_GRASP_HEIGHT = 0.012  # keeps the fingertips off the surface under a flat thing
RELEASE_GAP = 0.003  # a placed thing is let go this far above the surface
CLEARANCE = 0.06  # travel at least this far above where the move ends
PUSH_SPEED = 0.15
PUSH_THROUGH = 0.03  # how far past the thing's near face a push goes
PEN_SPEED = 0.08
PEN_LIFT = 0.015
INK_GAP = 0.0025  # a pen tip this close to the paper leaves ink


class DriverError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _half_turn(degrees: float) -> float:
    """The same gripper pose within -90..90 degrees (it looks the same turned half way round), so the wrist never winds up."""
    return (degrees + 90) % 180 - 90


class Driver:
    def __init__(self, world: World):
        self.world = world
        self._ik_data = mujoco.MjData(world.model)
        self._q = world.data.qpos[:6].copy()  # last commanded arm joints
        self.yaw = 0.0  # gripper rotation about the vertical, degrees
        self.pushing = False  # while pushing, the closed fingers may touch movable things
        self.pen_on: str | None = None  # the sheet the held pen is drawing on

    @property
    def position(self) -> np.ndarray:
        return self.world.tcp

    # --- inverse kinematics -----------------------------------------------------

    def _solve(self, target: np.ndarray, yaw: float, seed: np.ndarray) -> np.ndarray:
        """Damped least squares on the tool position and orientation. The tool points
        straight down with the fingers opening along x, turned by yaw."""
        m, d = self.world.model, self._ik_data
        site = self.world.tcp_site
        c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
        want = np.zeros(4)
        mujoco.mju_mat2Quat(want, np.array([c, s, 0, s, -c, 0, 0, 0, -1.0]))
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
        raise DriverError("unreachable", f"The arm cannot reach {np.round(target, 3).tolist()}")

    # --- raw motion: every move goes through here -------------------------------

    def move_to(self, target, yaw: float | None = None, speed: float | None = None) -> None:
        limits = REFERENCE["limits"]
        speed = limits["max_speed_m_s"] if speed is None else speed
        target = np.asarray(target, dtype=float)
        if speed > limits["max_speed_m_s"] + 1e-9:
            raise DriverError("over_speed", f"Speed {speed} m/s exceeds the limit of {limits['max_speed_m_s']} m/s")
        lo, hi = np.array(limits["workspace"]["min"]), np.array(limits["workspace"]["max"])
        if np.any(target < lo - 1e-9) or np.any(target > hi + 1e-9):
            raise DriverError("outside_workspace", f"Target {np.round(target, 3).tolist()} is outside the workspace")

        start, start_yaw = self.position, self.yaw
        end_yaw = start_yaw if yaw is None else _half_turn(yaw)
        steps = max(1, math.ceil(np.linalg.norm(target - start) / (speed / FPS)), math.ceil(abs(end_yaw - start_yaw) / (90 / FPS)))
        for i in range(1, steps + 1):
            self.yaw = start_yaw + (end_yaw - start_yaw) * i / steps
            self._q = self._solve(start + (target - start) * i / steps, self.yaw, self._q)
            self._step()
        for _ in range(FPS):  # let the arm settle on the target
            if np.linalg.norm(self.position - target) < 0.002:
                return
            self._step()
        if np.linalg.norm(self.position - target) > 0.01:
            raise DriverError("blocked", f"The arm could not get to {np.round(target, 3).tolist()}; something is in the way")

    def _step(self) -> None:
        w = self.world
        w.advance(self._q, 1 / FPS)
        hits = [h for h in w.arm_contacts() if not (self.pushing and h != "table" and not w.thing(h).fixed)]
        if hits:
            raise DriverError("collision", f"The gripper would collide with {hits[0]}")
        if self.pen_on and w.held:
            tip = w.position(w.held) - [0, 0, w.half_height(w.held)]
            paper = w.thing(self.pen_on)
            if paper.covers(tip[:2]) and tip[2] - paper.size[2] < INK_GAP:
                w.mark(tip[:2])

    def wait(self, seconds: float) -> None:
        for _ in range(max(1, round(seconds * FPS))):
            self.world.advance(self._q, 1 / FPS)

    def travel_to(self, target, yaw: float | None = None) -> None:
        """Lift, travel at a safe height (turning on the way), then descend."""
        target = np.asarray(target, dtype=float)
        here = self.position
        if np.linalg.norm(here[:2] - target[:2]) > 1e-4:
            height = max(TRAVEL_HEIGHT, target[2] + CLEARANCE)  # over a tall stack, travel higher
            self.move_to([here[0], here[1], height])
            self.move_to([target[0], target[1], height], yaw)
        self.move_to(target, yaw)

    # --- primitives -------------------------------------------------------------

    def pick(self, name: str) -> None:
        """Grasp a thing from above, fingers across its narrow side. Grasping is an attachment, not friction."""
        w = self.world
        thing = w.thing(name)
        if thing.fixed:
            raise DriverError("fixed", f"{name} is fixed and cannot be picked up")
        if w.held:
            raise DriverError("already_holding", f"The gripper is already holding {w.held}")
        p = w.position(name)
        grasp = np.array([p[0], p[1], max(p[2], w.surface_height(p[:2], ignore=name) + MIN_GRASP_HEIGHT)])
        self.travel_to(grasp, w.yaw(name) + (0 if thing.size[0] <= thing.size[1] else 90))
        if np.linalg.norm(w.position(name) - self.position) > GRASP_TOLERANCE + w.half_height(name):
            raise DriverError("nothing_to_grasp", f"{name} is not within reach of the gripper")
        w.hold(name)
        self.wait(0.2)

    def stand(self, up: bool = True) -> None:
        """Turn the held thing in the hand so its longest side points up (or, with up=False, lies level), high
        above the table. The grasp is an attachment, so this turns the attachment; a real gripper would pivot
        the thing against the table."""
        w = self.world
        name = w.held
        if name is None:
            raise DriverError("not_holding", "The gripper is not holding anything")
        m, d = w.model, w.data
        length = d.xmat[m.body(name).id].reshape(3, 3)[:, int(np.argmax(w.thing(name).size))]
        length = length if length[2] >= 0 else -length
        tilt = math.acos(min(1.0, length[2]))  # from upright
        turn = tilt if up else tilt - math.pi / 2  # positive turns it toward upright
        if abs(turn) < 1e-3:
            return
        axis = np.cross(length, [0, 0, 1])
        axis = axis / np.linalg.norm(axis) if np.linalg.norm(axis) > 1e-6 else d.xmat[m.body("robot/gripper").id].reshape(3, 3)[:, 0]
        here = self.position
        self.move_to([here[0], here[1], max(here[2], TRAVEL_HEIGHT)])
        weld = m.equality(name).id
        start = m.eq_data[weld, 6:10].copy()
        local, inverse, step, quat = np.zeros(3), np.zeros(4), np.zeros(4), np.zeros(4)
        mujoco.mju_negQuat(inverse, d.xquat[m.body("robot/gripper").id])
        mujoco.mju_rotVecQuat(local, axis, inverse)  # the turn, in the gripper's frame
        frames = FPS // 2
        for i in range(1, frames + 1):
            mujoco.mju_axisAngle2Quat(step, local, turn * i / frames)
            mujoco.mju_mulQuat(quat, step, start)
            m.eq_data[weld, 6:10] = quat
            self.wait(1 / FPS)
        self.wait(0.2)

    def _surface_under(self, name: str, xy, turn: float = 0.0) -> float:
        """The highest surface under where the held thing's footprint will be, centered at xy after turning it
        by `turn` degrees: a thing laid across two others rests on them though there is a gap under its middle."""
        w = self.world
        c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
        rot = np.array([[c, -s], [s, c]]) @ w.data.xmat[w.model.body(name).id].reshape(3, 3)[:2]
        half = [rot[:, k] * w.thing(name).size[k] / 2 * 0.8 for k in range(3)]
        center = np.asarray(xy, dtype=float)[:2]
        points = [center + sum(sign * h for sign, h in zip(signs, half)) for signs in itertools.product((-1, 0, 1), repeat=3)]
        return max(w.surface_height(p, ignore=name) for p in points)

    def place(self, xy, yaw: float | None = None, *, drop_from: float | None = None, stand: bool = False) -> None:
        """Set the held thing down at a point, on whatever surface is there, optionally turned
        to face a direction and stood on end. With drop_from, let go at that height instead (into a bin)."""
        w = self.world
        name = w.held
        if name is None:
            raise DriverError("not_holding", "The gripper is not holding anything")
        if stand:
            self.stand()
        bottom_to_tcp = self.position[2] - (w.position(name)[2] - w.half_height(name))
        surface = self._surface_under(name, xy, 0.0 if yaw is None else yaw - w.yaw(name)) if drop_from is None else drop_from
        center_to_tcp = self.position[:2] - w.position(name)[:2]
        gripper_yaw = None if yaw is None else self.yaw + (yaw - w.yaw(name))
        self.travel_to([xy[0] + center_to_tcp[0], xy[1] + center_to_tcp[1], surface + RELEASE_GAP + bottom_to_tcp], gripper_yaw)
        w.let_go()
        self.wait(0.5)

    def push(self, name: str, direction: float) -> None:
        """Push a thing with the closed fingers, toward a direction in degrees (0 is the robot's right, 90 away
        from it), at three quarters of its height: enough to tip over something standing on end."""
        w = self.world
        if w.held:
            raise DriverError("already_holding", f"The gripper is holding {w.held}")
        if w.thing(name).fixed:
            raise DriverError("fixed", f"{name} is fixed and cannot be pushed")
        p = w.position(name)
        half = w.half_height(name)
        way = np.array([math.cos(math.radians(direction)), math.sin(math.radians(direction)), 0.0])
        rot = w.data.xmat[w.model.body(name).id].reshape(3, 3)
        reach = float(np.abs(rot.T @ way) @ np.array(w.thing(name).size) / 2)  # center to its face, along the push
        height = max(p[2] + half / 2, MIN_GRASP_HEIGHT)
        w.grip = 0.0
        self.travel_to(np.array([p[0], p[1], height]) - way * (reach + 0.03), direction + 90)
        fingers = [w.model.geom(f"gripper/{f}").id for f in ("finger_left", "finger_right")]
        bodies = w.model.geom_bodyid[fingers]
        self.pushing = True
        w.model.geom_conaffinity[fingers] = w.model.body_conaffinity[bodies] = 1  # the fingers now meet movable things
        try:
            self.move_to(np.array([p[0], p[1], height]) - way * (reach - PUSH_THROUGH), speed=PUSH_SPEED)
            self.move_to(np.array([p[0], p[1], height]) - way * (reach + 0.03), speed=PUSH_SPEED)
        finally:
            self.pushing = False
            w.model.geom_conaffinity[fingers] = w.model.body_conaffinity[bodies] = 0
        self.move_to([self.position[0], self.position[1], TRAVEL_HEIGHT])
        w.grip = FINGER_OPEN
        self.wait(1.5)  # let whatever was knocked over come to rest

    def draw(self, sheet: str, strokes: list[list[np.ndarray]]) -> None:
        """Draw lines on a sheet with the held pen: it is stood on end, tip down, and each stroke is traced
        through its points with the tip on the paper. Points are on the table, in meters."""
        w = self.world
        if w.held is None:
            raise DriverError("not_holding", "The gripper is not holding a pen")
        if w.thing(sheet).shape != "sheet":
            raise DriverError("not_paper", f"{sheet} is not a sheet to draw on")
        self.stand()
        tip_to_tcp = self.position[2] - (w.position(w.held)[2] - w.half_height(w.held))
        down = w.thing(sheet).size[2] + 0.0005 + tip_to_tcp
        self.pen_on = sheet
        try:
            for stroke in strokes:
                start = stroke[0]
                self.travel_to([start[0], start[1], down + PEN_LIFT])
                self.move_to([start[0], start[1], down], speed=PEN_SPEED)
                for point in stroke[1:]:
                    self.move_to([point[0], point[1], down], speed=PEN_SPEED)
                self.move_to([self.position[0], self.position[1], down + PEN_LIFT], speed=PEN_SPEED)
        finally:
            self.pen_on = None
        self.stand(up=False)  # lay it back down, ready to be put away

    def home(self) -> None:
        self.travel_to(HOME, 0.0)
