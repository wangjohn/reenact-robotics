"""How the scene looks in MuJoCo's own renders, which are the pictures Claude sees.

Nothing here changes the physics. A material's name is also sent to the browser, which
has a matching look for each name (components/look.tsx), so both views agree.
"""

from __future__ import annotations

from pathlib import Path

import mujoco
import numpy as np
from PIL import Image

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
        image = Image.open(file).convert("RGB")
        texture = spec.add_texture(name="wood", type=mujoco.mjtTexture.mjTEXTURE_2D, width=image.width, height=image.height, nchannel=3)
        texture.data = image.tobytes()
        wood.textures[mujoco.mjtTextureRole.mjTEXROLE_RGB] = "wood"
        wood.texuniform = True  # tile by metres, not once per face
        wood.texrepeat = [1.5, 1.5]  # components/look.tsx uses the same number
    else:
        wood.rgba = [0.62, 0.45, 0.3, 1]
    geom = spec.geom(table)
    geom.material, geom.rgba = "wood", [0.5, 0.5, 0.5, 1]  # the default colour, which lets the material decide

    for material in spec.materials:  # the arm: painted metal and plastic, slightly glossy
        if material.name != "wood":
            material.specular, material.shininess = 0.6, 0.6
    _furnish(spec, geom)


FLOOR = -0.75  # the table top is z = 0

# Finishes for the furniture and clutter: name -> colour. The browser has a look for each name.
FINISHES = {
    "steel": (0.13, 0.14, 0.15, 1), "aluminium": (0.75, 0.76, 0.78, 1), "screen": (0.55, 0.68, 0.9, 1),
    "ceramic": (0.93, 0.92, 0.89, 1), "coffee": (0.16, 0.09, 0.05, 1), "cover": (0.1, 0.16, 0.28, 1),
    "paper": (0.95, 0.94, 0.9, 1), "pen": (0.75, 0.1, 0.1, 1),
}


def _furnish(spec: mujoco.MjSpec, top: mujoco.MjsGeom) -> None:
    """Gives the table a frame and legs and puts a few everyday things on it, beside the robot's base
    and away from the work area. All of it is for looks only: group 2, and it collides with nothing."""
    for name, rgba in FINISHES.items():
        spec.add_material(name=name, rgba=rgba, specular=0.4, shininess=0.5, emission=0.8 if name == "screen" else 0)
    box, cylinder = mujoco.mjtGeom.mjGEOM_BOX, mujoco.mjtGeom.mjGEOM_CYLINDER

    def add(kind, material: str, size: list[float], pos: list[float], yaw: float = 0, tilt: float = 0) -> None:
        quat = np.zeros(4)
        mujoco.mju_euler2Quat(quat, np.array([yaw, tilt, 0.0]), "zxy")  # turn about z, then lean about its own x
        spec.worldbody.add_geom(type=kind, material=material, size=size, pos=pos, quat=quat, group=2, contype=0, conaffinity=0)

    (cx, cy, top_z), (hx, hy, hz) = top.pos, top.size
    under = top_z - hz
    spec.worldbody.add_geom(type=mujoco.mjtGeom.mjGEOM_PLANE, size=[4, 4, 0.1], pos=[cx, cy, FLOOR], rgba=[0.5, 0.48, 0.45, 1],
                            group=2, contype=0, conaffinity=0)
    add(box, "steel", [hx - 0.04, hy - 0.04, 0.03], [cx, cy, under - 0.03])
    for sx in (-1, 1):
        for sy in (-1, 1):
            add(box, "steel", [0.025, 0.025, (under - FLOOR) / 2], [cx + sx * (hx - 0.065), cy + sy * (hy - 0.065), (under + FLOOR) / 2])

    back = cy - hy  # the edge behind the robot
    # A laptop, open, facing the work area.
    add(box, "aluminium", [0.155, 0.108, 0.007], [cx - 0.36, back + 0.2, 0.007], yaw=-0.35)
    add(box, "screen", [0.14, 0.085, 0.001], [cx - 0.355, back + 0.21, 0.0145], yaw=-0.35)
    add(box, "aluminium", [0.155, 0.004, 0.105], [cx - 0.397, back + 0.097, 0.11], yaw=-0.35, tilt=0.3)
    add(box, "screen", [0.146, 0.001, 0.096], [cx - 0.395, back + 0.102, 0.111], yaw=-0.35, tilt=0.3)
    # A mug of coffee.
    add(cylinder, "ceramic", [0.04, 0.047], [cx + 0.46, back + 0.24, 0.047])
    add(cylinder, "coffee", [0.035, 0.001], [cx + 0.46, back + 0.24, 0.094])
    add(box, "ceramic", [0.006, 0.014, 0.026], [cx + 0.508, back + 0.24, 0.047])
    # A notebook with a page showing and a pen on it.
    add(box, "cover", [0.075, 0.105, 0.006], [cx + 0.36, back + 0.1, 0.006], yaw=0.25)
    add(box, "paper", [0.07, 0.1, 0.001], [cx + 0.36, back + 0.1, 0.0125], yaw=0.25)
    add(cylinder, "pen", [0.005, 0.07], [cx + 0.37, back + 0.1, 0.019], yaw=-0.5, tilt=1.5708)
