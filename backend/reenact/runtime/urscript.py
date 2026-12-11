"""Writes a run's arm commands out as URScript, the language a Universal Robots controller runs.

The skill names things by role, and the path is planned afresh for wherever a scene says they are. So this file is
one plan for one table: right where the real things sit where that scene has them. Give the export another scene
(a shuffled one, or positions measured by a camera) and it plans another path. Measuring them is perception, which
is not built. See docs/real-robot.md.
"""

from __future__ import annotations

import re

import numpy as np

START_SPEED = 0.5  # radians a second: how fast the arm goes to where the run starts
STILL = 1e-6  # radians: joints that change less than this in a frame are waiting
MAX_JOINT_SPEED = 2.5  # radians a second: under a UR5e's joint limit of 180 degrees a second (3.14)

HEADER = """\
# {title}
# Written by Reenact (reenactrobotics.com) from a run in simulation that met every goal.
#
# The path was planned for the positions below (meters from the robot's base: x to its right, y away from it).
# It does not look at the table: if a thing has moved, export again with its new position.
{things}
# Not run on a real arm or in URSim. Try it in URSim first, then at reduced speed with the table clear.
#
# To run: send this file to the controller's port 30002, for example
#   nc <robot address> 30002 < this-file.script
def {name}():
  # The gripper: a tool digital output here. Replace these two with your gripper's own calls.
  def close_gripper():
    set_tool_digital_out(0, True)
    sleep(0.2)
  end
  def open_gripper():
    set_tool_digital_out(0, False)
    sleep(0.2)
  end

"""


def urscript(title: str, commands: list[tuple[np.ndarray, float, bool]], fps: int, things=()) -> str:
    """A URScript program that follows the commands of a run (see world.Recording.commands). Frames where the arm
    holds still become one sleep. The gripper is called when the fingers shut on a thing (or shut empty, to push)
    and when they let go; the sim's fingers also narrow before a pick to clear the neighbors, which is not a grasp
    and is left out. Where the simulated arm turned a joint faster than a real one can (its wrist swinging round
    in a frame or two), that step is given the time a UR5e needs."""
    name = re.sub(r"\W+", "_", f"reenact_{title}")
    joints = lambda q: "[" + ", ".join(f"{a:.5f}" for a in q) + "]"
    lines = ["  open_gripper()", f"  movej({joints(commands[0][0])}, a=1.0, v={START_SPEED})"]
    q, _, shut = commands[0]
    still = 0

    def rest() -> None:
        nonlocal still
        if still:
            lines.append(f"  sleep({still / fps:.3f})")
        still = 0

    for next_q, grip, next_shut in commands[1:]:
        if next_shut != shut:
            rest()
            lines.append(f"  close_gripper()  # fingers {grip * 2000:.0f} mm apart" if next_shut else "  open_gripper()")
        if np.abs(next_q - q).max() < STILL:
            still += 1
        else:
            rest()
            seconds = max(1 / fps, np.abs(next_q - q).max() / MAX_JOINT_SPEED)
            lines.append(f"  servoj({joints(next_q)}, 0, 0, {seconds:.4f}, 0.1, 300)" + ("  # slowed for a real arm" if seconds > 1 / fps else ""))
        q, shut = next_q, next_shut
    rest()
    where = "\n".join(f"#   {t.name}: x {t.pos[0]:.3f}, y {t.pos[1]:.3f}, turned {t.yaw:g} degrees" for t in things)
    return HEADER.format(title=title, name=name, things=where) + "\n".join(lines) + "\n  stopj(2.0)\nend\n"
