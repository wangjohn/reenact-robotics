"""The skill: a readable folder holding the intent (SKILL.md), a deterministic
program (program.json), the goals that say when it worked (checks.json) and evidence."""

from __future__ import annotations

import json
import re
from typing import Annotated, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

Recovery = Literal["retry", "return_and_skip", "stop"]
RECOVERIES: tuple[str, ...] = get_args(Recovery)
RECOVERY_LABELS = {
    "retry": "Pick it up again and retry",
    "return_and_skip": "Put it back where it was and skip it",
    "stop": "Stop and call a person",
}


class _Step(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    retries: int | None = Field(default=None, ge=0, le=5)  # extra attempts after the first fails
    on_fail: Literal["escalate", "stop"] | None = None


class Pick(_Step):
    op: Literal["pick"]
    object: str  # a thing's name, or "item" inside a for_each


class Place(_Step):
    """Set down what is held. `on` names a thing or one of its spots ("tray.spot_2")."""

    op: Literal["place"]
    on: str
    offset: tuple[float, float] | None = None  # metres, in the target's own frame
    yaw: float | None = None  # degrees; turn the thing to face this way before setting it down
    learned: bool | None = None  # done by a learned policy: less exact, so it needs a check and retries


class Branch(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    op: Literal["branch"]
    if_: str = Field(alias="if")  # for example "item.colour == red"
    then: list[Step]
    else_: list[Step] | None = Field(default=None, alias="else")


Step = Annotated[Pick | Place | Branch, Field(discriminator="op")]
Branch.model_rebuild()


class Program(BaseModel):
    model_config = ConfigDict(extra="forbid")
    for_each: str | None = None  # "item in <group>"; omit to run the steps once
    steps: list[Step] = Field(min_length=1)

    def to_json(self) -> dict:
        return self.model_dump(by_alias=True, exclude_none=True)


class Goal(BaseModel):
    """One thing that must be true when the task is done: a thing rests on or in a place.
    Written the same way as a place step."""

    model_config = ConfigDict(extra="forbid")
    object: str
    on: str
    offset: tuple[float, float] | None = None


class SkillInput(BaseModel):
    """What an author (a person or Claude) provides. Everything else is bookkeeping."""

    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z0-9-]+$")
    description: str = Field(min_length=1)
    intent: str = Field(min_length=1)  # the body of SKILL.md, below the front matter
    program: Program
    goals: list[Goal] = Field(min_length=1)


def skill_markdown(name: str, description: str, intent: str) -> str:
    return f"---\nname: {name}\ndescription: {description}\n---\n{intent.strip()}\n"


def export_files(skill: SkillInput, evidence: dict | None = None) -> dict[str, str]:
    """The skill as the files of its folder, keyed by path."""
    files = {
        f"{skill.name}/SKILL.md": skill_markdown(skill.name, skill.description, skill.intent),
        f"{skill.name}/program.json": json.dumps(skill.program.to_json(), indent=2) + "\n",
        f"{skill.name}/checks.json": json.dumps([g.model_dump() for g in skill.goals], indent=2) + "\n",
    }
    if evidence is not None:
        files[f"{skill.name}/evidence/evidence.json"] = json.dumps(evidence, indent=2) + "\n"
    return files


def import_files(skill_md: str, program: dict, goals: list) -> SkillInput:
    match = re.match(r"^---\n(.*?)\n---\n(.*)$", skill_md, re.DOTALL)
    if not match:
        raise ValueError("SKILL.md has no front matter")

    def front(key: str) -> str:
        found = re.search(rf"^{key}:\s*(.+)$", match.group(1), re.MULTILINE)
        return found.group(1).strip() if found else ""

    return SkillInput.model_validate({"name": front("name"), "description": front("description"),
                                      "intent": match.group(2).strip(), "program": program, "goals": goals})
