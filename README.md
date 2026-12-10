<img src="public/brand/logo-full.svg" alt="Reenact Robotics" height="48">

# Reenact Robotics

**Teach a robot arm a task by showing it a video.** Reenact watches the video, rebuilds the table in
simulation, asks about anything unclear, and writes a skill: a short program and the goals that say
when it worked. It tests the skill in simulation, and a person approves it. Today an approved skill runs
mostly as code, and a model is called only when a step keeps failing. The skill is the part meant to
last: as models get more reliable they can run more of its steps, and the skill stays the same.

**Try it:** [reenactrobotics.com](https://reenactrobotics.com) (accounts are by invitation) ·
**Run it locally:** [Quick start](#quick-start) · **How it is built:** [Architecture](#architecture) ·
**On a real arm:** [From sim to a real UR5e](#from-sim-to-a-real-ur5e) · **Read more:** [Documentation](#documentation)

<img src="docs/images/review.webp" alt="The Review screen: a pen-to-tray skill in a simulated room, with its steps beside the arm">

## How it works

1. **Show.** Upload a phone video of a tabletop task and say what you want, such as "put the pen in the
   tray". Or start from an example clip.
2. **Reenact works.** It measures the table from the video, builds a matching scene, asks if something
   is unclear, writes the skill, and runs it in simulation until it passes. You can watch each step as it
   happens.
3. **Review.** Watch the run, then try to break it. When you are happy with it, approve the skill or
   download it, as an [Agent Skills](https://agentskills.io) folder or as URScript for a UR5e.

Trying to break it is the point of Review. You can:

- shuffle the table, or stress-test the skill across many layouts
- make a step fail and watch how it recovers
- drag a thing to correct the scene, or say in words what to change
- check each move against the video frame that shows it

## What a skill is

A skill is a folder of plain files you can read:

```
pen-to-tray/
  SKILL.md       the intent, in words, and what to do if something goes wrong
  program.json   the steps: pick "pen", place on "tray"
  checks.json    the goals: pen rests on tray
  scene.json     the table it was taught on
```

Things are named by role, never by coordinates. The program says "pen" and "tray", so the skill still
works when the table is rearranged.

A program is built from four ready-made moves: `pick`, `place`, `push` and `draw`. Each one plans the
arm's path and checks its own result. When those do not fit, a program can use the smaller steps they are
made of (`move`, `grip`, `wait`) and group them into its own routines. Loops and branches cover "every
block" and "if it is pink".

[skill_format.md](backend/reenact/runtime/skill_format.md) is the whole format.

## Code today, model later

Today an approved skill runs mostly as code. The program does the routine steps, and a model is called
at one point: when a step fails and its retries run out, Reenact asks Claude to choose a recovery from a
fixed list (retry, put it back and skip it, or stop and call a person). Claude cannot move the arm or
change the program.

That is where the build stands, not where it is meant to stay. The skill is the part meant to last,
because nothing in it depends on who carries a step out. The plan is for a step to move from the program
to the model once the model passes that step's checks as often as the code does, with the program kept as
the fallback. That handover is not built yet.

[docs/architecture.md](docs/architecture.md#code-today-model-later) has the longer version.

## From sim to a real UR5e

Reenact has only run in simulation. This is where a skill stands on the way to a real arm.

- The skill does not change. It names things by role and holds no coordinates, so the folder you download
  is what a real robot would run.
- The driver is a thin adapter. The executor moves the arm only through `Driver` (move, grip, move until
  touch, wait). A UR5e driver would do those over ur_rtde. It is not written.
- Perception is the real gap. The simulator knows exactly where everything is. A real table needs a
  camera, a camera-to-robot calibration, and each thing's position measured before and during a run. None
  of that is built.

To make the last step concrete, Review can also write the arm's path out as URScript, the language a UR
controller runs. The path is planned for the table as it is on Review, so a shuffled table gives a
different file. On a real table those positions would come from a camera. The file does not look at the
table itself, and it has not been tried on a real arm or in URSim.

[docs/real-robot.md](docs/real-robot.md) has the file formats, the driver interface and what perception
must supply.

## Quick start

You need [uv](https://docs.astral.sh/uv/) and Node 26. On Linux, also run
`sudo apt-get install libegl1 libgl1 libosmesa6`.

```bash
git clone https://github.com/wangjohn/reenact-robotics && cd reenact-robotics
export ANTHROPIC_API_KEY=sk-ant-...   # optional: needed only to teach new skills
make dev                              # http://localhost:3000
```

`make dev` installs the Python and Node packages, fetches the UR5e arm model once, writes `.env.local`,
and starts the backend (port 8000) and the frontend together. Create an account on the sign-in page. The
confirmation code is printed in the terminal.

Four examples come with it, each taught from a real phone clip: a block tower, pink then blue into a bin,
dominoes, and a smiley face.

- Without an API key, you can play back how each one was taught, then run, shuffle and stress-test the
  skill.
- With an API key, you can teach from those same clips or from your own.

### Development

Run `make check` before a pull request. It runs the same lint, tests, type check and build as CI.
[docs/development.md](docs/development.md) covers settings, database changes and recordings.

The [evals](evals/README.md) teach a set of cases with the live API and grade each skill against goals a
person wrote. They cost money, so they run by hand.

## Deploy

Production is one Ubuntu server running Docker Compose: Caddy for HTTPS, the Next.js app, the Python
backend and Postgres. No GPU is needed.

- Every merge to `main` deploys. After CI passes, a GitHub Actions job copies the code to the server and
  runs `docker compose up -d --build --wait`.
- Settings and secrets live in the repo, encrypted, in `deploy/secrets.enc.env`
  ([sops](https://getsops.io) and [age](https://age-encryption.org)).
- Database changes are applied when the backend starts.

[docs/deploy.md](docs/deploy.md) walks through setting up a server from scratch.

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>3D viewer, draws poses only"] --> W["Next.js app<br/>pages, sign-in, /api proxy"]
  W -->|"signed token"| P["Python backend<br/>FastAPI"]
  P --> A["Teaching loop<br/>Claude + tools"]
  P --> X["Executor<br/>runs a skill's steps"]
  A --> S["MuJoCo simulator<br/>scene, world, driver"]
  X --> S
  A -.-> C(("Claude API"))
  X -.->|"only to choose a recovery"| C
  P --> D[("Postgres or SQLite")]
```

| Part | Where | What it does |
| --- | --- | --- |
| Teaching loop | `backend/reenact/agent/` | Claude with tools to watch the video, build the scene, ask the teacher, write the skill and test it. A session survives a restart. |
| Simulator | `backend/reenact/sim/` | A scene is plain data compiled to a MuJoCo model. Only `driver.py` moves the arm, and it refuses motion outside its limits. |
| Executor | `backend/reenact/runtime/` | Runs a skill's steps as code and checks its goals. Today it calls a model only to choose a recovery. |
| API and storage | `backend/reenact/api.py`, `service.py`, `db.py` | Scenes, skills, runs and sessions, each owned by an organization. Every run can be replayed. |
| Web app | `app/`, `components/`, `lib/` | Home, Skills, Teach, Working, Review, Settings. The browser simulates nothing. |
| Accounts | `lib/auth.ts`, `proxy.ts` | [Better Auth](https://better-auth.com) with organizations and invitations. The backend checks a signed token on every call. |

## Documentation

| Read | For |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | The code layout, sign-in and organizations, spend limits, and what the simulation does not do yet |
| [docs/development.md](docs/development.md) | Settings, checks, database changes, recordings |
| [docs/deploy.md](docs/deploy.md) | Setting up a server from scratch |
| [docs/real-robot.md](docs/real-robot.md) | What a skill needs to run on a real UR5e, and what is not built |
| [docs/design.md](docs/design.md) | The product and its screens |
| [skill_format.md](backend/reenact/runtime/skill_format.md) | Everything a skill's program and checks can say |
| [evals/README.md](evals/README.md) | How skills are graded |
| [AGENTS.md](AGENTS.md) | The rules the code must keep |
