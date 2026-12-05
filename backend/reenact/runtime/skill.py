"""The skill: a readable folder holding the intent (SKILL.md), a deterministic
program (program.json), named checks (checks.json) and evidence."""

from __future__ import annotations

import json
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

RECOVERIES = ("retry", "regrasp_and_retry", "return_and_skip", "stop")
Recovery = Literal["retry", "regrasp_and_retry", "return_and_skip", "stop"]
RECOVERY_LABELS = {
    "retry": "Retry the step",
    "regrasp_and_retry": "Re-grasp and retry",
    "return_and_skip": "Return the tube and skip it",
    "stop": "Stop and call a person",
}

CheckName = Literal["tube_seated", "gripper_holding", "rack_slot_free", "reading_available"]
CHECK_NAMES = ("tube_seated", "gripper_holding", "rack_slot_free", "reading_available")


class _Step(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    retries: int | None = Field(default=None, ge=0, le=5)  # extra attempts after the first fails
    on_fail: Literal["escalate", "stop"] | None = None


class Pick(_Step):
    op: Literal["pick"]
    object: Literal["tube"]


class MoveTo(_Step):
    op: Literal["move_to"]
    target: str


class Press(_Step):
    op: Literal["press"]
    target: str


class Read(_Step):
    op: Literal["read"]
    from_: str = Field(alias="from")
    into: str


class Place(_Step):
    op: Literal["place"]
    target: str


class LearnedSkill(_Step):
    op: Literal["learned_skill"]
    instruction: str
    target: str
    timeout_s: float = Field(gt=0, le=60)
    success: CheckName


class Branch(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    op: Literal["branch"]
    if_: str = Field(alias="if")
    then: list[Step]
    else_: list[Step] | None = Field(default=None, alias="else")


Step = Annotated[Pick | MoveTo | Press | Read | Place | LearnedSkill | Branch, Field(discriminator="op")]
Branch.model_rebuild()


class Program(BaseModel):
    model_config = ConfigDict(extra="forbid")
    for_each: str | None = None  # for example "tube in input_rack"; omit to run the steps once
    steps: list[Step] = Field(min_length=1)

    def to_json(self) -> dict:
        return self.model_dump(by_alias=True, exclude_none=True)


class CheckDef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: CheckName
    description: str


DEFAULT_CHECKS = [
    CheckDef(name="tube_seated", description="The reader's sample-present sensor is on."),
    CheckDef(name="gripper_holding", description="The gripper is holding a tube."),
    CheckDef(name="rack_slot_free", description="The target rack has a free slot."),
    CheckDef(name="reading_available", description="The reader has a value to report."),
]


class SkillInput(BaseModel):
    """What an author (a person or Claude) provides. Everything else is bookkeeping."""

    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z0-9-]+$")
    description: str = Field(min_length=1)
    intent: str = Field(min_length=1)  # the body of SKILL.md, below the front matter
    program: Program
    checks: list[CheckDef] = DEFAULT_CHECKS


def skill_markdown(name: str, description: str, intent: str) -> str:
    return f"---\nname: {name}\ndescription: {description}\n---\n{intent.strip()}\n"


def export_files(skill: SkillInput, evidence: dict | None = None) -> dict[str, str]:
    """The skill as the files of its folder, keyed by path."""
    files = {
        f"{skill.name}/SKILL.md": skill_markdown(skill.name, skill.description, skill.intent),
        f"{skill.name}/program.json": json.dumps(skill.program.to_json(), indent=2) + "\n",
        f"{skill.name}/checks.json": json.dumps([c.model_dump() for c in skill.checks], indent=2) + "\n",
    }
    if evidence is not None:
        files[f"{skill.name}/evidence/evidence.json"] = json.dumps(evidence, indent=2) + "\n"
    return files


def import_files(skill_md: str, program: dict, checks: list | None = None) -> SkillInput:
    match = re.match(r"^---\n(.*?)\n---\n(.*)$", skill_md, re.DOTALL)
    if not match:
        raise ValueError("SKILL.md has no front matter")

    def front(key: str) -> str:
        found = re.search(rf"^{key}:\s*(.+)$", match.group(1), re.MULTILINE)
        return found.group(1).strip() if found else ""

    data = {"name": front("name"), "description": front("description"), "intent": match.group(2).strip(), "program": program}
    if checks is not None:
        data["checks"] = checks
    return SkillInput.model_validate(data)
