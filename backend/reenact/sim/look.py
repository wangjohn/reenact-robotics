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
    "screen": (0.07, 0.08, 0.1, 1), "glyphs": (0.62, 0.66, 0.72, 1), "accent": (0.25, 0.75, 0.56, 1),
    "ceramic": (0.93, 0.92, 0.89, 1), "coffee": (0.16, 0.09, 0.05, 1), "cover": (0.1, 0.16, 0.28, 1),
    "paper": (0.95, 0.94, 0.9, 1), "pen": (0.75, 0.1, 0.1, 1),
}
LIT = {"screen": 0.3, "glyphs": 0.9, "accent": 0.9}  # what glows: a laptop's screen and what is on it


def _furnish(spec: mujoco.MjSpec, top: mujoco.MjsGeom) -> None:
    """Gives the table a frame and legs and puts a few everyday things on it, beside the robot's base
    and away from the work area. All of it is for looks only: group 2, and it collides with nothing."""
    for name, rgba in FINISHES.items():
        spec.add_material(name=name, rgba=rgba, specular=0.4, shininess=0.5, emission=LIT.get(name, 0))
    box = mujoco.mjtGeom.mjGEOM_BOX

    def add(kind, material: str, size: list[float], pos: list[float], yaw: float = 0, **more) -> None:
        quat = np.zeros(4)
        mujoco.mju_euler2Quat(quat, np.array([yaw, 0.0, 0.0]), "zxy")  # turn about z
        spec.worldbody.add_geom(type=kind, material=material, size=size, pos=pos, quat=quat, group=2, contype=0, conaffinity=0, **more)

    (cx, cy, top_z), (hx, hy, hz) = top.pos, top.size
    under = top_z - hz
    spec.worldbody.add_geom(type=mujoco.mjtGeom.mjGEOM_PLANE, size=[4, 4, 0.1], pos=[cx, cy, FLOOR], rgba=[0.5, 0.48, 0.45, 1],
                            group=2, contype=0, conaffinity=0)
    add(box, "steel", [hx - 0.04, hy - 0.04, 0.03], [cx, cy, under - 0.03])
    for sx in (-1, 1):
        for sy in (-1, 1):
            add(box, "steel", [0.025, 0.025, (under - FLOOR) / 2], [cx + sx * (hx - 0.065), cy + sy * (hy - 0.065), (under + FLOOR) / 2])

    back = cy - hy  # the edge behind the robot
    # An open laptop facing the work area, a mug of coffee, and a notebook with a pen on it.
    for thing, pos, yaw in [(props.laptop(), [cx - 0.36, back + 0.2, 0], -0.35), (props.mug(), [cx + 0.46, back + 0.24, 0], 0.6),
                            (props.notebook(), [cx + 0.36, back + 0.1, 0], 0.25), (props.pen(), [cx + 0.375, back + 0.1, 0.014], 1.1)]:
        for finish, (verts, faces) in thing.items():
            name = f"prop{len(spec.meshes)}"
            spec.add_mesh(name=name, uservert=verts.flatten(), userface=faces.flatten())
            add(mujoco.mjtGeom.mjGEOM_MESH, finish, [0, 0, 0], pos, yaw=yaw, meshname=name)
