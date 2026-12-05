# Reenact Robotics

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
cp .env.example .env.local         # then set BETTER_AUTH_SECRET (openssl rand -base64 32)
npm run auth:migrate               # creates the account tables, once and after auth changes
npm run dev                        # http://localhost:3000, proxies /api to the backend
```

### Accounts and organizations

Sign-in is [Better Auth](https://better-auth.com), configured in `lib/auth.ts` and served by this app
at `/api/auth`. People sign up with GitHub, Google or email, get a personal organization, and can
create others and invite people from `/organization`. `.env.example` lists every setting. Locally
nothing else is needed: accounts go in a SQLite file, GitHub and Google buttons stay hidden until
their credentials are set, and emails (confirm, invite, reset) are printed to the `npm run dev` log.
For a deployment set `AUTH_DATABASE_URL` to Postgres and `RESEND_API_KEY` to send real email.

The Python backend checks accounts when `AUTH_JWKS_URL` is set (always set it on a public
deployment). Reading scenes, skills and recorded runs stays public; starting anything, and every
teaching-session route, needs a signed-in member of an organization. `proxy.ts` turns the sign-in
cookie into a 15-minute signed token on each backend call, and the backend verifies it against the
public keys at `/api/auth/jwks`. Work is not yet separated by organization, and there are no spend
limits yet.

Before opening a pull request, run `make check` from the repository root. It runs the same lint,
tests, type check and build as CI.

Without credentials everything except teaching works: open any of the five skills from the first
screen, run it, shuffle the scene, replay saved runs, and open the stress test.

The database schema changed when scenes were added. If you have an older `backend/data/reenact.db`,
delete it; it is rebuilt with the examples on the next start.

To run the backend in a container: `docker build -f backend/Dockerfile -t reenact-backend .`

## Rules the code enforces

- Only the driver moves the arm. It rejects targets outside its published workspace, speeds over
  its limit, poses the arm cannot reach, and moves where the gripper touches the table or a fixed thing.
- The executor never calls Claude except through the recover callback, and only after a step's
  retries are spent.
- A recovery is a choice from a fixed list. Claude cannot emit motion at run time.
- An unapproved skill only runs as a verification run. Editing a skill creates a new, unapproved
  version.

Each of these has a test in `backend/tests/`.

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
