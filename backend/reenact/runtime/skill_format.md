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
- `{"op": "place", "on": "<thing>" or "<thing>.<spot>" or "table", "offset"?: [x, y], "yaw"?: degrees, "stand"?: true, "learned"?: true}`
  sets down what is held, on top of whatever is already there, so placing on the same thing twice stacks. For a bin
  or cup it is dropped in. `offset` is in the target's own frame; for `"table"` it is a point of the table. `yaw`
  turns the thing to face that way first. `stand` stands it on end, longest side up, with its thin side facing `yaw`.
  `learned` hands the motion to a learned policy, for stacking or a tight fit.
- `{"op": "push", "object": "<thing>" or "item", "direction": degrees}` pushes a thing with the closed gripper,
  toward a direction (0 is the robot's right, 90 away from it): enough to tip over something standing on end.
- `{"op": "draw", "on": "<sheet>", "strokes": [[[x, y], ...], ...]}` draws with the held pen, tip down. Each stroke
  is a line through its points, in meters from the sheet's center.
- `{"op": "each", "in": "<group>", "steps": Step[]}` runs the steps once for every thing in a group, with `item`
  standing for the current one.
- `{"op": "branch", "if": "<thing or item>.<property> <op> <value>", "then": Step[], "else"?: Step[]}` chooses by
  what a thing is. Properties are color, shape, name, width, length and height; op is one of `== != >= <= > <`.

Pick, place, push and draw may carry `"retries"` (extra attempts, 0 to 5) and `"on_fail"` (`"escalate"` or `"stop"`).

## checks.json

```
[{"object": "<thing>", "on": "<place>", "offset"?: [x, y], "stand"?: true, "not"?: true, "after"?: ["<object of another entry>"]}
 | {"object": "<thing>", "fallen": true}
 | {"object": "<sheet>", "ink": strokes}]
```

Most entries say where one thing must rest when the task is done, written like a place step, and with `stand` that
it stands on end. `not` says it must not be there. `fallen` says the thing was knocked over. `ink` says the ink on a
sheet traces these strokes, written as in a draw step. After every place, the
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
