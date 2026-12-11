"""The skill: a readable folder holding the intent (SKILL.md), a
program (program.json), the goals that say when it worked (checks.json) and evidence."""

from __future__ import annotations

import io
import itertools
import json
import math
import re
import zipfile
from pathlib import Path
from typing import Annotated, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field, model_validator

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
    """Set down what is held. `on` names a thing or one of its spots ("tray.spot_2"), or "table" with an offset
    that is a point on the table."""

    op: Literal["place"]
    on: str
    offset: tuple[float, float] | None = None  # meters, in the target's own frame
    step: tuple[float, float] | None = None  # inside a loop: the offset moves on by this much for every thing, making a row
    yaw: float | None = None  # degrees; turn the thing to face this way before setting it down
    stand: bool | None = None  # stand it on end, its longest side up
    learned: bool | None = None  # done by a learned policy: less exact, so it needs a check and retries


class Push(_Step):
    """Push a thing with the closed gripper, toward a direction: enough to tip over something standing on end."""

    op: Literal["push"]
    object: str
    direction: float = 0.0  # degrees: 0 is the robot's right, 90 away from the robot


Line = list[tuple[float, float]]
LETTERS: dict[str, dict] = json.loads((Path(__file__).parent / "letters.json").read_text())  # see letters.md
CAP = 21  # a capital's height in the letters' own units
LINE_PITCH = 1.6  # from one line of writing to the next, in letter heights
CURVE_STEP = 0.003  # a curve is traced through points this far apart, in meters, or 10 degrees if that is finer


class Arc(BaseModel):
    """A circle, or part of one: center x, y and radius, from one direction to another in degrees (0 is the sheet's
    x, anticlockwise). The default is the whole circle."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    arc: tuple[float, float, float]
    from_: float = Field(default=0.0, alias="from")
    to: float = 360.0

    def lines(self) -> list[Line]:
        x, y, r = self.arc
        sweep = math.radians(self.to - self.from_)
        n = max(2, math.ceil(abs(sweep) / min(math.radians(10), CURVE_STEP / max(r, 1e-6))))
        start = math.radians(self.from_)
        return [[(round(x + r * math.cos(start + sweep * i / n), 5), round(y + r * math.sin(start + sweep * i / n), 5)) for i in range(n + 1)]]


class Text(BaseModel):
    """Writing in plain printed letters: `height` is a capital's height in meters, `at` the middle of the writing, and
    `angle` the direction it runs in (0 along the sheet's x). A new line in the text starts a new line of writing."""

    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=200)
    at: tuple[float, float] = (0.0, 0.0)
    height: float = Field(default=0.02, ge=0.004, le=0.3)
    angle: float = 0.0

    @model_validator(mode="after")
    def _known_letters(self) -> Text:
        unknown = sorted({c for c in self.text if c != "\n" and c not in LETTERS})
        if unknown:
            raise ValueError(f"text: there is no letter shape for {', '.join(repr(c) for c in unknown)}. Draw it as strokes, or leave it out")
        return self

    def lines(self) -> list[Line]:
        scale, a = self.height / CAP, math.radians(self.angle)
        rows = self.text.split("\n")
        out: list[Line] = []
        for row, words in enumerate(rows):
            x = -sum(LETTERS[c]["w"] for c in words) / 2
            y = ((len(rows) - 1) / 2 - row) * LINE_PITCH * CAP - CAP / 2
            for c in words:
                for stroke in LETTERS[c]["s"]:
                    points = [((x + px) * scale, (y + py) * scale) for px, py in stroke]
                    out.append([(round(self.at[0] + u * math.cos(a) - v * math.sin(a), 5), round(self.at[1] + u * math.sin(a) + v * math.cos(a), 5))
                                for u, v in points])
                x += LETTERS[c]["w"]
        return out


Stroke = Line | Arc | Text


def lines(strokes: list[Stroke]) -> list[Line]:
    """Every stroke as lines through points: arcs and writing become the lines that trace them."""
    return [line for stroke in strokes for line in (stroke.lines() if isinstance(stroke, (Arc, Text)) else [stroke])]


def line_length(strokes: list[Stroke]) -> float:
    return sum(math.dist(a, b) for line in lines(strokes) for a, b in itertools.pairwise(line))


class Draw(_Step):
    """Draw on a sheet with the held pen. Each stroke is a line through points, in meters from the sheet's center, or an
    arc, or writing."""

    op: Literal["draw"]
    on: str
    strokes: list[Stroke] = Field(min_length=1)


class Move(_Step):
    """Move the tool point (between the fingertips) to a point named by role, or by a distance from where it is.
    The low-level move: for what pick, place, push and draw do not cover."""

    op: Literal["move"]
    to: str | None = None  # a thing, a spot ("tray.spot_2"), "table" or "item"; omit with "by"
    offset: tuple[float, float] | None = None  # meters, in the target's own frame (on the table: the point)
    height: float = 0.05  # meters above the target's top (the table's surface for "table")
    by: tuple[float, float, float] | None = None  # meters from where the tool is now, on the robot's x, y and up
    yaw: float | None = None  # degrees: the line the fingers close along, in the target's frame (robot's for "by")
    tilt: float | None = Field(default=None, ge=-90, le=90)  # degrees the tool leans from pointing straight down
    speed: float | None = Field(default=None, gt=0, le=0.5)  # meters a second
    straight: bool | None = None  # a straight line from here (as when sliding or pushing), not up, over and down
    until_touch: bool | None = None  # with "by": stop as soon as the gripper or what it holds touches something

    @model_validator(mode="after")
    def _where(self) -> Move:
        if (self.to is None) == (self.by is None):
            raise ValueError('A move gives either "to" (a place by role) or "by" (a distance from here)')
        if self.until_touch and (self.by is None or self.yaw is not None or self.tilt is not None):
            raise ValueError('"until_touch" goes with "by", and turns or tilts nothing: turn or tilt in a move before it')
        return self


class Grip(_Step):
    """Close the fingers (holding whatever is between them, or making a closed pusher) or open them (letting go)."""

    op: Literal["grip"]
    close: bool
    width: float | None = Field(default=None, gt=0, le=0.06)  # opening: meters between the fingertips; omit for all the way


class Wait(_Step):
    op: Literal["wait"]
    seconds: float = Field(gt=0, le=10)


class Call(BaseModel):
    """Run one of the program's routines, with its parameters set to things (or "item"). Retries belong on the
    routine's own steps."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    op: Literal["call"]
    routine: str
    with_: dict[str, str] = Field(default_factory=dict, alias="with")


class Branch(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    op: Literal["branch"]
    if_: str = Field(alias="if")  # for example "item.color == red"
    then: list[Step]
    else_: list[Step] | None = Field(default=None, alias="else")


class Each(BaseModel):
    """Run the steps once for every thing in a group, with "item" standing for the current one."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    op: Literal["each"]
    in_: str = Field(alias="in")  # a group
    ordered_by: str | None = None  # a property to take the things in order of, such as "color" or "length"
    order: list[str] | Literal["ascending", "descending"] = "ascending"  # the values in order (others go last), or by size
    steps: list[Step] = Field(min_length=1)


Step = Annotated[Pick | Place | Push | Draw | Move | Grip | Wait | Call | Branch | Each, Field(discriminator="op")]
Branch.model_rebuild()
Each.model_rebuild()


class Routine(BaseModel):
    """Steps with a name, run by a "call" step. Each parameter is a name that the steps use where they name a
    thing, and that the call sets."""

    model_config = ConfigDict(extra="forbid")
    params: list[str] = Field(default_factory=list)
    steps: list[Step] = Field(min_length=1)


class Program(BaseModel):
    model_config = ConfigDict(extra="forbid")
    for_each: str | None = None  # "item in <group>"; omit to run the steps once
    routines: dict[str, Routine] | None = None
    steps: list[Step] = Field(min_length=1)

    def to_json(self) -> dict:
        return self.model_dump(by_alias=True, exclude_none=True)


class Goal(BaseModel):
    """One thing that must be true when the task is done. Usually a thing rests on or in a place, written the
    same way as a place step, and maybe standing on end; or, with "not", that it does not. A goal may instead
    say a thing has been knocked over ("fallen"), or that ink on a sheet traces strokes ("ink")."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    object: str
    on: str | None = None
    offset: tuple[float, float] | None = None
    stand: bool | None = None
    not_: bool | None = Field(default=None, alias="not")
    fallen: bool | None = None
    ink: list[Stroke] | None = None
    by: str | None = None  # with ink: the pen or pencil that must have drawn it
    after: list[str] | None = None  # goals (by object) that must be met before this one, when the order matters

    @model_validator(mode="after")
    def _one_kind(self) -> Goal:
        if [self.on is not None, bool(self.fallen), self.ink is not None].count(True) != 1:
            raise ValueError('A goal says exactly one of: "on" (where it rests), "fallen": true, or "ink" (strokes on a sheet)')
        if self.by is not None and self.ink is None:
            raise ValueError('"by" goes with "ink": it names the pen or pencil that must have drawn the strokes')
        return self

    def dump(self) -> dict:
        return self.model_dump(by_alias=True, exclude_none=True)


class SkillInput(BaseModel):
    """What an author (a person or Claude) provides. Everything else is bookkeeping."""

    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=64)  # the Agent Skills rule for a skill's name
    description: str = Field(min_length=1, max_length=1024)
    intent: str = Field(min_length=1)  # the body of SKILL.md, below the front matter
    program: Program
    goals: list[Goal] = Field(min_length=1)


def skill_markdown(name: str, description: str, intent: str, more: str = "") -> str:
    """SKILL.md in the Agent Skills format (agentskills.io). The description is quoted so a colon in it stays valid YAML."""
    return f"---\nname: {name}\ndescription: {json.dumps(description, ensure_ascii=False)}\n{more}---\n{intent.strip()}\n"


FORMAT_GUIDE = (Path(__file__).parent / "skill_format.md").read_text()
FILES_HEADING = "## Files in this folder"


def export_files(skill: SkillInput, evidence: dict | None = None, scene: dict | None = None, version: int | None = None,
                 approval: tuple[str | None, str | None] | None = None) -> dict[str, str]:
    """The skill as an Agent Skills folder, keyed by path. It holds everything needed to run it again.
    `approval` is who approved this version (a user id) and when, for a version a person has approved."""
    files = {
        "program.json": json.dumps(skill.program.to_json(), indent=2) + "\n",
        "checks.json": json.dumps([g.dump() for g in skill.goals], indent=2) + "\n",
        "references/FORMAT.md": FORMAT_GUIDE,
    }
    guide = [
        "- `program.json`: the steps the robot runs, as code.",
        "- `checks.json`: where each thing must rest when the task is done. Checked after every place and at the end of a run.",
    ]
    if scene is not None:
        files["scene.json"] = json.dumps(scene, indent=2) + "\n"
        guide.append("- `scene.json`: the table it was taught and tested on. Things are named by role, so the program also runs on a rearranged table.")
    if evidence is not None:
        files["evidence/evidence.json"] = json.dumps(evidence, indent=2) + "\n"
        guide.append("- `evidence/evidence.json`: how it was taught: the video, the prompt, the keyframes looked at, and the test verdict.")
    guide.append("- `references/FORMAT.md`: how to read and edit `program.json` and `checks.json`.")
    more = 'compatibility: Runs on Reenact (reenactrobotics.com) with one arm and a top-down two-finger gripper.\n'
    metadata = {"reenact-version": version}
    if approval is not None:
        metadata |= {"reenact-approved": "true", "reenact-approved-by": approval[0], "reenact-approved-at": approval[1]}
    if lines := [f'  {key}: "{value}"\n' for key, value in metadata.items() if value is not None]:
        more += "metadata:\n" + "".join(lines)
    body = f"{skill.intent.strip()}\n\n{FILES_HEADING}\n" + "\n".join(guide)
    files["SKILL.md"] = skill_markdown(skill.name, skill.description, body, more)
    return {f"{skill.name}/{path}": files[path] for path in sorted(files, key=lambda p: (p != "SKILL.md", p))}


def export_zip(files: dict[str, str]) -> bytes:
    """A zip of the folder, the way Agent Skills are uploaded."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, text in files.items():
            archive.writestr(path, text)
    return buffer.getvalue()


def import_files(skill_md: str, program: dict, goals: list) -> SkillInput:
    match = re.match(r"^---\n(.*?)\n---\n(.*)$", skill_md, re.DOTALL)
    if not match:
        raise ValueError("SKILL.md has no front matter")

    def front(key: str) -> str:
        found = re.search(rf"^{key}:\s*(.+)$", match.group(1), re.MULTILINE)
        value = found.group(1).strip() if found else ""
        return json.loads(value) if value.startswith('"') else value

    return SkillInput.model_validate({"name": front("name"), "description": front("description"),
                                      "intent": match.group(2).split(f"\n{FILES_HEADING}\n")[0].strip(), "program": program, "goals": goals})
