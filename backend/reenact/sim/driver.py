"""The driver layer. This is the only code that moves the arm, and it rejects any
motion outside the limits it publishes in its reference.

It is shaped like a Model Hardware Standard driver (a reference listing capabilities
and enforced limits) but does not use the standard.
"""

from __future__ import annotations

import mujoco
import numpy as np

from .bench import RackId
from .world import FPS, Tube, World

REFERENCE = {
    "device": "simulated-ur5e",
    "kind": "simulation",
    "simulator": f"MuJoCo {mujoco.__version__}",
    "capabilities": ["move_to", "pick", "place", "press", "read_sensor"],
    "sensors": ["reader.sample_present", "reader.value", "gripper.holding"],
    "limits": {
        "workspace": {"min": [-0.5, 0.2, 0.03], "max": [0.5, 0.75, 0.6]},
        "max_speed_m_s": 0.5,
    },
}

TRAVEL_HEIGHT = 0.3
GRASP_TOLERANCE = 0.015
# The tool points straight down, fingers opening along x.
TOOL_ROTATION = np.diag([1.0, -1.0, -1.0])


class DriverError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class Driver:
    reference = REFERENCE

    def __init__(self, world: World):
        self.world = world
        self._ik_data = mujoco.MjData(world.model)
        self._q = world.data.qpos[:6].copy()  # last commanded arm joints
        self._target_quat = np.zeros(4)
        mujoco.mju_mat2Quat(self._target_quat, TOOL_ROTATION.flatten())

    @property
    def position(self) -> np.ndarray:
        return self.world.tcp

    # --- inverse kinematics -----------------------------------------------------

    def _solve(self, target: np.ndarray, seed: np.ndarray) -> np.ndarray:
        """Damped least squares on the tool position and orientation."""
        m, d = self.world.model, self._ik_data
        site = self.world.tcp_site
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
            mujoco.mju_mulQuat(diff, self._target_quat, conj)
            mujoco.mju_quat2Vel(rot, diff, 1.0)
            if np.linalg.norm(dp) < 2e-4 and np.linalg.norm(rot) < 2e-3:
                return q
            mujoco.mj_jacSite(m, d, jacp, jacr, site)
            jac = np.vstack([jacp[:, :6], jacr[:, :6]])
            err = np.hstack([dp, rot])
            dq = jac.T @ np.linalg.solve(jac @ jac.T + 1e-4 * np.eye(6), err)
            q = np.clip(q + np.clip(dq, -0.3, 0.3), lo, hi)
        raise DriverError("unreachable", f"The arm cannot reach {np.round(target, 3).tolist()}")

    # --- raw motion: every move goes through here -------------------------------

    def move_to(self, target, speed: float | None = None) -> None:
        limits = REFERENCE["limits"]
        speed = limits["max_speed_m_s"] if speed is None else speed
        target = np.asarray(target, dtype=float)
        if speed > limits["max_speed_m_s"] + 1e-9:
            raise DriverError("over_speed", f"Speed {speed} m/s exceeds the limit of {limits['max_speed_m_s']} m/s")
        lo, hi = np.array(limits["workspace"]["min"]), np.array(limits["workspace"]["max"])
        if np.any(target < lo - 1e-9) or np.any(target > hi + 1e-9):
            raise DriverError("outside_workspace", f"Target {np.round(target, 3).tolist()} is outside the workspace")

        start = self.position if self.world.dynamics else self._fk(self._q)
        steps = max(1, int(np.ceil(np.linalg.norm(target - start) / (speed / FPS))))
        for i in range(1, steps + 1):
            self._q = self._solve(start + (target - start) * i / steps, self._q)
            self.world.advance(self._q, 1 / FPS)
            hits = self.world.arm_contacts()
            if hits:
                raise DriverError("collision", f"The arm would collide with {hits[0]}")
        if self.world.dynamics:  # let the arm settle on the target
            for _ in range(FPS):
                if np.linalg.norm(self.position - target) < 0.002:
                    break
                self.world.advance(self._q, 1 / FPS)

    def _fk(self, q: np.ndarray) -> np.ndarray:
        d = self._ik_data
        d.qpos[:6] = q
        mujoco.mj_kinematics(self.world.model, d)
        return d.site_xpos[self.world.tcp_site].copy()

    def wait(self, seconds: float) -> None:
        self.world.advance(self._q, seconds)

    def travel_to(self, target) -> None:
        """Lift, travel at a safe height, then descend."""
        target = np.asarray(target, dtype=float)
        here = self.position
        if np.linalg.norm(here[:2] - target[:2]) > 1e-4:
            self.move_to([here[0], here[1], TRAVEL_HEIGHT])
            self.move_to([target[0], target[1], TRAVEL_HEIGHT])
        self.move_to(target)

    def grasp(self) -> Tube:
        """Close the gripper on the tube at the gripper. Grasping is an attachment, not friction."""
        w = self.world
        if w.held_tube():
            raise DriverError("already_holding", "The gripper is already holding a tube")
        tube = next((t for t in w.tubes if np.linalg.norm(w.tube_position(t) - self.position) <= GRASP_TOLERANCE), None)
        if tube is None:
            raise DriverError("nothing_to_grasp", "No tube is within reach of the gripper")
        if tube.at == "reader":
            w.reader_value = None
        tube.at, tube.rack, tube.slot, tube.state = "gripper", None, None, None
        w.gripper_closed = True
        self.wait(0.2)
        return tube

    def release(self, *, at: str, rack: RackId | None = None, slot: int | None = None, state: str | None = None) -> None:
        tube = self.world.held_tube()
        if tube is None:
            raise DriverError("not_holding", "The gripper is not holding a tube")
        tube.at, tube.rack, tube.slot, tube.state = at, rack, slot, state
        self.world.gripper_closed = False
        self.wait(0.2)

    # --- classical primitives ---------------------------------------------------

    def pick(self, tube: Tube) -> None:
        self.travel_to(self.world.tube_position(tube))
        self.grasp()

    def place_in_rack(self, rack: RackId) -> int:
        w = self.world
        if w.held_tube() is None:
            raise DriverError("not_holding", "The gripper is not holding a tube")
        slot = w.free_slot(rack)
        if slot is None:
            raise DriverError("rack_full", f"{rack} has no free slot")
        self.travel_to(w.slot_position(rack, slot))
        self.release(at="rack", rack=rack, slot=slot)
        return slot

    def press(self, ref: str) -> None:
        w = self.world
        self.travel_to(self.named_point(ref))
        if ref == "reader.start_button":
            tube = w.tube_in_reader()
            seated = tube is not None and tube.state == "seated"
            w.reader_value = tube.value if seated and not w.faults.reader_silent else None
        self.wait(0.2)

    def home(self) -> None:
        self.travel_to(self.named_point("home"))

    # --- names and sensors ------------------------------------------------------

    def named_point(self, ref: str) -> np.ndarray:
        point = self.world.named_point(ref)
        if point is None:
            raise DriverError("unknown_target", f'Unknown target "{ref}"')
        return point

    def read_sensor(self, name: str):
        w = self.world
        if name == "reader.sample_present":
            tube = w.tube_in_reader()
            return tube is not None and tube.state == "seated"
        if name == "reader.value":
            return w.reader_value
        if name == "gripper.holding":
            return w.held_tube() is not None
        raise DriverError("unknown_sensor", f'Unknown sensor "{name}"')
