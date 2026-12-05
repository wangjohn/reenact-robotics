"""How the scene looks in MuJoCo's own renders, which are the pictures Claude sees.

Nothing here changes the physics. A material's name is also sent to the browser, which
has a matching look for each name (components/look.tsx), so both views agree.
"""

from __future__ import annotations

from pathlib import Path

import mujoco
from PIL import Image

TEXTURES = Path(__file__).resolve().parents[3] / "public" / "look"


def dress(spec: mujoco.MjSpec, table: str) -> None:
    """Adds room-like lighting, a soft backdrop and a wood table top to a model that is about to be compiled."""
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
