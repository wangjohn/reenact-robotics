"""The bench layout: where the racks and the reader sit. Plain data, saved in the database.

Units are metres. x is to the robot's right, y is away from the robot, z is up.
The bench surface is z = 0 and the robot base is at the origin.
"""

from __future__ import annotations

import random
from typing import Literal

from pydantic import BaseModel

RackId = Literal["input_rack", "keep_rack", "discard_rack"]
RACK_IDS: tuple[RackId, ...] = ("input_rack", "keep_rack", "discard_rack")

SLOTS = 6
SLOT_PITCH = 0.035
RACK_SIZE = (SLOTS * SLOT_PITCH + 0.02, 0.05, 0.04)  # full extents
READER_SIZE = (0.16, 0.12, 0.06)

# Where object centres may go when shuffling. Kept inside the arm's comfortable reach.
AREA = {"x": (-0.36, 0.36), "y": (0.3, 0.62)}
MARGIN = 0.03


class BenchSpec(BaseModel):
    racks: dict[RackId, tuple[float, float]]
    reader: tuple[float, float]

    @staticmethod
    def default() -> "BenchSpec":
        return BenchSpec(
            racks={"input_rack": (-0.22, 0.36), "keep_rack": (0.22, 0.36), "discard_rack": (0.22, 0.58)},
            reader=(-0.18, 0.56),
        )

    @staticmethod
    def shuffled(seed: int) -> "BenchSpec":
        """A random layout with no overlapping objects."""
        rng = random.Random(seed)
        sizes = [RACK_SIZE[:2]] * 3 + [READER_SIZE[:2]]
        for _ in range(5000):
            placed: list[tuple[float, float, float, float]] = []
            for w, d in sizes:
                x = rng.uniform(AREA["x"][0] + w / 2, AREA["x"][1] - w / 2)
                y = rng.uniform(AREA["y"][0] + d / 2, AREA["y"][1] - d / 2)
                if any(
                    abs(x - px) < (w + pw) / 2 + MARGIN and abs(y - py) < (d + pd) / 2 + MARGIN
                    for px, py, pw, pd in placed
                ):
                    break
                placed.append((x, y, w, d))
            if len(placed) == 4:
                points = [(round(p[0], 4), round(p[1], 4)) for p in placed]
                return BenchSpec(racks=dict(zip(RACK_IDS, points[:3])), reader=points[3])
        raise RuntimeError("Could not find a non-overlapping bench layout")
