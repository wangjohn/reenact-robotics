"""Builds the MuJoCo model: the UR5e arm, a two-finger gripper, and the bench objects.

The racks, reader and tubes are mocap bodies, so one compiled model serves every
bench layout. The model is compiled once per process.
"""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

import mujoco

from .bench import RACK_IDS, RACK_SIZE, READER_SIZE, SLOTS
from .look import dress

MODELS_DIR = Path(os.environ.get("REENACT_MODELS_DIR", Path(__file__).resolve().parents[2] / "models"))
UR5E = MODELS_DIR / "universal_robots_ur5e" / "ur5e.xml"

TUBE_RADIUS = 0.008
TUBE_LENGTH = 0.1
TCP_OFFSET = 0.14  # flange to the point between the fingertips
FINGER_OPEN = 0.022
FINGER_CLOSED = 0.009

RACK_COLOUR = {
    "input_rack": (0.63, 0.63, 0.67, 1),
    "keep_rack": (0.055, 0.486, 0.353, 1),
    "discard_rack": (1.0, 0.478, 0.102, 1),
}


@lru_cache(maxsize=1)
def build_model() -> mujoco.MjModel:
    if not UR5E.exists():
        raise FileNotFoundError(f"UR5e model not found at {UR5E}. Run backend/scripts/fetch_models.sh.")
    spec = mujoco.MjSpec.from_file(str(UR5E))
    world = spec.worldbody
    spec.visual.global_.offwidth, spec.visual.global_.offheight = 1280, 800  # largest server-side render
    box, cylinder = mujoco.mjtGeom.mjGEOM_BOX, mujoco.mjtGeom.mjGEOM_CYLINDER

    world.add_light(pos=[0.4, -0.4, 1.6], dir=[-0.2, 0.5, -1], diffuse=[0.7, 0.7, 0.68])
    world.add_light(pos=[-0.6, 1.2, 1.2], dir=[0.4, -0.6, -1], diffuse=[0.3, 0.3, 0.32], castshadow=False)
    world.add_geom(name="bench", type=box, size=[0.6, 0.5, 0.01], pos=[0, 0.3, -0.01], rgba=[1, 1, 1, 1], conaffinity=3)

    for rack in RACK_IDS:
        body = world.add_body(name=rack, mocap=True)
        w, d, h = RACK_SIZE
        body.add_geom(name=rack, type=box, size=[w / 2, d / 2, h / 2], pos=[0, 0, h / 2], rgba=RACK_COLOUR[rack], conaffinity=3)

    reader = world.add_body(name="reader", mocap=True)
    w, d, h = READER_SIZE
    reader.add_geom(name="reader", type=box, size=[w / 2, d / 2, h / 2], pos=[0, 0, h / 2], rgba=[0.169, 0.424, 0.69, 1], conaffinity=3)
    reader.add_geom(name="reader_slot", type=cylinder, size=[0.012, 0.001], pos=[0, 0, h + 0.001],
                    rgba=[0.07, 0.07, 0.075, 1], contype=0, conaffinity=0)
    reader.add_geom(name="reader_button", type=cylinder, size=[0.012, 0.004], pos=[0.055, -0.035, h + 0.004],
                    rgba=[0.9, 0.9, 0.9, 1], contype=0, conaffinity=0)

    for i in range(SLOTS):
        tube = world.add_body(name=f"tube-{i + 1}", mocap=True)
        tube.add_geom(name=f"tube-{i + 1}", type=cylinder, size=[TUBE_RADIUS, TUBE_LENGTH / 2],
                      rgba=[0.07, 0.07, 0.075, 1], contype=0, conaffinity=0)

    # The gripper's geoms (contype 2) collide with bench objects (conaffinity 3) but not with the arm.
    # A simple parallel gripper on the UR5e's tool flange.
    flange = spec.body("wrist_3_link")
    gripper = flange.add_body(name="gripper", pos=[0, 0.1, 0], quat=[-1, 1, 0, 0])
    grey = [0.32, 0.32, 0.36, 1]
    gripper.add_geom(name="palm", type=box, size=[0.04, 0.02, 0.012], pos=[0, 0, 0.012], rgba=grey, contype=2, conaffinity=0)
    for name, sign in (("finger_left", 1), ("finger_right", -1)):
        finger = gripper.add_body(name=name, pos=[0, 0, 0.024])
        finger.add_joint(name=name, type=mujoco.mjtJoint.mjJNT_SLIDE, axis=[sign, 0, 0], range=[0, 0.03])
        finger.add_geom(name=name, type=box, size=[0.004, 0.012, 0.062], pos=[0, 0, 0.062], rgba=grey, contype=2, conaffinity=0)
        act = spec.add_actuator(name=name, target=name, trntype=mujoco.mjtTrn.mjTRN_JOINT)
        act.set_to_position(kp=200, kv=20)
    gripper.add_site(name="tcp", pos=[0, 0, TCP_OFFSET])

    # Real UR controllers compensate for gravity; without it the position servos sag by about a centimetre.
    for body in spec.bodies:
        if not body.mocap and body.name != "world":
            body.gravcomp = 1

    dress(spec, table="bench")
    return spec.compile()
