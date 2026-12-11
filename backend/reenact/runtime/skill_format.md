# The program and checks formats

Units are meters and degrees. Things are named by role in `scene.json` ("tray", "block_a"), never by table
coordinates, so the runtime finds them when a run starts and the skill survives a rearranged table.

## program.json

```
{"for_each"?: "item in <group>", "routines"?: {"<name>": {"params": ["<name>", ...], "steps": Step[]}}, "steps": Step[]}
```

`for_each` runs the steps once for every thing in a group, with `item` standing for the current one. Omit it to
run the steps once.

- `{"op": "pick", "object": "<thing>" or "item"}` picks a movable thing up from above. Where the things beside it
  leave the fingers no room, the arm first sets one of them down on a clear part of the table.
- `{"op": "place", "on": "<thing>" or "<thing>.<spot>" or "table", "offset"?: [x, y], "yaw"?: degrees, "stand"?: true, "learned"?: true}`
  sets down what is held, on top of whatever is already there, so placing on the same thing twice stacks. For a bin
  or cup it is dropped in. `offset` is in the target's own frame; for `"table"` it is a point of the table. `yaw`
  turns the thing to face that way first. `stand` stands it on end, longest side up, with its thin side facing `yaw`.
  `learned` hands the motion to a learned policy, for stacking or a tight fit.
- `{"op": "push", "object": "<thing>" or "item", "direction": degrees}` pushes a thing with the closed gripper,
  toward a direction (0 is the robot's right, 90 away from it): enough to tip over something standing on end.
- `{"op": "draw", "on": "<sheet>", "strokes": [...]}` draws with the held pen, tip down. Strokes are in meters from
  the sheet's center, and each is one of: a line through points, `[[x, y], ...]`; an arc,
  `{"arc": [cx, cy, radius], "from"?: degrees, "to"?: degrees}` (a whole circle by default); or writing,
  `{"text": "...", "at": [x, y], "height": meters, "angle"?: degrees}`, in plain printed letters a capital `height`
  tall, centered on `at`.
Pick, place, push and draw are routines: each plans the arm's path, checks it against the table, the things on it
and the arm itself, and checks its result. Use them wherever they fit. For what they do not cover, use the low-level
steps they are built from:

- `{"op": "move", "to": "<thing>" or "<thing>.<spot>" or "table" or "item", "offset"?: [x, y], "height"?: meters, "yaw"?: degrees, "tilt"?: degrees, "straight"?: true, "speed"?: m/s}`
  moves the tool point (between the fingertips) to `height` above the top of the target (default 0.05; for
  `"table"`, above the table at the point `offset`). `yaw` is the line the fingers close along, in the target's
  frame. `tilt` leans the tool from pointing straight down, -90 to 90. It goes up, over and down without touching
  anything, unless `straight`, which goes in a straight line and may push things on the way (sliding, wiping,
  pushing).
- `{"op": "move", "by": [x, y, z], "until_touch"?: true, "yaw"?: degrees, "tilt"?: degrees, "speed"?: m/s}` moves the
  tool in a straight line by that much (x the robot's right, y away from it, z up). With `until_touch`, it stops as
  soon as the gripper or what it holds touches something, and fails if nothing is touched.
- `{"op": "grip", "close": true}` closes the fingers: what is between them is held; with nothing there, the closed
  fingers make a pusher. `{"op": "grip", "close": false, "width"?: meters}` opens them (letting go), all the way or
  to `width` between the fingertips, which keeps them clear of things beside it.
- `{"op": "wait", "seconds": s}` waits, for things to settle or fall.
- `{"op": "call", "routine": "<name>", "with": {"<param>": "<thing>" or "item"}}` runs one of the program's
  `routines`, with each parameter standing for a thing. A routine names its parameters where steps name things, so
  a sequence that repeats is written once.

- `{"op": "each", "in": "<group>", "ordered_by"?: "<property>", "order"?: [values] or "ascending" or "descending", "steps": Step[]}`
  runs the steps once for every thing in a group, with `item` standing for the current one. With `ordered_by` it takes them in
  order of a property: `order` lists the values in the order wanted (things with any other value come last), or says
  `ascending` or `descending` for a size. A place inside a loop may carry `"step": [x, y]`: its offset moves on by that
  much for each thing, which lays them out in a row.
- `{"op": "branch", "if": "<thing or item>.<property> <op> <value>", "then": Step[], "else"?: Step[]}` chooses by
  what a thing is. Properties are color, shape, name, width, length and height; op is one of `== != >= <= > <`.

Any of these steps may carry `"retries"` (extra attempts, 0 to 5) and `"on_fail"` (`"escalate"` or `"stop"`).
A try in which the arm never moved (the driver refused the move) is not repeated: it would fail the same way.

## checks.json

```
[{"object": "<thing>", "on": "<place>", "offset"?: [x, y], "stand"?: true, "not"?: true, "after"?: ["<object of another entry>"]}
 | {"object": "<thing>", "fallen": true}
 | {"object": "<sheet>", "ink": strokes}]
```

Most entries say where one thing must rest when the task is done, written like a place step, and with `stand` that
it stands on end. `not` says it must not be there. `fallen` says the thing was knocked over. `ink` says the ink on a
sheet traces these strokes, written as in a draw step, and with `by` that a named pen or pencil drew them. After every place, the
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
