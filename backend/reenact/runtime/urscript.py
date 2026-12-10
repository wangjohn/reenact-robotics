"""Writes a run's arm commands out as URScript, the language a Universal Robots controller runs.

This is a replay, not the skill: it holds the joint angles the simulated UR5e was told to follow on one table,
so it is only right where the real things sit where the scene's things sat. Finding them on a new table is
perception, which is not built. See docs/real-robot.md.
"""

from __future__ import annotations

import re

import numpy as np

START_SPEED = 0.5  # radians a second: how fast the arm goes to where the run starts
STILL = 1e-6  # radians: joints that change less than this in a frame are waiting

HEADER = """\
# {title}
# Written by Reenact (reenactrobotics.com) from a run in simulation that met every goal.
#
# It replays the joint angles of that run. Things must sit where they sat in the skill's scene.json,
# with the robot's base at the scene's origin. It does not look at the table.
# Not run on a real arm or in URSim. Try it in URSim first, then at reduced speed with the table clear.
#
# To run: send this file to the controller's port 30002, for example
#   nc <robot address> 30002 < {name}.script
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


def urscript(title: str, commands: list[tuple[np.ndarray, float]], fps: int) -> str:
    """A URScript program that follows the commands of a run (see world.Recording.commands): each frame's joint
    angles and finger position. Frames where the arm holds still become one sleep, and a change of the fingers
    becomes a gripper call."""
    name = re.sub(r"\W+", "_", f"reenact_{title}")
    joints = lambda q: "[" + ", ".join(f"{a:.5f}" for a in q) + "]"
    lines = ["  open_gripper()", f"  movej({joints(commands[0][0])}, a=1.0, v={START_SPEED})"]
    q, grip = commands[0]
    still = 0

    def rest() -> None:
        nonlocal still
        if still:
            lines.append(f"  sleep({still / fps:.3f})")
        still = 0

    for next_q, next_grip in commands[1:]:
        if next_grip != grip:
            rest()
            lines.append(f"  {'close' if next_grip < grip else 'open'}_gripper()  # fingers {next_grip * 2000:.0f} mm apart")
        if np.abs(next_q - q).max() < STILL:
            still += 1
        else:
            rest()
            lines.append(f"  servoj({joints(next_q)}, 0, 0, {1 / fps:.4f}, 0.1, 300)")
        q, grip = next_q, next_grip
    rest()
    return HEADER.format(title=title, name=name) + "\n".join(lines) + "\n  stopj(2.0)\nend\n"
