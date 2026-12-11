"""How the scene looks in MuJoCo's own renders, which are the pictures Claude sees.

Nothing here changes the physics. A material's name is also sent to the browser, which
has a matching look for each name (components/look.tsx), so both views agree.
"""

from __future__ import annotations

from pathlib import Path

import mujoco
import numpy as np
from PIL import Image

from . import props

TEXTURES = Path(__file__).resolve().parents[3] / "public" / "look"


def dress(spec: mujoco.MjSpec, table: str) -> None:
    """Adds room-like lighting, a backdrop, a wood table with legs and some clutter to a model that is about to be compiled."""
    spec.visual.quality.shadowsize = 4096
    spec.visual.quality.offsamples = 8
    spec.visual.headlight.ambient = [0.45, 0.45, 0.45]
    spec.visual.headlight.diffuse = [0.25, 0.25, 0.25]
    spec.visual.headlight.specular = [0, 0, 0]

    spec.add_texture(name="backdrop", type=mujoco.mjtTexture.mjTEXTURE_SKYBOX, builtin=mujoco.mjtBuiltin.mjBUILTIN_GRADIENT,
                     rgb1=[0.93, 0.93, 0.91], rgb2=[0.55, 0.56, 0.58], width=256, height=256)

    wood = spec.add_material(name="wood", specular=0.25, shininess=0.4, reflectance=0.04)
    file = TEXTURES / "wood_diff.jpg"
    if file.exists():
        image = Image.open(file).convert("RGB").transpose(Image.Transpose.ROTATE_90)  # the grain runs along the table's long side
        texture = spec.add_texture(name="wood", type=mujoco.mjtTexture.mjTEXTURE_2D, width=image.width, height=image.height, nchannel=3)
        texture.data = image.tobytes()
        wood.textures[mujoco.mjtTextureRole.mjTEXROLE_RGB] = "wood"
        wood.texuniform = True  # tile by meters, not once per face
        wood.texrepeat = [1, 1]  # components/look.tsx uses the same number
    else:
        wood.rgba = [0.62, 0.45, 0.3, 1]
    geom = spec.geom(table)
    geom.material, geom.rgba = "wood", [0.5, 0.5, 0.5, 1]  # the default color, which lets the material decide

    for material in spec.materials:  # the arm: painted metal and plastic, slightly glossy
        if material.name != "wood":
            material.specular, material.shininess = 0.6, 0.6
    _furnish(spec, geom)


FLOOR = -0.75  # the table top is z = 0

# Finishes for the furniture and clutter: name -> color. The browser has a look for each name.
FINISHES = {
    "steel": (0.13, 0.14, 0.15, 1), "aluminum": (0.78, 0.79, 0.8, 1), "trackpad": (0.72, 0.73, 0.745, 1),
    "well": (0.03, 0.03, 0.032, 1), "keys": (0.075, 0.075, 0.08, 1), "bezel": (0.012, 0.012, 0.014, 1),
    "screen": (0.09, 0.1, 0.125, 1), "panel": (0.06, 0.068, 0.085, 1), "glyphs": (0.5, 0.54, 0.6, 1), "accent": (0.3, 0.68, 0.55, 1),
    "ceramic": (0.93, 0.92, 0.89, 1), "coffee": (0.16, 0.09, 0.05, 1), "cover": (0.1, 0.16, 0.28, 1),
    "paper": (0.95, 0.94, 0.9, 1), "pen": (0.75, 0.1, 0.1, 1), "legend": (0.5, 0.51, 0.53, 1),
    "bolt": (0.7, 0.71, 0.72, 1), "banding": (0.6, 0.44, 0.27, 1), "anodized": (0.05, 0.05, 0.055, 1),
    "cabinet": (0.72, 0.73, 0.74, 1), "hazard": (0.95, 0.75, 0.05, 1), "stop": (0.8, 0.06, 0.05, 1),
}
LIT = {"screen": 0.3, "panel": 0.3, "glyphs": 0.9, "accent": 0.9}  # what glows: a laptop's screen and what is on it


def _furnish(spec: mujoco.MjSpec, top: mujoco.MjsGeom) -> None:
    """Gives the table a frame, legs and an edge, and puts a few everyday things on it, beside the robot's base
    and away from the work area. All of it is for looks only: group 2, and it collides with nothing."""
    for name, rgba in FINISHES.items():
        spec.add_material(name=name, rgba=rgba, specular=0.4, shininess=0.5, emission=LIT.get(name, 0))

    def add(thing: dict[str, props.Mesh], pos: list[float], yaw: float = 0, body: str = "world") -> None:
        quat = [np.cos(yaw / 2), 0, 0, np.sin(yaw / 2)]  # a turn about z
        for finish, (verts, faces) in thing.items():
            name = f"prop{len(spec.meshes)}"
            spec.add_mesh(name=name, uservert=verts.flatten(), userface=faces.flatten())
            spec.body(body).add_geom(type=mujoco.mjtGeom.mjGEOM_MESH, meshname=name, material=finish, pos=pos, quat=quat, group=2, contype=0, conaffinity=0)

    (cx, cy, top_z), (hx, hy, hz) = top.pos, top.size
    spec.worldbody.add_geom(type=mujoco.mjtGeom.mjGEOM_PLANE, size=[4, 4, 0.1], pos=[cx, cy, FLOOR], rgba=[0.5, 0.48, 0.45, 1],
                            group=2, contype=0, conaffinity=0)
    back = cy - hy  # the edge behind the robot
    add(props.table(hx, hy, 2 * hz, top_z + hz - FLOOR), [cx, cy, top_z + hz])
    add(props.mount(), [0, 0, 0])
    add(props.wiring(back, FLOOR), [0, 0, 0])
    # An open laptop facing the work area, a mug of coffee, and a notebook with a pen on it.
    add(props.laptop(), [cx - 0.36, back + 0.2, 0.001], -0.35)
    add(props.mug(), [cx + 0.46, back + 0.24, 0], 0.6)
    add(props.notebook(), [cx + 0.36, back + 0.1, 0], 0.25)
    add(props.pen(), [cx + 0.375, back + 0.1, 0.014], 1.1)
    # The gripper's simple boxes are what the simulator feels; what is seen is a shell around each.
    for name in ("palm", "finger_left", "finger_right"):
        spec.geom(f"gripper/{name}").group = 3
    add(props.gripper(), [0, 0, 0], body="robot/gripper")
    add(props.finger(), [0, 0, 0], body="robot/finger_left")
    add(props.finger(), [0, 0, 0], np.pi, body="robot/finger_right")
