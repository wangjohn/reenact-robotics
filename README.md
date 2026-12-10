<img src="public/brand/logo-full.svg" alt="Reenact Robotics" height="48">

# Reenact Robotics

**Teach a robot arm a task by showing it a video.** Reenact watches the video, rebuilds the table in
simulation, asks about anything unclear, and writes a skill: a short program and the goals that say
when it worked. It tests the skill in simulation, and a person approves it. Today an approved skill runs
mostly as code, and a model is called only when a step keeps failing. The skill is the part meant to
last: as models get more reliable they can run more of its steps, and the skill stays the same.

**Try it:** [reenactrobotics.com](https://reenactrobotics.com) (accounts are by invitation) ·
**Run it locally:** [Quick start](#quick-start) · **How it is built:** [Architecture](#architecture) ·
**On a real arm:** [From sim to a real UR5e](#from-sim-to-a-real-ur5e)

<img src="docs/images/review.webp" alt="The Review screen: a pen-to-tray skill in a simulated room, with its steps beside the arm">

## How it works

1. **Show.** Upload a phone video of a tabletop task and say what you want, such as "put the pen in the
   tray". Or start from one of the example clips.
2. **Reenact works.** Claude samples frames, measures where things sit, builds a matching scene, asks a
   question if the video is ambiguous, writes the skill, and runs it in simulation until it passes. Each
   move of a test run is compared with the video frame that shows it. Every step is visible as it happens.
3. **Review.** Watch the run, shuffle the table, stress-test it, make a step fail to see the recovery,
   drag a thing to correct the scene, or say what to change. Approve it, or download it: as an
   [Agent Skills](https://agentskills.io) folder, or as URScript for a UR5e.

A skill is plain files you can read:

```
pen-to-tray/
  SKILL.md       the intent, in words, and what to do if something goes wrong
  program.json   the steps: pick "pen", place on "tray"
  checks.json    the goals: pen rests on tray
  scene.json     the table it was taught on
```

Things are named by role, never by coordinates, so a skill still works on a rearranged table.

A program is built from four ready-made moves (`pick`, `place`, `push`, `draw`) that plan the arm's path
and check their own result. Where those do not fit, it drops down to the steps they are made of (`move`,
`grip`, `wait`), with wrist tilt and move-until-touch, and can group them into its own routines. Loops and
branches cover "every block" and "if it is pink".
[skill_format.md](backend/reenact/runtime/skill_format.md) is the whole format.

Today an approved skill runs mostly as code. The program does the routine steps, and a model is called at
one point: if a step fails and its retries run out, Reenact asks Claude to choose a recovery from a fixed
list (retry, put it back and skip it, or stop and call a person). Claude cannot move the arm or change the
program.

That split is where the build stands, not where it is meant to stay. A skill records what the task is: the
intent, the things by role, the checks that say it worked, and what to do when it did not. None of that
depends on who carries a step out. The plan is for steps to move from the program to the model as models
get reliable, with the program kept as the fallback and the skill's checks deciding when: a step moves once
the model passes its checks as often as the code does. That handover is not built yet.

## From sim to a real UR5e

Reenact has only run in simulation. Where a skill stands on the way to a real arm:

- **The skill does not change.** It names things by role and holds no coordinates, so the folder you
  download is what a real robot would run.
- **The driver is a thin adapter.** The executor moves the arm only through `Driver` (move, grip, move
  until touch, wait). A UR5e driver would implement those over ur_rtde. It is not written.
- **Perception is the real gap.** The simulator knows exactly where everything is. A real table needs a
  camera, a camera-to-robot calibration, and each role's pose measured before and during a run. None of
  that is built.

To make the last step concrete, Review can also write the arm's path out as URScript, the language a UR
controller runs. The path is planned for the table as it is on Review, so a shuffled table gives a different
file; on a real table those positions would come from a camera. The file does not look at the table itself,
and it has not been tried on a real arm or in URSim. [docs/real-robot.md](docs/real-robot.md) has the
file formats, the driver interface and what perception must supply.

## Quick start

You need [uv](https://docs.astral.sh/uv/) and Node 26 (on Linux, also `sudo apt-get install libegl1 libgl1 libosmesa6`).

```bash
git clone https://github.com/wangjohn/reenact-robotics && cd reenact-robotics
export ANTHROPIC_API_KEY=sk-ant-...   # optional: needed only to teach new skills
make dev                              # http://localhost:3000
```

`make dev` installs the Python and Node packages, fetches the UR5e arm model once, writes `.env.local`,
and starts the backend (port 8000) and the frontend together. Create an account on the sign-in page; the
confirmation code is printed in the terminal.

Four examples come with it, each taught from a real phone clip: a block tower, pink then blue into a bin,
dominoes, and a smiley face. Without an API key you can play back how each was taught, then run, shuffle
and stress-test the skill. With one, teach from those same clips or your own.

Run `make check` before a pull request. It runs the same lint, tests, type check and build as CI.
[docs/development.md](docs/development.md) covers settings, migrations and recordings.

[Evals](evals/README.md) teach a set of cases, the phone clips among them, with the live API and grade each
skill against goals a person wrote, never against Reenact's own. They cost money, so they run by hand.

## Deploy

Production is one Ubuntu server running Docker Compose: Caddy (HTTPS), the Next.js app, the Python
backend and Postgres. No GPU is needed. Settings and secrets live encrypted in
`deploy/secrets.enc.env` ([sops](https://getsops.io) + [age](https://age-encryption.org)). Every merge to
`main` deploys: after CI passes, a GitHub Actions job in the `production` environment decrypts the
settings, copies the code to the server and runs `docker compose up -d --build --wait`. Database
migrations run when the backend starts.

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
| Teaching loop | `backend/reenact/agent/` | Claude with tools to sample frames, measure the table, build the scene, ask the teacher, write the skill and run it. Each step is saved, so a session survives a restart. |
| Simulator | `backend/reenact/sim/` | A scene is a list of things kept as plain data and compiled to a MuJoCo model. Only `driver.py` moves the arm: it plans each path and refuses motion outside its limits. |
| Executor | `backend/reenact/runtime/` | Runs a skill's steps as code and checks its goals. Today its one call to a model comes after a step's retries run out, when Claude chooses a recovery. |
| API and storage | `backend/reenact/api.py`, `service.py`, `db.py` | Scenes, skills, runs and sessions, each owned by an organization. Every run is saved and can be replayed. |
| Web app | `app/`, `components/`, `lib/` | Home, Skills, the three teaching screens (Teach, Working, Review), Settings. The browser simulates nothing. |
| Accounts | `lib/auth.ts`, `proxy.ts` | [Better Auth](https://better-auth.com) with organizations and invitations. The backend checks a short-lived token on every call. |

[docs/architecture.md](docs/architecture.md) has the details: the code layout, sign-in and organizations,
spend limits, and what the simulation does not do yet. [docs/design.md](docs/design.md) describes the
product, and [AGENTS.md](AGENTS.md) lists the rules the code must keep.
