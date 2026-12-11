"""Builds the MuJoCo model for a scene: the UR5e arm, a two-finger gripper, the table
and the scene's things.

Movable things are free bodies with real contact physics. Each has a weld to the
gripper that is switched on while it is held: grasping is an attachment, not friction.
The gripper and arm collide with the table and with every thing; a held thing collides with everything but the arm.
"""

from __future__ import annotations

import math
import os
from functools import lru_cache
from pathlib import Path

import mujoco

from .look import dress
from .scene import COLORS, WALL, SceneSpec, Thing

MODELS_DIR = Path(os.environ.get("REENACT_MODELS_DIR", Path(__file__).resolve().parents[2] / "models"))
UR5E = MODELS_DIR / "universal_robots_ur5e" / "ur5e.xml"

INK_DOTS = 240  # marks each pen or pencil can leave, when the scene has a sheet to draw on
PENCIL_LEAD = (0.2, 0.2, 0.23)  # what a pencil leaves, and any marker whose own color would not show on paper
PALE = ("wood", "white", "gray", "yellow", "pink")
PENCIL_WOOD = (0.9, 0.78, 0.6)  # the sharpened wood of a pencil, between its barrel and its lead
PEN_NOSE = (0.62, 0.62, 0.66)  # the metal nose of a pen
INK_PARKED = -0.01  # unused marks wait inside the table top, out of sight
CONTACT_SOLREF = [0.005, 1]  # stiffer than MuJoCo's default, so a tall stack of slender blocks does not sway and topple
TCP_OFFSET = 0.14  # flange to the tool point, between the finger pads
FINGER_BASE, FINGER_LENGTH = 0.024, 0.124
TIPS_BELOW_TCP = FINGER_BASE + FINGER_LENGTH - TCP_OFFSET  # the fingertips reach this far past the tool point
FINGER_OPEN = 0.03
THING_GROUP = 1  # geom group of the table and things; rays that look for a surface only see this group

BOX, CYLINDER = mujoco.mjtGeom.mjGEOM_BOX, mujoco.mjtGeom.mjGEOM_CYLINDER


def _add_thing(spec: mujoco.MjSpec, t: Thing, base: float) -> None:
    sx, sy, sz = t.size
    half_yaw = math.radians(t.yaw) / 2
    # A thing resting on another starts a hair above it and settles, rather than starting inside it.
    body = spec.worldbody.add_body(name=t.name, pos=[*t.pos, base + sz / 2 + (0.001 if base else 0)], quat=[math.cos(half_yaw), 0, 0, math.sin(half_yaw)])
    # Collision bits: 1 the arm's links and things, 2 the gripper, 4 a held thing (see World.hold). Things meet the
    # arm, the gripper and each other. A held thing meets the table and other things but not the arm holding it.
    # Friction 0.5: wood on wood is about 0.3 to 0.5, so towers are no steadier than real ones.
    common = {"rgba": [*COLORS[t.color], 1], "group": THING_GROUP, "conaffinity": 7,
              "friction": [0.5, 0.01, 0.002], "density": 400, "solref": CONTACT_SOLREF}

    if t.shape in ("box", "sheet"):
        body.add_geom(name=t.name, type=BOX, size=[sx / 2, sy / 2, sz / 2], **common)
    elif t.shape == "cylinder":
        body.add_geom(name=t.name, type=CYLINDER, size=[sx / 2, sz / 2], **common, **ROLLING)
    elif t.shape == "rod" and t.marks and sx == max(t.size):
        # A pen or pencil narrows to a point at one end (its own -x), and that point is what writes (World.tip).
        tip = tip_length(t)
        body.add_geom(name=t.name, type=CYLINDER, size=[sz / 2, (sx - tip) / 2], pos=[tip / 2, 0, 0], quat=[1, 0, 1, 0], **common, **ROLLING)
        cone = {**common, "rgba": [*(PENCIL_WOOD if ink_color(t) == PENCIL_LEAD else PEN_NOSE), 1]}
        point = {**common, "rgba": [*ink_color(t), 1]}
        for i, (width, look) in enumerate(((0.78, cone), (0.56, cone), (0.34, point))):  # from the barrel to the point
            body.add_geom(name=f"{t.name}/tip{i}", type=CYLINDER, size=[sz / 2 * width, tip / 6], pos=[-sx / 2 + tip * (5 - 2 * i) / 6, 0, 0],
                          quat=[1, 0, 1, 0], **look, **ROLLING)
    elif t.shape == "rod":
        body.add_geom(name=t.name, type=CYLINDER, size=[sz / 2, sx / 2], quat=[1, 0, 1, 0], **common, **ROLLING)
    elif t.shape == "bin":
        body.add_geom(name=t.name, type=BOX, size=[sx / 2, sy / 2, WALL / 2], pos=[0, 0, -sz / 2 + WALL / 2], **common)
        for i, (x, y, hx, hy) in enumerate([(sx / 2, 0, WALL / 2, sy / 2), (-sx / 2, 0, WALL / 2, sy / 2),
                                            (0, sy / 2, sx / 2, WALL / 2), (0, -sy / 2, sx / 2, WALL / 2)]):
            body.add_geom(name=f"{t.name}/wall{i}", type=BOX, size=[hx, hy, sz / 2], pos=[x, y, 0], **common)
    else:  # cup: a floor and a ring of wall segments
        r, n = sx / 2, 12
        body.add_geom(name=t.name, type=CYLINDER, size=[r, WALL / 2], pos=[0, 0, -sz / 2 + WALL / 2], **common)
        for i in range(n):
            a = 2 * math.pi * i / n
            body.add_geom(name=f"{t.name}/wall{i}", type=BOX, size=[WALL / 2, r * math.tan(math.pi / n), sz / 2],
                          pos=[r * math.cos(a), r * math.sin(a), 0], quat=[math.cos(a / 2), 0, 0, math.sin(a / 2)], **common)

    if not t.fixed:
        body.add_freejoint(name=t.name)
        weld = spec.add_equality(name=t.name, type=mujoco.mjtEq.mjEQ_WELD, objtype=mujoco.mjtObj.mjOBJ_BODY,
                                 name1="robot/gripper", name2=t.name, active=False)
        weld.solref = [0.004, 1]  # stiff, so a held thing does not lag behind the gripper


# Round things resist rolling, as real ones do (a pencil has flats, a can a rim); without it a nudge sends them
# rolling across the table. Rolling friction needs all six contact dimensions.
ROLLING = {"condim": 6}


def tip_length(t: Thing) -> float:
    """How much of a marker's length is its narrowing tip."""
    return min(0.015, t.size[0] / 5)


def markers(scene: SceneSpec) -> list[str]:
    """The things that leave ink, in the scene's order."""
    return [t.name for t in scene.things if t.marks]


def ink_color(marker) -> tuple[float, float, float]:
    """A pen writes in its own color; a pencil, or a marker too pale to show on paper, writes dark gray."""
    return PENCIL_LEAD if marker is None or marker.color in PALE else COLORS[marker.color]


def build_model(scene: SceneSpec) -> mujoco.MjModel:
    """A fresh model for this scene. Each world gets its own copy because holding a thing writes to the model."""
    return _compile(scene.model_dump_json()).__copy__()


@lru_cache(maxsize=32)
def _compile(scene_json: str) -> mujoco.MjModel:
    if not UR5E.exists():
        raise FileNotFoundError(f"UR5e model not found at {UR5E}. Run backend/scripts/fetch_models.sh.")
    scene = SceneSpec.model_validate_json(scene_json)
    spec = mujoco.MjSpec.from_file(str(UR5E))
    world = spec.worldbody
    spec.visual.global_.offwidth, spec.visual.global_.offheight = 1280, 800  # largest server-side render
    spec.option.impratio = 10  # firmer friction, so stacks do not creep
    spec.option.cone = mujoco.mjtCone.mjCONE_ELLIPTIC

    world.add_light(pos=[0.4, -0.4, 1.6], dir=[-0.2, 0.5, -1], diffuse=[0.7, 0.7, 0.68])
    world.add_light(pos=[-0.6, 1.2, 1.2], dir=[0.4, -0.6, -1], diffuse=[0.3, 0.3, 0.32], castshadow=False)
    world.add_geom(name="table/top", type=BOX, size=[0.65, 0.5, 0.01], pos=[0, 0.35, -0.01], rgba=[1, 1, 1, 1],
                   conaffinity=7, group=THING_GROUP, friction=[0.5, 0.01, 0.001], solref=CONTACT_SOLREF)

    # A simple parallel gripper on the UR5e's tool flange. Its geoms (contype 2) meet the table and things.
    flange = spec.body("wrist_3_link")
    gripper = flange.add_body(name="gripper", pos=[0, 0.1, 0], quat=[-1, 1, 0, 0])
    gray = [0.32, 0.32, 0.36, 1]
    gripper.add_geom(name="gripper/palm", type=BOX, size=[0.045, 0.02, 0.012], pos=[0, 0, 0.012], rgba=gray, contype=2, conaffinity=0, group=2)
    for name, sign in (("finger_left", 1), ("finger_right", -1)):
        finger = gripper.add_body(name=name, pos=[0, 0, FINGER_BASE])
        finger.add_joint(name=name, type=mujoco.mjtJoint.mjJNT_SLIDE, axis=[sign, 0, 0], range=[0, 0.04])
        finger.add_geom(name=f"gripper/{name}", type=BOX, size=[0.004, 0.012, FINGER_LENGTH / 2], pos=[0, 0, FINGER_LENGTH / 2], rgba=gray, contype=2, conaffinity=0, group=2)
        act = spec.add_actuator(name=name, target=name, trntype=mujoco.mjtTrn.mjTRN_JOINT)
        act.set_to_position(kp=200, kv=20)
    gripper.add_site(name="tcp", pos=[0, 0, TCP_OFFSET])

    # Real UR controllers compensate for gravity; without it the position servos sag by about a centimeter.
    # The robot's bodies get a prefix so a thing can be called anything ("base", say).
    for body in spec.bodies:
        if body.name != "world":
            body.gravcomp = 1
            body.name = f"robot/{body.name}"

    for thing in scene.things:
        _add_thing(spec, thing, scene.base(thing))
    if any(t.shape == "sheet" for t in scene.things):
        # Ink: flat dots that a pen leaves on paper. They are moved, never simulated, so a recording replays them.
        # Each marker has its own supply, in its own color. They come last and in the scene's order, so a recording
        # made when there were fewer still lines up with the bodies it knows.
        for n, marker in enumerate([scene.thing(name) for name in markers(scene)] or [None]):
            for i in range(INK_DOTS):
                dot = world.add_body(name=f"ink/{n * INK_DOTS + i}", pos=[0, 0.35, INK_PARKED], mocap=True)
                dot.add_geom(type=CYLINDER, size=[0.0014, 0.00015], rgba=[*ink_color(marker), 1], contype=0, conaffinity=0, group=THING_GROUP)
    dress(spec, table="table/top")
    return spec.compile()
