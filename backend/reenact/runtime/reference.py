"""The hand-written example skills, read from examples/ at the repo root. Each folder
holds the skill's files and the scene it was written for. Tests and evals use them; the app does not
show them, because it only shows skills taught from a real video (examples/recordings/)."""

import json
from pathlib import Path

from ..sim.scene import SceneSpec
from .skill import SkillInput, import_files

EXAMPLES_DIR = Path(__file__).resolve().parents[3] / "examples"
EXAMPLES = ("pen-to-tray", "sort-blocks", "pack-kit", "stack-blocks", "jenga-tower", "block-tower", "pink-then-blue", "dominoes", "smiley-face")


def example(name: str) -> tuple[SkillInput, SceneSpec]:
    folder = EXAMPLES_DIR / name
    skill = import_files((folder / "SKILL.md").read_text(), json.loads((folder / "program.json").read_text()),
                         json.loads((folder / "checks.json").read_text()))
    return skill, SceneSpec.model_validate_json((folder / "scene.json").read_text())
