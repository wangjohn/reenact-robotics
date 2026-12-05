"""The simulated world: a MuJoCo model and data, plus the logical state of the tubes and reader.

The logical state (which tube is where, what the reader holds) is the ground truth
for the task. The MuJoCo side gives the arm real kinematics, dynamics, joint limits
and collision checks, and is what gets recorded and replayed.
"""

from __future__ import annotations

import random
import zlib
from dataclasses import dataclass, field
from typing import Literal

import mujoco
import numpy as np

from .bench import RACK_IDS, READER_SIZE, SLOT_PITCH, SLOTS, BenchSpec, RackId
from .model import FINGER_CLOSED, FINGER_OPEN, TUBE_LENGTH, build_model

GRIP_HEIGHT = 0.085  # height of the grip point on a tube standing in a rack
READER_SLOT_Z = READER_SIZE[2] + 0.065
READER_ABOVE_Z = READER_SLOT_Z + 0.12
BUTTON_OFFSET = np.array([0.055, -0.035, READER_SIZE[2] + 0.012])
HOME = np.array([0.0, 0.4, 0.32])
GRIP_TO_CENTRE = np.array([0.0, 0.0, -(TUBE_LENGTH / 2 - 0.015)])
FPS = 30


@dataclass
class Tube:
    id: str
    value: float  # what the reader will report; hidden from the skill until it reads
    at: Literal["rack", "gripper", "reader"] = "rack"
    rack: RackId | None = "input_rack"
    slot: int | None = 0
    state: Literal["seated", "tilted"] | None = None

    def to_dict(self) -> dict:
        return {"id": self.id, "value": self.value, "at": self.at, "rack": self.rack, "slot": self.slot, "state": self.state}


@dataclass
class Faults:
    reader_silent: bool = False


@dataclass
class Recording:
    """Body poses per frame, enough to replay a run in any viewer without re-simulating."""

    fps: int = FPS
    frames: list[np.ndarray] = field(default_factory=list)

    def to_bytes(self) -> bytes:
        stacked = np.stack(self.frames).astype(np.float32) if self.frames else np.zeros((0, 0, 7), np.float32)
        return zlib.compress(stacked.tobytes())

    @staticmethod
    def shape(n_frames: int, n_bodies: int) -> tuple[int, int, int]:
        return (n_frames, n_bodies, 7)


class World:
    def __init__(self, bench: BenchSpec | None = None, *, tubes: int = SLOTS, seed: int = 1, dynamics: bool = False,
                 record: bool = False):
        self.model = build_model()
        self.data = mujoco.MjData(self.model)
        self.bench = bench or BenchSpec.default()
        self.dynamics = dynamics
        self.faults = Faults()
        self.reader_value: float | None = None
        self.gripper_closed = False
        self.recording = Recording() if record else None
        self._mocap = {
            name: self.model.body_mocapid[mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_BODY, name)]
            for name in [*RACK_IDS, "reader", *[f"tube-{i + 1}" for i in range(SLOTS)]]
        }
        self.tcp_site = mujoco.mj_name2id(self.model, mujoco.mjtObj.mjOBJ_SITE, "tcp")
        rng = random.Random(seed)
        self.tubes = [Tube(id=f"tube-{i + 1}", value=round(rng.random(), 2), slot=i) for i in range(tubes)]
        mujoco.mj_resetDataKeyframe(self.model, self.data, 0)
        self.data.qpos[6:8] = FINGER_OPEN
        self.data.ctrl[:6] = self.data.qpos[:6]
        self.data.ctrl[6:8] = FINGER_OPEN
        mujoco.mj_forward(self.model, self.data)
        self.sync()

    # --- geometry ---------------------------------------------------------------

    @property
    def tcp(self) -> np.ndarray:
        return self.data.site_xpos[self.tcp_site].copy()

    def slot_position(self, rack: RackId, slot: int) -> np.ndarray:
        x, y = self.bench.racks[rack]
        return np.array([x + (slot - (SLOTS - 1) / 2) * SLOT_PITCH, y, GRIP_HEIGHT])

    def reader_slot(self) -> np.ndarray:
        return np.array([*self.bench.reader, READER_SLOT_Z])

    def named_point(self, ref: str) -> np.ndarray | None:
        x, y = self.bench.reader
        return {
            "reader.slot": self.reader_slot(),
            "reader.above_slot": np.array([x, y, READER_ABOVE_Z]),
            "reader.start_button": np.array([x, y, 0.0]) + BUTTON_OFFSET,
            "home": HOME.copy(),
        }.get(ref)

    def tube_position(self, tube: Tube) -> np.ndarray:
        """The tube's grip point."""
        if tube.at == "rack":
            return self.slot_position(tube.rack, tube.slot)
        if tube.at == "gripper":
            return self.tcp
        return self.reader_slot()

    # --- logical queries ----------------------------------------------------------

    def tubes_in(self, rack: RackId) -> list[Tube]:
        return sorted((t for t in self.tubes if t.at == "rack" and t.rack == rack), key=lambda t: t.slot)

    def free_slot(self, rack: RackId) -> int | None:
        taken = {t.slot for t in self.tubes_in(rack)}
        return next((i for i in range(SLOTS) if i not in taken), None)

    def held_tube(self) -> Tube | None:
        return next((t for t in self.tubes if t.at == "gripper"), None)

    def tube_in_reader(self) -> Tube | None:
        return next((t for t in self.tubes if t.at == "reader"), None)

    # --- MuJoCo side ------------------------------------------------------------

    def sync(self) -> None:
        """Write the logical state into the mocap bodies and refresh kinematics."""
        d = self.data
        for rack in RACK_IDS:
            d.mocap_pos[self._mocap[rack]] = [*self.bench.racks[rack], 0]
        d.mocap_pos[self._mocap["reader"]] = [*self.bench.reader, 0]
        if not self.dynamics:
            mujoco.mj_kinematics(self.model, d)
        self._place_tubes()
        if not self.dynamics:
            mujoco.mj_forward(self.model, d)

    def _place_tubes(self) -> None:
        d = self.data
        present = {t.id: t for t in self.tubes}
        for i in range(SLOTS):
            name = f"tube-{i + 1}"
            mid = self._mocap[name]
            tube = present.get(name)
            if tube is None:
                d.mocap_pos[mid] = [0, -5, -5]  # parked out of sight
                continue
            quat = [1, 0, 0, 0]
            pos = self.tube_position(tube) + GRIP_TO_CENTRE
            if tube.at == "reader" and tube.state == "tilted":
                quat = [0.985, 0, 0.174, 0]  # leaning on the rim
                pos = pos + np.array([0.008, 0, 0.02])
            d.mocap_pos[mid] = pos
            d.mocap_quat[mid] = quat

    def advance(self, arm_q: np.ndarray, seconds: float) -> None:
        """Move time forward with the arm commanded to the given joint angles."""
        m, d = self.model, self.data
        fingers = FINGER_CLOSED if self.gripper_closed else FINGER_OPEN
        if self.dynamics:
            d.ctrl[:6] = arm_q
            d.ctrl[6:8] = fingers
            for _ in range(max(1, round(seconds / m.opt.timestep))):
                mujoco.mj_step(m, d)
            self._place_tubes()
            mujoco.mj_kinematics(m, d)
        else:
            d.qpos[:6] = arm_q
            d.qpos[6:8] = fingers
            d.time += seconds
            self.sync()
        self.record()

    def record(self) -> None:
        if self.recording is not None:
            self.recording.frames.append(np.hstack([self.data.xpos, self.data.xquat]).astype(np.float32))

    def arm_contacts(self) -> list[str]:
        """Names of bench objects the arm is touching or penetrating."""
        m, d = self.model, self.data
        hits = []
        for c in d.contact[: d.ncon]:
            names = [m.geom(g).name for g in (c.geom1, c.geom2)]
            bodies = [m.body(m.geom_bodyid[g]).name for g in (c.geom1, c.geom2)]
            obstacle = next((n for n in names if n in ("bench", "reader", *RACK_IDS)), None)
            if obstacle and c.dist < -0.002 and any(b not in ("world", "reader", *RACK_IDS) for b in bodies):
                hits.append(obstacle)
        return hits

    # --- saving and restoring ---------------------------------------------------

    def snapshot(self) -> dict:
        """Everything needed to rebuild this world later."""
        return {
            "bench": self.bench.model_dump(),
            "tubes": [t.to_dict() for t in self.tubes],
            "reader_value": self.reader_value,
            "faults": {"reader_silent": self.faults.reader_silent},
            "gripper_closed": self.gripper_closed,
            "qpos": self.data.qpos.tolist(),
            "time": self.data.time,
            "dynamics": self.dynamics,
        }

    @staticmethod
    def restore(snapshot: dict, *, record: bool = False) -> "World":
        world = World(BenchSpec(**snapshot["bench"]), tubes=0, dynamics=snapshot.get("dynamics", False), record=record)
        world.tubes = [Tube(**t) for t in snapshot["tubes"]]
        world.reader_value = snapshot["reader_value"]
        world.faults = Faults(**snapshot["faults"])
        world.gripper_closed = snapshot["gripper_closed"]
        world.data.qpos[:] = snapshot["qpos"]
        world.data.ctrl[:] = snapshot["qpos"]
        world.data.time = snapshot["time"]
        mujoco.mj_forward(world.model, world.data)
        world.sync()
        return world

    def describe(self) -> dict:
        """A text description for the model: roles and where they are right now."""
        return {
            "objects": [
                *[
                    {"role": r, "kind": "rack", "position_xy": list(self.bench.racks[r]), "slots": SLOTS,
                     "tubes": len(self.tubes_in(r)), "parts": ["free_slot"]}
                    for r in RACK_IDS
                ],
                {"role": "reader", "kind": "reader", "position_xy": list(self.bench.reader),
                 "parts": ["slot", "above_slot", "start_button", "value"]},
            ],
            "tubes": len(self.tubes),
        }
