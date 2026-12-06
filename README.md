# Reenact Robotics

Show a robot arm a video of a tabletop task. Claude watches it, builds a simulated scene to match
the table, and asks about anything unclear. Then it writes a **skill**: a folder with the intent, a
program, and the goals that say when it worked. Claude tests the skill in simulation, then a person
approves it.

An approved skill runs without a model. It calls Claude only when a step keeps failing, and then
Claude can only pick a recovery from a fixed list.

Five example scenes come with a hand-written skill each: put a pen in a tray, sort blocks by
colour, pack an eight-part kit, stack four blocks, and build a Jenga tower.

## Run it

You need [uv](https://docs.astral.sh/uv/) and Node 22. Then, from the repository root:

```bash
make dev                           # http://localhost:3000
```

It installs the Python and Node packages, fetches the UR5e arm model (about 30 MB, once), and
starts the backend (port 8000) and the frontend together. Ctrl-C stops both.

Teaching needs `ANTHROPIC_API_KEY` in your shell (`REENACT_ROBOTICS_CLAUDE_API_KEY` also works).
Without an API key, everything except teaching works. Open any of the five skills, run it, shuffle
the scene, replay saved runs, or run the stress test.

Changes to the tables are applied when the backend starts (the migrations in
`backend/reenact/migrations`). If your `backend/data/reenact.db` is from before migrations were
added and the backend fails on it, delete it once. The next start rebuilds it with the examples.

To build the backend as a container: `docker build -f backend/Dockerfile -t reenact-backend .`

## Check it

Run `make check` from the repository root before you open a pull request. It runs the same lint,
tests, type check and build as CI.

## Where things are

The backend runs the simulator ([MuJoCo](https://mujoco.org)). A scene is a list of things, kept as
plain data and compiled into a MuJoCo model. The browser simulates nothing. It draws the geometry
and poses that the backend sends. Every run is saved, so you can replay it or run it again from the
same start.

```
backend/reenact/
  sim/          scene, MuJoCo model, world state, and the driver (the only code that moves the arm)
  runtime/      skill format and the executor that runs a program
  agent/        the teaching loop, its tools, and the recovery call
  service.py    scenes, skills, runs
  db.py         storage (SQLite or Postgres)
  migrations/   one file per change to the tables, applied on start
  api.py        HTTP API
  viewer.py     scene data for the browser
backend/tests/  tests
app/, components/, lib/   the three screens, the 3D viewer, the API client
public/look/    room photo and textures (CC0, from Poly Haven)
examples/<name>/          five example skills, each with its scene.json. Loaded into an empty
                          database on first start
docs/           design draft, research and requirements
```

[AGENTS.md](AGENTS.md) lists the rules the code must keep.
[docs/design.md](docs/design.md) describes the product.

## Limits

- One arm, a tabletop, rigid things. It can pick up, set down, drop into a bin, stack, and turn a
  thing about the vertical. It cannot tilt, flip, push, pour, open drawers or lids, use tools,
  handle cloth, or use two hands.
- Movable things have contact physics. Grasping does not: it is an attachment, not friction, and
  only from straight above.
- Thing positions come from the simulator, not from a camera. A scene that Claude builds from a
  video is an estimate from still frames.
- A step marked `learned` is a normal placement with random error you set. No neural network runs.
  Its success rates say nothing about real models.
- The driver has the shape of a Model Hardware Standard driver. It does not use the standard.
- Claude sees sampled frames, not video.
- The teaching loop has not run against the live Claude API yet. A test runs the whole loop with
  scripted replies.
