# Reenact Robotics

Teach a simulated lab robot a task by showing it a video. Claude watches the video, asks when
something is unclear, tests its work in simulation, and writes a **skill**: a readable folder holding
the intent, a deterministic program, and checks. The skill runs with no model in the loop, survives a
rearranged bench, and calls Claude only when something goes wrong that the program can't handle.

The first task: a UR5e arm takes a sample tube from the input rack, seats it in a reader, presses
start, and moves it to the keep or discard rack depending on the reading.

- [docs/design.md](docs/design.md) is an early vision draft: what the product is, the demo beats and the screens.
- [docs/research-and-requirements.md](docs/research-and-requirements.md) holds the survey, market
  and product requirements.

## How it is built

```
Browser (Next.js)                 Backend (Python, FastAPI)                     Claude
-----------------                 -------------------------                     ------
Show, Claude works, Review  --->  /api/sessions     agent loop and its tools  --> authoring
3D viewer: draws the poses  <---  /api/simulations  executor -> driver -> MuJoCo
the simulator produced            /api/skills       skill versions             --> one recovery
                                  SQLite or Postgres: benches, skills, runs,       choice at run time
                                  recordings, teaching sessions
```

The simulator is [MuJoCo](https://mujoco.org) running on the backend, with the UR5e model from
MuJoCo Menagerie. The browser simulates nothing: it receives the simulator's geometry once and
body poses per frame, and draws them. Every run is saved with its starting state, seed, event log
and recording, so it can be replayed, or run again from the same start.

```
backend/reenact/
  sim/bench.py        bench layouts (plain data) and shuffle
  sim/model.py        builds the MuJoCo model: arm, gripper, racks, reader, tubes
  sim/look.py         how MuJoCo's own renders look: lights, the wood table, its legs, desk clutter
  sim/world.py        MuJoCo data + the logical state of tubes and reader; snapshot and restore
  sim/driver.py       the only code that moves the arm: inverse kinematics, limits, collisions
  sim/learned.py      the learned-policy stand-in
  runtime/skill.py    skill schema (program.json, checks.json, SKILL.md)
  runtime/executor.py program interpreter: checks, retries, escalation
  agent/              the authoring loop, its tools, keyframe sampling, the recovery call
  service.py          skills, benches, runs: start, record, replay, re-run, stress test
  db.py               storage
  api.py              HTTP API
  viewer.py           scene description for the browser; MuJoCo's own renderer for pictures
app/, components/, lib/   the three screens, the 3D viewer, the API client
components/Cinematic.tsx  the Cinematic button: the same scene path traced, for stills
components/look.tsx       how the 3D viewer looks: room lighting, shadows, surfaces, lens effects
public/look/              the room photo, its light probe and wood textures (CC0, from Poly Haven)
skills/sort-samples/      the hand-written reference skill
```

## Run it

Backend (Python 3.11+, [uv](https://docs.astral.sh/uv/)):

```bash
cd backend
./scripts/fetch_models.sh          # the UR5e model, about 30 MB, once
uv sync
export ANTHROPIC_API_KEY=...       # or run `ant auth login`; needed only for teaching
uv run uvicorn reenact.api:app --reload --port 8000
```

Frontend (Node 22):

```bash
npm install
npm run dev                        # http://localhost:3000, proxies /api to the backend
```

Before opening a pull request, run `make check` from the repository root. It runs the same lint,
tests, type check and build as CI.

Without credentials everything except teaching works: open the `sort-samples` skill from the first
screen, run it, shuffle the bench, replay saved runs, and open the stress test.

To run the backend in a container: `docker build -f backend/Dockerfile -t reenact-backend .`

## Rules the code enforces

- Only the driver moves the arm. It rejects targets outside its published workspace, speeds over
  its limit, poses the arm cannot reach, and moves that would collide with the bench.
- The executor never calls Claude except through the recover callback, and only after a step's
  retries are spent.
- A recovery is a choice from a fixed list. Claude cannot emit motion at run time.
- An unapproved skill only runs as a verification run. Editing a skill creates a new, unapproved
  version.

Each of these has a test in `backend/tests/`.

## What the simulation does and does not model

- The arm is real: UR5e kinematics, joint limits, position servos with gravity compensation, and
  rigid-body dynamics (runs you watch use dynamics; the stress test and Claude's test runs use a
  faster kinematic mode). Collisions between the arm and the bench are detected.
- Grasping is an attachment, not friction, and the tubes are placed by the task logic. They are
  not yet free bodies with contact physics.
- Object positions come from the simulator, not from a camera.
- The learned step is a scripted stand-in with noise you control. Its success rates show the
  mechanism and are not evidence about real action models.
- The driver is shaped like a Model Hardware Standard driver and does not use the standard.
- Claude receives sampled frames, not video.

## Not built yet

- The agent loop has not been run against the live Claude API. It is tested up to the API call,
  and fails cleanly without credentials.
- Contact physics for the tubes and a friction grasp.
- Deployment, bundled demo videos, recorded agent runs, exporting a run as a video file,
  composing skills, the evaluation over ten videos.
