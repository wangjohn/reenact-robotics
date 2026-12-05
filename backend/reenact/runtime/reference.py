"""The hand-written reference skill, read from skills/sort-samples at the repo root."""

import json
from pathlib import Path

from .skill import SkillInput, import_files

SKILLS_DIR = Path(__file__).resolve().parents[3] / "skills"


def reference_skill(name: str = "sort-samples") -> SkillInput:
    folder = SKILLS_DIR / name
    return import_files(
        (folder / "SKILL.md").read_text(),
        json.loads((folder / "program.json").read_text()),
        json.loads((folder / "checks.json").read_text()),
    )
