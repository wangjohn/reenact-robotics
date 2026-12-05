"""The hand-written example skills, read from skills/ at the repo root. Each folder
holds the skill's files and the scene it was written for."""

import json
from pathlib import Path

from ..sim.scene import SceneSpec
from .skill import SkillInput, import_files

SKILLS_DIR = Path(__file__).resolve().parents[3] / "skills"
EXAMPLES = ("pen-to-tray", "sort-blocks", "pack-kit", "stack-blocks", "jenga-tower")


def example(name: str) -> tuple[SkillInput, SceneSpec]:
    folder = SKILLS_DIR / name
    skill = import_files((folder / "SKILL.md").read_text(), json.loads((folder / "program.json").read_text()),
                         json.loads((folder / "checks.json").read_text()))
    return skill, SceneSpec.model_validate_json((folder / "scene.json").read_text())
