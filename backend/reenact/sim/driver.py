"""The driver layer. This is the only code that moves the arm, and it rejects any
motion outside the limits it publishes in its reference.

It is shaped like a Model Hardware Standard driver (a reference listing capabilities
and enforced limits) but does not use the standard.
"""

from __future__ import annotations

import math

import mujoco
import numpy as np

from .world import FPS, HOME, World

REFERENCE = {
    "device": "simulated-ur5e",
    "kind": "simulation",
    "simulator": f"MuJoCo {mujoco.__version__}",
    "capabilities": ["move_to", "pick", "place"],
    "grasp": "top-down only; a held thing keeps its tilt and can be turned about the vertical",
    "limits": {
        "workspace": {"min": [-0.6, 0.15, 0.008], "max": [0.6, 0.8, 0.6]},
        "max_speed_m_s": 0.5,
    },
}

TRAVEL_HEIGHT = 0.3
GRASP_TOLERANCE = 0.015
MIN_GRASP_HEIGHT = 0.012  # keeps the fingertips off the surface under a flat thing
RELEASE_GAP = 0.003  # a placed thing is let go this far above the surface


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
        self.world.advance(self._q, 1 / FPS)
        hits = self.world.arm_contacts()
        if hits:
            raise DriverError("collision", f"The gripper would collide with {hits[0]}")

    def wait(self, seconds: float) -> None:
        for _ in range(max(1, round(seconds * FPS))):
            self.world.advance(self._q, 1 / FPS)

    def travel_to(self, target, yaw: float | None = None) -> None:
        """Lift, travel at a safe height (turning on the way), then descend."""
        target = np.asarray(target, dtype=float)
        here = self.position
        if np.linalg.norm(here[:2] - target[:2]) > 1e-4:
            self.move_to([here[0], here[1], TRAVEL_HEIGHT])
            self.move_to([target[0], target[1], TRAVEL_HEIGHT], yaw)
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

    def place(self, xy, yaw: float | None = None, *, drop_from: float | None = None) -> None:
        """Set the held thing down at a point, on whatever surface is there, optionally turned
        to face a direction. With drop_from, let go at that height instead (into a bin)."""
        w = self.world
        name = w.held
        if name is None:
            raise DriverError("not_holding", "The gripper is not holding anything")
        bottom_to_tcp = self.position[2] - (w.position(name)[2] - w.half_height(name))
        surface = w.surface_height(xy, ignore=name) if drop_from is None else drop_from
        centre_to_tcp = self.position[:2] - w.position(name)[:2]
        gripper_yaw = None if yaw is None else self.yaw + (yaw - w.yaw(name))
        self.travel_to([xy[0] + centre_to_tcp[0], xy[1] + centre_to_tcp[1], surface + RELEASE_GAP + bottom_to_tcp], gripper_yaw)
        w.let_go()
        self.wait(0.5)

    def home(self) -> None:
        self.travel_to(HOME, 0.0)
