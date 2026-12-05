# Reenact Robotics

<<<<<<< HEAD
Show a robot a video of a task. Claude watches it, asks about anything unclear, and writes a
**skill**: a folder with the intent, a program, and checks. Claude tests the skill in simulation,
then a person approves it.

An approved skill runs without a model. It calls Claude only when a step keeps failing, and then
Claude can only pick a recovery from a fixed list.

The first task: a UR5e arm takes a sample tube from a rack, puts it in a reader, presses start,
and sorts the tube into the keep or discard rack.
=======
Teach a simulated robot arm a tabletop task by showing it a video. Claude watches the video, builds
a simulated scene to match the table, asks when something is unclear, tests its work in simulation,
and writes a **skill**: a readable folder holding the intent, a deterministic program, and the goals
that say when it worked. The skill runs with no model in the loop, survives a rearranged table, and
calls Claude only when something goes wrong that the program can't handle.

Five example scenes come with a hand-written skill each: put a pen in a tray, sort blocks by colour,
pack an eight-part kit, stack four blocks, and build a Jenga tower.

**What it can do:** one arm, a tabletop, rigid things. Pick up, set down, drop into a bin, stack,
turn about the vertical, loop over a group, branch on what a thing is. **What it cannot:** tilt or
flip things, push, pour, open drawers or lids, use tools, handle cloth, or use two hands. Claude is
told to say so when a video needs one of those.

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
                                  SQLite or Postgres: scenes, skills, runs,        choice at run time
                                  recordings, teaching sessions
```

The simulator is [MuJoCo](https://mujoco.org) running on the backend, with the UR5e model from
MuJoCo Menagerie. A scene is a list of things (plain data, written by a person or by Claude) that
is compiled into a MuJoCo model. The browser simulates nothing: it receives a scene's geometry once
and body poses per frame, and draws them. Every run is saved with its starting state, seed, event log
and recording, so it can be replayed, or run again from the same start.

```
backend/reenact/
  sim/scene.py        the scene: a list of things (box, cylinder, rod, bin, cup), and shuffle
  sim/model.py        compiles a scene into a MuJoCo model: arm, gripper, table, things
  sim/look.py         how MuJoCo's own renders look: lights, the wood table, its legs, desk clutter
  sim/world.py        the model's state: where things are, what is held; snapshot and restore
  sim/driver.py       the only code that moves the arm: inverse kinematics, limits, pick, place
  runtime/skill.py    skill schema (program.json, checks.json, SKILL.md)
  runtime/executor.py program interpreter: checks, retries, escalation, goals
  agent/              the authoring loop, its tools, keyframe sampling, the recovery call
  service.py          scenes, skills, runs: start, record, replay, re-run, stress test
  db.py               storage
  api.py              HTTP API
  viewer.py           scene description for the browser; MuJoCo's own renderer for pictures
app/, components/, lib/   the three screens, the 3D viewer, the API client
components/Cinematic.tsx  the Cinematic button: the same scene path traced, for stills
components/look.tsx       how the 3D viewer looks: room lighting, shadows, surfaces, lens effects
public/look/              the room photo, its light probe and wood textures (CC0, from Poly Haven)
examples/<name>/          seed data: five example skills, each with the scene.json it was written for.
                          Loaded into an empty database on first start; live skills are in the database
```
>>>>>>> origin/main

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

<<<<<<< HEAD
## Where things are
=======
Without credentials everything except teaching works: open any of the five skills from the first
screen, run it, shuffle the scene, replay saved runs, and open the stress test.

The database schema changed when scenes were added. If you have an older `backend/data/reenact.db`,
delete it; it is rebuilt with the examples on the next start.
>>>>>>> origin/main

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

<<<<<<< HEAD
[AGENTS.md](AGENTS.md) lists the rules the code must keep.
[docs/design.md](docs/design.md) describes the product.
=======
- Only the driver moves the arm. It rejects targets outside its published workspace, speeds over
  its limit, poses the arm cannot reach, and moves where the gripper touches the table or a fixed thing.
- The executor never calls Claude except through the recover callback, and only after a step's
  retries are spent.
- A recovery is a choice from a fixed list. Claude cannot emit motion at run time.
- An unapproved skill only runs as a verification run. Editing a skill creates a new, unapproved
  version.
>>>>>>> origin/main

## Limits

<<<<<<< HEAD
- Grasping is an attachment, not friction. Tubes are not free bodies with contact physics.
- Object positions come from the simulator, not from a camera.
- The learned step is a scripted stand-in with noise you set. Its success rates say nothing about
  real models.
- The driver has the shape of a Model Hardware Standard driver. It does not use the standard.
- Claude sees sampled frames, not video.
- The teaching loop has not run against the live Claude API yet. It is tested up to the API call.
=======
## What the simulation does and does not model

- The arm is real: UR5e kinematics, joint limits, position servos with gravity compensation, and
  rigid-body dynamics. Every run uses dynamics.
- Movable things are free bodies with contact physics: they fall, rest on each other, and a
  crooked stack can topple. Whether a goal is met is read from the physics.
- Grasping is an attachment (a weld switched on while a thing is held), not friction, and only
  from straight above. The gripper passes through movable things; it collides with the table and
  fixed things.
- Thing positions come from the simulator, not from a camera. A scene Claude builds from a video
  is an estimate from still frames, and the teacher can correct it while Claude works.
- A step marked `learned` is the normal placement with random error you control: a stand-in for a
  learned action model. No neural network runs. Its success rates show the mechanism (checks and
  retries around an unreliable step) and are not evidence about real action models.
- The driver is shaped like a Model Hardware Standard driver and does not use the standard.
- Claude receives sampled frames, not video.

## Not built yet

- The agent loop has not been run against the live Claude API. A test runs the whole loop with
  scripted replies (build the scene, write the skill, fix a rejected skill, run it), and it fails
  cleanly without credentials. How well Claude estimates a scene from a real video is untested.
- Playing Jenga (pulling a block out of a tower), a friction grasp, and anything on the cannot list above.
- Deployment, bundled demo videos, recorded agent runs, exporting a run as a video file,
  composing skills, the evaluation over ten videos.
>>>>>>> origin/main
