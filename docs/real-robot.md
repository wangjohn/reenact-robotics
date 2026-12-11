# From sim to a real UR5e

Reenact has only run in simulation. This page says what a skill is when it leaves Reenact, what is already
shaped for a real arm, and what is not built. The short version: the skill format would not change, the
driver is a thin adapter, and perception is the real work.

## What you download

Review's Download button offers two files.

**The skill folder (.zip)** is the skill itself, in the [Agent Skills](https://agentskills.io) format. This
one was taught from a phone clip (`examples/pink-then-blue`):

```
pink-then-blue/
  SKILL.md       the intent, what was asked and answered, what to do when a step fails
  program.json   the steps
  checks.json    where each thing must rest for the task to count as done
  scene.json     the table it was taught on
  evidence/      the video, prompt, keyframes and test verdict
  references/    how to read the two JSON files
```

```json
{"steps": [
  {"op": "each", "in": "blocks", "steps": [
    {"op": "branch", "if": "item.color == pink", "then": [
      {"op": "pick", "object": "item"},
      {"op": "place", "on": "basket", "retries": 1}]}]},
  {"op": "each", "in": "blocks", "steps": [
    {"op": "branch", "if": "item.color == blue", "then": [
      {"op": "pick", "object": "item"},
      {"op": "place", "on": "basket", "retries": 1}]}]}]}
```

```json
[{"object": "pink_1", "on": "basket"},
 {"object": "blue_1", "on": "basket", "after": ["pink_1", "pink_2"]},
 {"object": "red", "on": "basket", "not": true}]
```

Nothing in it is a coordinate or a joint angle. "item", "basket" and "blocks" are roles, and the runtime
finds what plays each role when a run starts. That is why the same skill runs on a shuffled table, and why
it is the part that carries over to a real arm.

**URScript for a UR5e (.script)** is one plan for one table. Reenact takes the table as it is on Review
(as taught, shuffled, or with a thing dragged somewhere new), runs the skill on it once more, and if every
goal is met writes what the arm was told to do as a program a Universal Robots controller understands. The
file's header lists the position of each thing the path was planned for:

```
def reenact_pink_then_blue_v1():
  open_gripper()
  movej([-1.57080, -1.57080, 1.57080, -1.57080, -1.57080, 0.00000], a=1.0, v=0.5)
  servoj([-1.57080, -1.57003, 1.61086, -1.61162, -1.57080, -0.00001], 0, 0, 0.0333, 0.1, 300)
  ...
  close_gripper()  # fingers 25 mm apart
  ...
  stopj(2.0)
end
```

It is there to show the last step concretely, and it has hard limits:

- It is right only for the positions in its header. If a block sits two centimeters from there, the arm
  closes on air. It does not look at the table, check a goal, retry or recover.
- The fix for a moved block is to plan again, not to edit the file: shuffle the table on Review and download
  again, and the path is different. `GET /api/skills/{id}/urscript?scene_id=` takes any scene, so the one
  missing piece is something that writes a scene from a camera (see below).
- The gripper calls set a tool digital output. A real gripper needs its own two calls there. The gripper is
  told to shut only on a grasp (or to push with shut fingers), not when the sim narrows its fingers on the
  way down to clear the neighbors.
- A move that stops on touch in simulation is written as the path it took. It does not feel for contact.
- Where the simulated arm swings its wrist round faster than a UR5e's joints can turn, that step is given
  the time a real arm needs and marked `# slowed for a real arm`.
- It has not been run, on a real arm or in URSim (UR's free offline simulator). A test checks that every line
  is one of five known calls and that the path stays inside a UR5e's joint ranges and under its joint speed
  limit. The joint angles are those of the MuJoCo Menagerie UR5e model, which follows UR's joint order and
  zero pose; that match has not been checked on a controller.

## What runs a skill today

The executor (`backend/reenact/runtime/executor.py`) walks `program.json`. It touches the robot through two
objects and nothing else:

| It asks | Of | Today |
| --- | --- | --- |
| Where is the thing playing this role? Its position, turn, top, whether it stands, what is between the fingers, is this on that | `World` (`sim/world.py`) | Read from MuJoCo's state, which is exact |
| Move the tool here, close or open the fingers, move until touch, wait; and pick, place, push, draw, built from those | `Driver` (`sim/driver.py`) | Plans joint paths with inverse kinematics, checks them for collisions, steps MuJoCo |

The driver publishes its limits (workspace, speed, tilt) and refuses any move outside them. It is the only
code that moves the arm.

## What a UR5e driver would implement

The same `Driver` methods, over [ur_rtde](https://sdurobotics.gitlab.io/ur_rtde/), which talks to the
controller's real-time interface:

| Driver | On a UR5e |
| --- | --- |
| `move_to`, `follow` (a planned joint path) | `servoJ` along the path, or `moveJ` / `moveL` between waypoints |
| `move_until` | `moveUntilContact` |
| `grip`, `open_to` | the gripper's own interface (a Robotiq 2F over its socket, say) |
| `wait` | sleep |
| the published limits | the same checks, plus the controller's own safety planes and speed limits |
| `position`, `joints` | `getActualTCPPose`, `getActualQ` |

Path planning keeps working as it does now: it runs on a MuJoCo model of the arm and the table, used as a
planning scene rather than as the world. This driver is not written. Without an arm to run it on, it would
be untested code.

## What perception must supply

Everything in the first row of the table above. In simulation the world model is free and exact. On a real
table it has to be measured, before the run and after each move:

- **Each role's pose**: which real thing is "basket" and which are "blocks", and each one's position, turn
  and size on the table, to a few millimeters for a grasp.
- **Camera to robot calibration**: one transform from camera pixels to the robot's base frame (a hand-eye
  calibration), so those poses are in the frame the arm moves in.
- **State during the run**: is the block in the fingers, did it land in the basket. `checks.json` is
  already written as questions of this kind.

What perception has to produce is small and already has a format: a scene, which is a list of things with a
name, size, position and turn. Fiducial tags on the things and a camera over the table would fill it, and so
would a vision model. Given that list, everything after it exists: the skill binds its roles to the things,
the driver plans a path for where they are, and the export writes it out.

The teaching side has a first piece of this: Reenact measures where things sit in the teacher's video from a
sheet of paper of known size (`backend/reenact/agent/ground.py`). The run side has none. This is the gap
between the prototype and a robot, and it is where the next stage of work goes: a camera over the table,
poses for each role from a vision model, and the skill's checks answered from pictures instead of from
simulator state.
