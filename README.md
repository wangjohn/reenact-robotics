# Reenact Robotics

Show a robot a video of a task. Claude watches it, asks about anything unclear, and writes a
**skill**: a folder with the intent, a program, and checks. Claude tests the skill in simulation,
then a person approves it.

An approved skill runs without a model. It calls Claude only when a step keeps failing, and then
Claude can only pick a recovery from a fixed list.

The first task: a UR5e arm takes a sample tube from a rack, puts it in a reader, presses start,
and sorts the tube into the keep or discard rack.

## Run it

Backend (Python 3.11+, [uv](https://docs.astral.sh/uv/)):

```bash
cd backend
./scripts/fetch_models.sh          # the UR5e model, about 30 MB, once
uv sync
export ANTHROPIC_API_KEY=...       # or `ant auth login`; only teaching needs it
uv run uvicorn reenact.api:app --reload --port 8000
```

Frontend (Node 22):

```bash
npm install
npm run dev                        # http://localhost:3000, proxies /api to the backend
```

Without an API key, everything except teaching works. Open the `sort-samples` skill, run it,
shuffle the bench, replay saved runs, or run the stress test.

To build the backend as a container: `docker build -f backend/Dockerfile -t reenact-backend .`

## Check it

Run `make check` from the repository root before you open a pull request. It runs the same lint,
tests, type check and build as CI.

## Where things are

The backend runs the simulator ([MuJoCo](https://mujoco.org)). The browser simulates nothing. It
draws the geometry and poses that the backend sends. Every run is saved, so you can replay it or
run it again from the same start.

```
backend/reenact/
  sim/          bench, MuJoCo model, world state, and the driver (the only code that moves the arm)
  runtime/      skill format and the executor that runs a program
  agent/        the teaching loop, its tools, and the recovery call
  service.py    skills, benches, runs
  db.py         storage (SQLite or Postgres)
  api.py        HTTP API
  viewer.py     scene data for the browser
backend/tests/  tests
app/, components/, lib/   the three screens, the 3D viewer, the API client
public/look/    room photo and textures (CC0, from Poly Haven)
skills/sort-samples/      the hand-written reference skill
docs/           design draft, research and requirements
```

[AGENTS.md](AGENTS.md) lists the rules the code must keep.
[docs/design.md](docs/design.md) describes the product.

## Limits

- Grasping is an attachment, not friction. Tubes are not free bodies with contact physics.
- Object positions come from the simulator, not from a camera.
- The learned step is a scripted stand-in with noise you set. Its success rates say nothing about
  real models.
- The driver has the shape of a Model Hardware Standard driver. It does not use the standard.
- Claude sees sampled frames, not video.
- The teaching loop has not run against the live Claude API yet. It is tested up to the API call.
