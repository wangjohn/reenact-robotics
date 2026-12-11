"""The simulated world: a MuJoCo model and its state. Everything about the task
(where a thing is, what is on what) is read from the physics, not kept separately.
"""

from __future__ import annotations

import math
import zlib
from dataclasses import dataclass, field

import mujoco
import numpy as np

from .model import FINGER_OPEN, INK_DOTS, THING_GROUP, TIPS_BELOW_TCP, build_model, ink_color, markers
from .scene import SceneSpec, Thing

GRIP_DEPTH = 0.008  # meters: how far below a thing's top the fingertips must reach to hold it
FINGER_CLEARANCE = 0.012  # meters each side: fingers open this far past what they are about to grasp or let go of

HOME = np.array([0.0, 0.4, 0.35])
FPS = 30
PLACE_TOLERANCE = 0.01  # a placed thing must end up this close to where it was meant to go
STANDING_TILT = 20  # degrees: a thing standing on end leans less than this from upright
FALLEN_TILT = 30  # degrees: a thing that stood on end and leans more than this has been knocked over


@dataclass
class Recording:
    """Body poses per frame, enough to replay a run in any viewer without re-simulating."""

    fps: int = FPS
    frames: list[np.ndarray] = field(default_factory=list)
    # What the arm was told each frame: six joint angles, the finger position, and whether the fingers are shut (on a thing, or empty as a pusher)
    commands: list[tuple[np.ndarray, float, bool]] = field(default_factory=list)

    def to_bytes(self) -> bytes:
        stacked = np.stack(self.frames).astype(np.float32) if self.frames else np.zeros((0, 0, 7), np.float32)
        return zlib.compress(stacked.tobytes())


class World:
    def __init__(self, scene: SceneSpec, *, record: bool = False):
        self.scene = scene
        self.model = build_model(scene)
        self.data = mujoco.MjData(self.model)
        self.held: str | None = None
        self.ink: list[tuple[float, float]] = []  # marks left on paper, in table coordinates
        self.ink_by: list[str | None] = []  # the pen or pencil that left each mark (None in a world saved before pens were told apart)
        self.grip = FINGER_OPEN  # finger position the gripper is commanded to
        self.recording = Recording() if record else None
        self.tcp_site = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_SITE, "tcp")
        self._gripper = self.model.body("robot/gripper").id
        mujoco.mj_resetDataKeyframe(self.model, self.data, 0)
        self.data.qpos[6:8] = FINGER_OPEN
        self.data.ctrl[:6] = self.data.qpos[:6]
        self.data.ctrl[6:8] = FINGER_OPEN
        mujoco.mj_forward(self.model, self.data)

    # --- where things are ---------------------------------------------------------

    @property
    def tcp(self) -> np.ndarray:
        return self.data.site_xpos[self.tcp_site].copy()

    def thing(self, name: str) -> Thing:
        thing = self.scene.thing(name)
        if thing is None:
            raise KeyError(f'There is no "{name}" in the scene')
        return thing

    def position(self, name: str) -> np.ndarray:
        return self.data.xpos[self.model.body(name).id].copy()

    def yaw(self, name: str) -> float:
        """Rotation about the vertical, in degrees: where its own x axis points. For a thing standing
        on its x axis it is where its own z axis points, which is where its length pointed before it was stood up."""
        m = self.data.xmat[self.model.body(name).id].reshape(3, 3)
        axis = 2 if abs(m[2, 0]) > 0.7 else 0
        return math.degrees(math.atan2(m[1, axis], m[0, axis]))

    def length_axis(self, name: str) -> np.ndarray:
        """Unit vector along its longest side, in the world."""
        return self.data.xmat[self.model.body(name).id].reshape(3, 3)[:, int(np.argmax(self.thing(name).size))].copy()

    def ends(self, name: str) -> tuple[np.ndarray, np.ndarray]:
        """The middles of its two ends along its longest side, lower one first: a pen's tip when it points down."""
        half = self.length_axis(name) * max(self.thing(name).size) / 2
        a, b = self.position(name) - half, self.position(name) + half
        return (a, b) if a[2] <= b[2] else (b, a)

    def bottom(self, name: str) -> float:
        return float(self.position(name)[2] - self.half_height(name))

    def tilt(self, name: str) -> float:
        """How far its longest axis leans from upright, in degrees: 0 when it stands on end, 90 when it lies down."""
        m = self.data.xmat[self.model.body(name).id].reshape(3, 3)
        return math.degrees(math.acos(min(1.0, abs(m[2, int(np.argmax(self.thing(name).size))]))))

    def standing(self, name: str) -> bool:
        return self.tilt(name) < STANDING_TILT

    def top(self, name: str) -> float:
        """The height of its highest point (a bin's rim)."""
        return float(self.position(name)[2] + self.half_height(name))

    def half_height(self, name: str) -> float:
        """Half the thing's vertical extent as it lies now."""
        up = np.abs(self.data.xmat[self.model.body(name).id].reshape(3, 3)[2])
        return float(up @ np.array(self.thing(name).size) / 2)

    def point(self, ref: str, offset: tuple[float, float] = (0.0, 0.0)) -> np.ndarray:
        """The x, y of a place named by role: "tray", "tray.spot_2", or either with an offset in the thing's own frame.
        "table" with an offset is that point of the table."""
        name, _, spot = ref.partition(".")
        if name == "table":
            return np.array(offset, dtype=float)
        thing = self.thing(name)
        if spot and spot not in thing.spots:
            raise KeyError(f'"{name}" has no spot "{spot}"')
        local = np.array(thing.spots[spot] if spot else (0.0, 0.0)) + offset
        a = math.radians(self.yaw(name))
        return self.position(name)[:2] + np.array([local[0] * math.cos(a) - local[1] * math.sin(a), local[0] * math.sin(a) + local[1] * math.cos(a)])

    def surface_height(self, xy, ignore: str | None = None) -> float:
        """Height of the highest table or thing surface under a point, ignoring one thing."""
        groups = np.zeros(6, np.uint8)
        groups[THING_GROUP] = 1
        hit = np.zeros(1, np.int32)
        exclude = self.model.body(ignore).id if ignore else -1
        distance = mujoco.mj_ray(self.model, self.data, [xy[0], xy[1], 1.0], [0, 0, -1], groups, 1, exclude, hit)
        return 0.0 if distance < 0 else 1.0 - distance

    def is_on(self, name: str, ref: str, offset: tuple[float, float] = (0.0, 0.0)) -> bool:
        """Whether a thing rests where it was meant to go. For a bin or cup that is anywhere inside
        it; for anything else it is within a centimeter of the place, and above it."""
        p = self.position(name)
        if ref == "table":
            return bool(np.linalg.norm(p[:2] - self.point(ref, offset)) <= PLACE_TOLERANCE)
        target = self.thing(ref.partition(".")[0])
        tp = self.position(target.name)
        if target.shape not in ("bin", "cup"):
            return bool(np.linalg.norm(p[:2] - self.point(ref, offset)) <= PLACE_TOLERANCE and p[2] > tp[2])
        a = math.radians(self.yaw(target.name))
        dx, dy = p[0] - tp[0], p[1] - tp[1]
        lx, ly = dx * math.cos(a) + dy * math.sin(a), -dx * math.sin(a) + dy * math.cos(a)
        inside = math.hypot(lx, ly) <= target.size[0] / 2 if target.shape == "cup" else abs(lx) <= target.size[0] / 2 and abs(ly) <= target.size[1] / 2
        return bool(inside and p[2] > tp[2] - self.half_height(target.name))

    # --- ink ----------------------------------------------------------------------

    def mark(self, xy, by: str | None = None) -> bool:
        """Leave ink at a point, unless that marker's last mark is right there. False once it has run out of ink: each
        marker has its own dots, and none of its are left."""
        own = [p for p, who in zip(self.ink, self.ink_by, strict=True) if who == by]
        if own and math.dist(own[-1], xy) < 0.002:
            return True
        if len(own) >= INK_DOTS or not any(t.shape == "sheet" for t in self.scene.things):
            return False
        self.ink.append((round(float(xy[0]), 4), round(float(xy[1]), 4)))
        self.ink_by.append(by)
        self._show_ink()
        return True

    def marks_by(self, by: str | None = None) -> list[tuple[float, float]]:
        """The marks one pen or pencil left, or all of them."""
        return [p for p, who in zip(self.ink, self.ink_by, strict=True) if by is None or who == by]

    @property
    def ink_colors(self) -> list[tuple[float, float, float]]:
        """The color of each mark."""
        return [ink_color(self.scene.thing(who) if who else None) for who in self.ink_by]

    def _show_ink(self) -> None:
        names = markers(self.scene)
        used: dict[int, int] = {}
        for (x, y), who in zip(self.ink, self.ink_by, strict=True):
            supply = names.index(who) if who in names else 0
            dot = supply * INK_DOTS + used.get(supply, 0)
            used[supply] = used.get(supply, 0) + 1
            body = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_BODY, f"ink/{dot}")
            if body < 0:  # more marks than dots: only in a world saved when the supply was shared
                continue
            paper = max((t for t in self.scene.things if t.shape == "sheet" and t.covers((x, y))), key=lambda t: t.size[2], default=None)
            self.data.mocap_pos[self.model.body_mocapid[body]] = [x, y, (paper.size[2] if paper else 0.0) + 0.00015]

    # --- holding ------------------------------------------------------------------

    def hold(self, name: str) -> None:
        """Weld a thing to the gripper where it is now."""
        m, d = self.model, self.data
        g, b = self._gripper, m.body(name).id
        relquat, inverse = np.zeros(4), np.zeros(4)
        mujoco.mju_negQuat(inverse, d.xquat[g])
        mujoco.mju_mulQuat(relquat, inverse, d.xquat[b])
        weld = m.equality(name).id
        m.eq_data[weld, 0:3] = 0
        m.eq_data[weld, 3:6] = d.xmat[g].reshape(3, 3).T @ (d.xpos[b] - d.xpos[g])
        m.eq_data[weld, 6:10] = relquat
        d.eq_active[weld] = 1
        self._collide_as(name, held=True)
        self.held = name
        self.grip = min(FINGER_OPEN, min(self.thing(name).size[:2]) / 2)

    def _collide_as(self, name: str, held: bool) -> None:
        """A held thing still meets the table and other things, but not the arm holding it (see model.py)."""
        m = self.model
        body = m.body(name).id
        geoms = np.flatnonzero(m.geom_bodyid == body)
        m.geom_contype[geoms] = m.body_contype[body] = 4 if held else 1
        m.geom_conaffinity[geoms] = m.body_conaffinity[body] = 4 if held else 7

    def let_go(self) -> None:
        """Open the fingers just clear of what was held, not all the way: things beside it stay untouched."""
        if self.held:
            self.grip = min(FINGER_OPEN, min(self.thing(self.held).size[:2]) / 2 + FINGER_CLEARANCE)
            self._collide_as(self.held, held=False)
            self.data.eq_active[self.model.equality(self.held).id] = 0
        self.held = None

    # --- time ---------------------------------------------------------------------

    def advance(self, arm_q: np.ndarray, seconds: float) -> None:
        """Move time forward with the arm commanded to the given joint angles."""
        self.data.ctrl[:6] = arm_q
        self.data.ctrl[6:8] = self.grip
        for _ in range(max(1, round(seconds / self.model.opt.timestep))):
            mujoco.mj_step(self.model, self.data)
        if self.recording is not None:
            self.recording.commands.append((np.array(arm_q), self.grip, bool(self.held) or self.grip == 0))
        self.record()

    def record(self) -> None:
        if self.recording is not None:
            self.recording.frames.append(np.hstack([self.data.xpos, self.data.xquat]).astype(np.float32))

    def between_fingers(self) -> str | None:
        """The movable thing the fingertips are around, if any: the point between them inside it, and far enough
        below its top that the fingertips reach down its sides, not just over its top edge."""
        for t in self.scene.things:
            if t.fixed:
                continue
            body = self.model.body(t.name).id
            top, tips = self.top(t.name), self.tcp[2] - TIPS_BELOW_TCP
            if top - tips < min(GRIP_DEPTH, self.half_height(t.name)) - 0.001:
                continue  # the fingertips do not reach far enough down its sides
            # The middle of the stretch the finger pads cover must be inside it.
            middle = np.array([*self.tcp[:2], (top + max(tips, self.bottom(t.name))) / 2])
            local = self.data.xmat[body].reshape(3, 3).T @ (middle - self.data.xpos[body])
            if np.all(np.abs(local) <= np.array(t.size) / 2 + 0.002):
                return t.name
        return None

    def pressed_into(self, depth: float = 0.002) -> str | None:
        """What the held thing is pressed into, more than `depth` meters deep ("table" for the table), if anything."""
        m, d = self.model, self.data
        held = m.body(self.held).id
        for c in d.contact[: d.ncon]:
            bodies = int(m.geom_bodyid[c.geom1]), int(m.geom_bodyid[c.geom2])
            if held in bodies and c.dist < -depth:
                other = m.body(bodies[1] if bodies[0] == held else bodies[0]).name
                if not other.startswith("robot/"):
                    return "table" if other == "world" else other
        return None

    def touching(self) -> bool:
        """Whether the gripper, or what it holds, touches anything else."""
        m, d = self.model, self.data
        mine = {b for b in range(m.nbody) if m.body(b).name.startswith("robot/") and m.body(b).name != "robot/base"}
        if self.held:
            mine.add(m.body(self.held).id)
        for c in d.contact[: d.ncon]:
            sides = {int(m.geom_bodyid[c.geom1]) in mine, int(m.geom_bodyid[c.geom2]) in mine}
            if c.dist < 0.0005 and sides == {True, False}:
                return True
        return False

    def arm_contacts(self) -> list[str]:
        """Names of the table or fixed things the arm or gripper is touching. Any touch counts:
        the robot never needs to. (Its base is bolted to the table, so that one is left out.)"""
        m, d = self.model, self.data
        hits = []
        for c in d.contact[: d.ncon]:
            bodies = {m.body(m.geom_bodyid[g]).name for g in (c.geom1, c.geom2)}
            if c.dist < 0 and any(b.startswith("robot/") and b != "robot/base" for b in bodies):
                hits += [b if b != "world" else "table" for b in bodies if b == "world" or self.scene.thing(b)]
        return hits

    # --- saving and restoring -------------------------------------------------------

    def snapshot(self) -> dict:
        """Everything needed to rebuild this world later."""
        return {"scene": self.scene.model_dump(), "qpos": self.data.qpos.tolist(), "qvel": self.data.qvel.tolist(),
                "time": self.data.time, "held": self.held, "ink": self.ink, "ink_by": self.ink_by}

    @staticmethod
    def restore(snapshot: dict, *, record: bool = False) -> World:
        world = World(SceneSpec(**snapshot["scene"]), record=record)
        world.data.qpos[:] = snapshot["qpos"]
        world.data.qvel[:] = snapshot["qvel"]
        world.data.ctrl[:8] = snapshot["qpos"][:8]
        world.data.time = snapshot["time"]
        world.ink = [tuple(p) for p in snapshot.get("ink", [])]
        world.ink_by = snapshot.get("ink_by") or [None] * len(world.ink)
        world._show_ink()
        mujoco.mj_forward(world.model, world.data)
        if snapshot["held"]:
            world.hold(snapshot["held"])
        return world

    def describe(self) -> list[dict]:
        """The things and where they are now, for the model."""
        return [
            {**t.model_dump(exclude={"pos", "yaw"}, exclude_defaults=True), "shape": t.shape, "size": list(t.size),
             "position": self.position(t.name).round(3).tolist(), "yaw": round(self.yaw(t.name), 1),
             **({"standing_on_end": True} if np.argmax(t.size) != 2 and self.standing(t.name) else {})}
            for t in self.scene.things
        ]
