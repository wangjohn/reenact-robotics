"""The simulated world: a MuJoCo model and its state. Everything about the task
(where a thing is, what is on what) is read from the physics, not kept separately.
"""

from __future__ import annotations

import math
import zlib
from dataclasses import dataclass, field

import mujoco
import numpy as np

from .model import FINGER_OPEN, THING_GROUP, build_model
from .scene import SceneSpec, Thing

HOME = np.array([0.0, 0.4, 0.35])
FPS = 30
PLACE_TOLERANCE = 0.01  # a placed thing must end up this close to where it was meant to go


@dataclass
class Recording:
    """Body poses per frame, enough to replay a run in any viewer without re-simulating."""

    fps: int = FPS
    frames: list[np.ndarray] = field(default_factory=list)

    def to_bytes(self) -> bytes:
        stacked = np.stack(self.frames).astype(np.float32) if self.frames else np.zeros((0, 0, 7), np.float32)
        return zlib.compress(stacked.tobytes())


class World:
    def __init__(self, scene: SceneSpec, *, record: bool = False):
        self.scene = scene
        self.model = build_model(scene)
        self.data = mujoco.MjData(self.model)
        self.held: str | None = None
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
        """Rotation about the vertical, in degrees."""
        m = self.data.xmat[self.model.body(name).id]
        return math.degrees(math.atan2(m[3], m[0]))

    def half_height(self, name: str) -> float:
        """Half the thing's vertical extent as it lies now."""
        up = np.abs(self.data.xmat[self.model.body(name).id].reshape(3, 3)[2])
        return float(up @ np.array(self.thing(name).size) / 2)

    def point(self, ref: str, offset: tuple[float, float] = (0.0, 0.0)) -> np.ndarray:
        """The x, y of a place named by role: "tray", "tray.spot_2", or either with an offset in the thing's own frame."""
        name, _, spot = ref.partition(".")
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
        target = self.thing(ref.partition(".")[0])
        p, tp = self.position(name), self.position(target.name)
        if target.shape not in ("bin", "cup"):
            return bool(np.linalg.norm(p[:2] - self.point(ref, offset)) <= PLACE_TOLERANCE and p[2] > tp[2])
        a = math.radians(self.yaw(target.name))
        dx, dy = p[0] - tp[0], p[1] - tp[1]
        lx, ly = dx * math.cos(a) + dy * math.sin(a), -dx * math.sin(a) + dy * math.cos(a)
        inside = math.hypot(lx, ly) <= target.size[0] / 2 if target.shape == "cup" else abs(lx) <= target.size[0] / 2 and abs(ly) <= target.size[1] / 2
        return bool(inside and p[2] > tp[2] - self.half_height(target.name))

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
        self.held = name
        self.grip = min(FINGER_OPEN, min(self.thing(name).size[:2]) / 2)

    def let_go(self) -> None:
        if self.held:
            self.data.eq_active[self.model.equality(self.held).id] = 0
        self.held, self.grip = None, FINGER_OPEN

    # --- time ---------------------------------------------------------------------

    def advance(self, arm_q: np.ndarray, seconds: float) -> None:
        """Move time forward with the arm commanded to the given joint angles."""
        self.data.ctrl[:6] = arm_q
        self.data.ctrl[6:8] = self.grip
        for _ in range(max(1, round(seconds / self.model.opt.timestep))):
            mujoco.mj_step(self.model, self.data)
        self.record()

    def record(self) -> None:
        if self.recording is not None:
            self.recording.frames.append(np.hstack([self.data.xpos, self.data.xquat]).astype(np.float32))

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
                "time": self.data.time, "held": self.held}

    @staticmethod
    def restore(snapshot: dict, *, record: bool = False) -> World:
        world = World(SceneSpec(**snapshot["scene"]), record=record)
        world.data.qpos[:] = snapshot["qpos"]
        world.data.qvel[:] = snapshot["qvel"]
        world.data.ctrl[:8] = snapshot["qpos"][:8]
        world.data.time = snapshot["time"]
        mujoco.mj_forward(world.model, world.data)
        if snapshot["held"]:
            world.hold(snapshot["held"])
        return world

    def pose_things(self, poses: np.ndarray) -> None:
        """Puts every movable thing where one recorded frame ([bodies, 7]: position, quaternion) has it. The arm stays put."""
        for t in self.scene.things:
            if not t.fixed:
                body = self.model.body(t.name).id
                start = self.model.jnt_qposadr[self.model.body_jntadr[body]]
                self.data.qpos[start : start + 7] = poses[body]
        mujoco.mj_forward(self.model, self.data)

    def describe(self) -> list[dict]:
        """The things and where they are now, for the model."""
        return [
            {**t.model_dump(exclude={"pos", "yaw"}, exclude_defaults=True), "shape": t.shape, "size": list(t.size),
             "position": self.position(t.name).round(3).tolist(), "yaw": round(self.yaw(t.name), 1)}
            for t in self.scene.things
        ]
