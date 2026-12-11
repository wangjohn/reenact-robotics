"""The scene: the things on the table. Plain data that a person or Claude can write,
saved in the database and compiled into a MuJoCo model.

Units are meters and degrees. x is to the robot's right, y is away from the robot,
z is up. The table top is z = 0 and the robot base is at the origin.
"""

from __future__ import annotations

import math
import random
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

COLORS = {
    "red": (0.84, 0.2, 0.2), "green": (0.055, 0.486, 0.353), "blue": (0.169, 0.424, 0.69),
    "yellow": (0.95, 0.77, 0.2), "orange": (1.0, 0.478, 0.102), "purple": (0.5, 0.35, 0.7),
    "black": (0.09, 0.09, 0.1), "white": (0.96, 0.96, 0.96), "gray": (0.63, 0.63, 0.67), "wood": (0.82, 0.66, 0.44),
    "pink": (0.94, 0.7, 0.76),
}
Color = Literal["red", "green", "blue", "yellow", "orange", "purple", "black", "white", "gray", "wood", "pink"]

# Where thing centers may go: inside the arm's comfortable reach.
AREA = {"x": (-0.4, 0.4), "y": (0.28, 0.66)}
MARGIN = 0.02
GRIPPER_OPENING = 0.06
WALL = 0.004  # wall and floor thickness of bins and cups


class Thing(BaseModel):
    """One object on the table.

    Shapes: "box" and "cylinder" (standing upright) are solid. "rod" is a cylinder lying
    along its x axis (a pen). "bin" is an open-top box and "cup" an open-top cylinder;
    things can be dropped into them. "sheet" is a sheet of paper, fixed and flat, that a
    held pen can draw on.
    """

    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z][a-z0-9_]*$")
    shape: Literal["box", "cylinder", "rod", "bin", "cup", "sheet"] = "box"
    size: tuple[float, float, float]  # full extents along its own x, y, z
    pos: tuple[float, float]  # center, on the table
    yaw: float = 0.0  # degrees, anticlockwise seen from above
    color: Color = "gray"
    fixed: bool = False  # fixed things never move: trays, bins, mats
    group: str | None = None  # things that a program loops over together, e.g. "blocks"
    spots: dict[str, tuple[float, float]] = {}  # named places on a fixed thing, as offsets from its center
    on: str | None = None  # the thing it rests on, or inside for a bin or cup; None for the table
    marks: bool = False  # a pen, pencil or marker: its tip leaves ink on a sheet

    @model_validator(mode="before")
    @classmethod
    def _old_spelling(cls, data: object) -> object:
        """Scenes saved before the switch to American spelling say "colour" and "grey"."""
        if isinstance(data, dict) and "colour" in data:
            data = {("color" if key == "colour" else key): value for key, value in data.items()}
        if isinstance(data, dict) and data.get("color") == "grey":
            data = {**data, "color": "gray"}
        return data

    def covers(self, xy: tuple[float, float]) -> bool:
        """Whether a point on the table is over this thing's footprint."""
        a = math.radians(self.yaw)
        dx, dy = xy[0] - self.pos[0], xy[1] - self.pos[1]
        lx, ly = dx * math.cos(a) + dy * math.sin(a), -dx * math.sin(a) + dy * math.cos(a)
        if self.shape in ("cylinder", "cup"):
            return math.hypot(lx, ly) <= self.size[0] / 2
        return abs(lx) <= self.size[0] / 2 and abs(ly) <= self.size[1] / 2

    @property
    def radius(self) -> float:
        """Radius of the circle that contains its footprint."""
        return math.hypot(self.size[0], self.size[1]) / 2


class SceneSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    things: list[Thing] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def _check(self) -> SceneSpec:
        names = [t.name for t in self.things]
        if len(set(names)) != len(names):
            raise ValueError("Thing names must be unique")
        for t in self.things:
            if t.name in ("item", "world", "table", "ink"):
                raise ValueError(f'"{t.name}" cannot be used as a name')
            if min(t.size[:2] if t.shape == "sheet" else t.size) < 0.004 or max(t.size) > 0.6 or t.size[2] < 0.0005:
                raise ValueError(f"{t.name}: each size must be between 0.004 and 0.6 meters (a sheet may be thinner)")
            if not (-0.55 <= t.pos[0] <= 0.55 and 0.2 <= t.pos[1] <= 0.75):
                raise ValueError(f"{t.name}: position {t.pos} is off the table (x -0.55..0.55, y 0.2..0.75)")
            if not t.fixed and min(t.size[:2]) > GRIPPER_OPENING:
                raise ValueError(f"{t.name}: too wide to grasp. A movable thing must be at most {GRIPPER_OPENING} m across one way")
            if t.shape in ("bin", "cup", "sheet") and not t.fixed:
                raise ValueError(f"{t.name}: bins, cups, and sheets must be fixed")
            if t.marks and t.fixed:
                raise ValueError(f"{t.name}: only a movable thing can mark")
            if t.spots and not t.fixed:
                raise ValueError(f"{t.name}: only fixed things can have spots")
            if t.on is not None:
                support = self.thing(t.on)
                if support is None or t.on == t.name:
                    raise ValueError(f'{t.name}: "on" must name another thing in the scene')
                if t.fixed:
                    raise ValueError(f"{t.name}: a fixed thing stands on the table")
                if not support.covers(t.pos):
                    raise ValueError(f"{t.name}: its center must be over the {t.on} it rests on")
        for t in self.things:
            self.base(t)  # a loop of things resting on each other has no bottom
        return self

    def base(self, t: Thing, seen: frozenset[str] = frozenset()) -> float:
        """The height its bottom rests at: the table (0), the top of the thing it is on, or the floor of a bin or cup."""
        if t.on is None:
            return 0.0
        if t.name in seen:
            raise ValueError(f"{t.name}: things cannot rest on each other in a loop")
        support = self.thing(t.on)
        return self.base(support, seen | {t.name}) + (WALL if support.shape in ("bin", "cup") else support.size[2])

    def resting_on(self, name: str) -> list[Thing]:
        """The things on this one, and the things on those."""
        above = [t for t in self.things if t.on == name]
        return above + [u for t in above for u in self.resting_on(t.name)]

    def thing(self, name: str) -> Thing | None:
        return next((t for t in self.things if t.name == name), None)

    def group(self, name: str) -> list[Thing]:
        return [t for t in self.things if t.group == name]

    def shuffled(self, seed: int) -> SceneSpec:
        """The same things in random places that do not overlap. A thing resting on another moves with it."""
        rng = random.Random(seed)
        floor = [t for t in self.things if t.on is None]
        for _ in range(200):
            placed: dict[str, Thing] = {}
            for t in sorted(floor, key=lambda t: -t.radius):  # biggest first; they are hardest to fit
                for _ in range(200):
                    r = t.radius
                    pos = (round(rng.uniform(AREA["x"][0] + r, AREA["x"][1] - r), 4), round(rng.uniform(AREA["y"][0] + r, AREA["y"][1] - r), 4))
                    if all(math.dist(pos, p.pos) >= r + p.radius + MARGIN for p in placed.values()):
                        placed[t.name] = t.model_copy(update={"pos": pos})
                        break
            if len(placed) == len(floor):
                return self.carried({name: (p.pos[0] - self.thing(name).pos[0], p.pos[1] - self.thing(name).pos[1]) for name, p in placed.items()})
        raise RuntimeError("Could not find a layout with no overlaps")

    def carried(self, shifts: dict[str, tuple[float, float]], on: dict[str, str | None] | None = None) -> SceneSpec:
        """Each named thing shifted on the table, with whatever rests on it. `on` says what some things now rest on."""
        moves = {**shifts, **{u.name: shift for name, shift in shifts.items() for u in self.resting_on(name)}}
        on = on or {}
        return SceneSpec(things=[
            t.model_copy(update={"pos": (round(t.pos[0] + moves[t.name][0], 4), round(t.pos[1] + moves[t.name][1], 4)), **({"on": on[t.name]} if t.name in on else {})})
            if t.name in moves else t for t in self.things])
