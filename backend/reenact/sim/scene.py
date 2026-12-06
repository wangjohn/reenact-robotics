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
}
Color = Literal["red", "green", "blue", "yellow", "orange", "purple", "black", "white", "gray", "wood"]

# Where thing centers may go: inside the arm's comfortable reach.
AREA = {"x": (-0.4, 0.4), "y": (0.28, 0.66)}
MARGIN = 0.02
GRIPPER_OPENING = 0.06


class Thing(BaseModel):
    """One object on the table.

    Shapes: "box" and "cylinder" (standing upright) are solid. "rod" is a cylinder lying
    along its x axis (a pen). "bin" is an open-top box and "cup" an open-top cylinder;
    things can be dropped into them.
    """

    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[a-z][a-z0-9_]*$")
    shape: Literal["box", "cylinder", "rod", "bin", "cup"] = "box"
    size: tuple[float, float, float]  # full extents along its own x, y, z
    pos: tuple[float, float]  # center, on the table
    yaw: float = 0.0  # degrees, anticlockwise seen from above
    color: Color = "gray"
    fixed: bool = False  # fixed things never move: trays, bins, mats
    group: str | None = None  # things that a program loops over together, e.g. "blocks"
    spots: dict[str, tuple[float, float]] = {}  # named places on a fixed thing, as offsets from its center

    @model_validator(mode="before")
    @classmethod
    def _old_spelling(cls, data: object) -> object:
        """Scenes saved before the switch to American spelling say "colour" and "grey"."""
        if isinstance(data, dict) and "colour" in data:
            data = {("color" if key == "colour" else key): value for key, value in data.items()}
        if isinstance(data, dict) and data.get("color") == "grey":
            data = {**data, "color": "gray"}
        return data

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
            if t.name in ("item", "world"):
                raise ValueError(f'"{t.name}" cannot be used as a name')
            if min(t.size) < 0.004 or max(t.size) > 0.6:
                raise ValueError(f"{t.name}: each size must be between 0.004 and 0.6 meters")
            if not (-0.55 <= t.pos[0] <= 0.55 and 0.2 <= t.pos[1] <= 0.75):
                raise ValueError(f"{t.name}: position {t.pos} is off the table (x -0.55..0.55, y 0.2..0.75)")
            if not t.fixed and min(t.size[:2]) > GRIPPER_OPENING:
                raise ValueError(f"{t.name}: too wide to grasp. A movable thing must be at most {GRIPPER_OPENING} m across one way")
            if t.shape in ("bin", "cup") and not t.fixed:
                raise ValueError(f"{t.name}: bins and cups must be fixed")
            if t.spots and not t.fixed:
                raise ValueError(f"{t.name}: only fixed things can have spots")
        return self

    def thing(self, name: str) -> Thing | None:
        return next((t for t in self.things if t.name == name), None)

    def group(self, name: str) -> list[Thing]:
        return [t for t in self.things if t.group == name]

    def shuffled(self, seed: int) -> SceneSpec:
        """The same things in random places that do not overlap."""
        rng = random.Random(seed)
        for _ in range(200):
            placed: dict[str, Thing] = {}
            for t in sorted(self.things, key=lambda t: -t.radius):  # biggest first; they are hardest to fit
                for _ in range(200):
                    r = t.radius
                    pos = (round(rng.uniform(AREA["x"][0] + r, AREA["x"][1] - r), 4), round(rng.uniform(AREA["y"][0] + r, AREA["y"][1] - r), 4))
                    if all(math.dist(pos, p.pos) >= r + p.radius + MARGIN for p in placed.values()):
                        placed[t.name] = t.model_copy(update={"pos": pos})
                        break
            if len(placed) == len(self.things):
                return SceneSpec(things=[placed[t.name] for t in self.things])
        raise RuntimeError("Could not find a layout with no overlaps")
