# The program and checks formats

Units are meters and degrees. Things are named by role in `scene.json` ("tray", "block_a"), never by table
coordinates, so the runtime finds them when a run starts and the skill survives a rearranged table.

## program.json

```
{"for_each"?: "item in <group>", "steps": Step[]}
```

`for_each` runs the steps once for every thing in a group, with `item` standing for the current one. Omit it to
run the steps once.

- `{"op": "pick", "object": "<thing>" or "item"}` picks a movable thing up from above.
- `{"op": "place", "on": "<thing>" or "<thing>.<spot>", "offset"?: [x, y], "yaw"?: degrees, "learned"?: true}`
  sets down what is held, on top of whatever is already there, so placing on the same thing twice stacks. For a bin
  or cup it is dropped in. `offset` is in the target's own frame. `yaw` turns the thing to face that way first.
  `learned` hands the motion to a learned policy, for stacking or a tight fit.
- `{"op": "branch", "if": "<thing or item>.<property> <op> <value>", "then": Step[], "else"?: Step[]}` chooses by
  what a thing is. Properties are color, shape, name, width, length and height; op is one of `== != >= <= > <`.

Pick and place may carry `"retries"` (extra attempts, 0 to 5) and `"on_fail"` (`"escalate"` or `"stop"`).

## checks.json

```
[{"object": "<thing>", "on": "<place>", "offset"?: [x, y], "after"?: ["<object of another entry>"]}]
```

Each entry says where one thing must rest when the task is done, written like a place step. After every place, the
same check decides whether to retry. At the end of a run, every entry is checked and the run is scored by how many
are met.

`"after"` is for when the order matters and nothing on the table forces it (stacking does): the entry is met only if
each entry it names was met first. A run that gets the order wrong fails, even when everything ends in the right place.

## When retries run out

A model is called only then, and it may only choose one of three recoveries, guided by the "If something goes
wrong" section of `SKILL.md`:

- `retry`: pick it up again and retry.
- `return_and_skip`: put it back where it was and skip it.
- `stop`: stop and call a person.

It cannot move the arm or change the program.
