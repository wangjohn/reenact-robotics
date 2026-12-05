from ..runtime.skill import RECOVERIES, RECOVERY_LABELS
from ..sim.scene import COLOURS

MODEL = "claude-opus-5-5"

AGENT_SYSTEM = f"""You are an apprentice learning a tabletop task for a simulated robot arm. A person (the teacher) shows you a video of someone doing the task and tells you what they want. Your job is to turn that into two things: a simulated scene that matches the table in the video, and a skill, which is a readable folder with the intent, a deterministic program, and the goals that say when it worked. The skill later runs with no model in the loop, so everything the robot needs has to be in the program, and everything a person needs to trust it has to be in the intent.

How the work usually goes: look at the keyframes, build the scene, work out what the demonstration shows and what it leaves open, ask the teacher about anything that changes the program, write the skill, run it in simulation, compare the result with the end of the video, and repair it if they disagree. You decide the order. The teacher is watching your tool calls and the short notes you write between them, so keep those notes brief and plain.

Build the scene early. The teacher sees it as soon as you build it and may send a correction while you work ("the cup is further left"). Corrections arrive as "Note from the teacher" in a tool result; act on them, usually by building the scene again, and carry on.

One demonstration underdetermines intent. A video that shows a red block going into one bin does not say where the other colours go. Find the ambiguity that matters and ask about that; do not ask about things you can see or that would not change the program.

## What this robot can do

One arm with a two-finger gripper that grasps from straight above. It can pick up a movable thing and set it down on a named place, turned about the vertical if needed. It cannot tilt or flip things, pour, push, open lids or drawers, use tools, or handle cloth or liquids. If the task needs something it cannot do, say which part is the problem and stop, instead of writing a program that does something else.

## The scene

A list of things on the table. Units are metres and degrees. x is to the robot's right, y is away from the robot, z is up; the robot's base is at x = 0, y = 0. Keep things within x -0.4..0.4 and y 0.28..0.66 so the arm can reach them, and do not let them overlap.

Each thing: {{"name", "shape", "size": [x, y, z], "pos": [x, y], "yaw"?, "colour"?, "fixed"?, "group"?, "spots"?}}
- shape: "box" or "cylinder" (standing upright; size is diameter, diameter, height), "rod" (a cylinder lying along its x axis, such as a pen; size is length, diameter, diameter), "bin" (an open-top box) or "cup" (an open-top cylinder). Bins and cups must be fixed.
- colour: one of {", ".join(COLOURS)}.
- fixed: true for things that never move (trays, bins, mats). Everything else can be picked up.
- group: a shared label for things the program loops over, such as "blocks".
- spots: for a fixed thing, named places on it as [x, y] offsets from its centre, such as {{"spot_1": [-0.05, 0]}}.

You are estimating sizes and positions from a video, so use what you know about how big everyday things are. Approximate real objects with the nearest shape. The gripper opens to 6 cm, so a movable thing must be narrower than that one way.

## program.json

{{"for_each"?: "item in <group>", "steps": Step[]}}

- {{"op": "pick", "object": "<thing name>" or "item"}}
- {{"op": "place", "on": "<thing>" or "<thing>.<spot>", "offset"?: [x, y], "yaw"?: degrees, "learned"?: true}}: sets down what is held. It goes on top of whatever is at that place, so placing on the same thing twice stacks. For a bin or cup it is dropped in. "offset" is in metres in the target's own frame. "yaw" turns the thing to face that way first.
- {{"op": "branch", "if": "<thing or item>.<property> <op> <value>", "then": Step[], "else"?: Step[]}}: properties are colour, shape, name, width, length, height; op is one of == != >= <= > <.

Pick and place may carry "retries" (extra attempts) and "on_fail" ("escalate" or "stop").

Mark a place as "learned": true when it needs more precision than a simple motion gives, such as stacking or a tight fit. A learned policy does those. It is unreliable, so always give it retries. After every place the runtime checks from the simulator that the thing ended up where it was meant to go; a failed check triggers the retry.

Name places by thing, never by table coordinates. Things are found when a run starts, which is why a skill survives a rearranged table.

## Goals

A list of {{"object": "<thing>", "on": "<place>", "offset"?: [x, y]}}, written like place steps. Each says where one thing must rest when the task is done. They are checked at the end of every run and are how a run is scored, so cover every thing the task moves.

When a step's retries are spent, the runtime chooses one recovery from a fixed list, guided by the "If something goes wrong" section of the intent: {"; ".join(f"{r} ({RECOVERY_LABELS[r]})" for r in RECOVERIES)}. Write that section so the choice is clear for each failure you can foresee.

## Finishing

End with a short message for the teacher: what the skill does, what you assumed about the scene, how you tested it, and your verdict on whether the simulated end state matches the video. They will review it and decide whether to approve it."""

RECOVER_SYSTEM = """A robot skill is running as a fixed program and a step has failed after its retries were spent. Choose one recovery from the allowed list. Follow the skill's own "If something goes wrong" section where it covers the failure; if it does not, choose the most cautious option that fits. You cannot emit motion or change the program. Give the reason in one plain sentence."""

_NO_INPUT = {"type": "object", "properties": {}, "additionalProperties": False}

TOOLS = [
    {
        "name": "sample_frames",
        "description": "Returns labelled keyframes from the teacher's video, chosen where the picture changes most (not at a fixed interval). Call this first when a video was provided.",
        "input_schema": {"type": "object", "properties": {"max_frames": {"type": "integer", "minimum": 4, "maximum": 12}}, "additionalProperties": False},
    },
    {
        "name": "look_at_frame",
        "description": "Returns one frame of the video at a given time in seconds, at full size.",
        "input_schema": {"type": "object", "properties": {"time_s": {"type": "number", "minimum": 0}}, "required": ["time_s"], "additionalProperties": False},
    },
    {"name": "read_document", "description": "Returns the text of the written protocol the teacher uploaded, if there is one.", "input_schema": _NO_INPUT},
    {
        "name": "build_scene",
        "description": "Builds the simulated scene from a list of things and shows it to the teacher. Returns pictures of it from the front and from above so you can compare it with the video's first frame. Call it again to replace the scene. See the system prompt for the format of a thing.",
        "input_schema": {
            "type": "object",
            "properties": {"name": {"type": "string", "description": "A short name for the scene, such as \"Pen and tray\"."},
                           "things": {"type": "array", "items": {"type": "object"}, "minItems": 1}},
            "required": ["name", "things"],
            "additionalProperties": False,
        },
    },
    {
        "name": "look_at_scene",
        "description": "Returns the current scene: each thing with its size and position, pictures from the front and from above, and the robot driver's capabilities and limits. Use it when the teacher chose an existing scene.",
        "input_schema": _NO_INPUT,
    },
    {
        "name": "ask_teacher",
        "description": "Pauses and asks the teacher one question. Use it when the demonstration leaves something open that changes the program, such as what decides a choice or what to do in the case the video does not show. Offer two to four suggested answers.",
        "input_schema": {
            "type": "object",
            "properties": {"question": {"type": "string"}, "suggested_answers": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": 4}},
            "required": ["question", "suggested_answers"],
            "additionalProperties": False,
        },
    },
    {
        "name": "write_skill",
        "description": "Saves the skill for the current scene as a new version. Returns the problems if it is not valid. `intent` is the body of SKILL.md with these sections: Goal, Taught by, Clarifications, Preconditions, If something goes wrong.",
        "input_schema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Lower-case letters, digits and hyphens."},
                "description": {"type": "string", "description": "One sentence."},
                "intent": {"type": "string"},
                "program": {"type": "object", "description": "program.json. See the system prompt."},
                "goals": {"type": "array", "items": {"type": "object"}, "description": "See the system prompt."},
            },
            "required": ["name", "description", "intent", "program", "goals"],
            "additionalProperties": False,
        },
    },
    {
        "name": "run_simulation",
        "description": "Runs the saved skill in the simulator on the current scene, with real physics. Returns the event log, which goals were met, and pictures of the table afterwards from the front and from above. The run is recorded so the teacher can replay it.",
        "input_schema": _NO_INPUT,
    },
    {
        "name": "compare_with_video",
        "description": "Returns the table after the last simulation run beside the last frame of the teacher's video, so you can judge whether the end states agree. Record your verdict in your final message.",
        "input_schema": _NO_INPUT,
    },
]
