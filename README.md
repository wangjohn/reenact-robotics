<img src="public/brand/logo-full.svg" alt="Reenact Robotics" height="48">

# Reenact Robotics

**Teach a robot arm a task by showing it a video.** Reenact watches the video, rebuilds the table in
simulation, asks about anything unclear, and writes a skill: a short program and the goals that say
when it worked. It tests the skill in simulation, and a person approves it. Today an approved skill runs
mostly as code, and a model is called only when a step keeps failing. The skill is the part meant to
last: as models get more reliable they can run more of its steps, and the skill stays the same.

**Try it:** [reenactrobotics.com](https://reenactrobotics.com) (accounts are by invitation) ·
**Run it locally:** [Quick start](#quick-start) · **How it is built:** [Architecture](#architecture) · **Read more:** [Documentation](#documentation)

<img src="docs/images/review.webp" alt="The Review screen: a pen-to-tray skill in a simulated room, with its steps beside the arm">

## How it works

1. **Show.** Upload a phone video of a tabletop task and say what you want, such as "put the pen in the
   tray". Or start from an example clip.
2. **Reenact works.** It measures the table from the video, builds a matching scene, asks if something
   is unclear, writes the skill, and runs it in simulation until it passes. Every step shows as it happens.
3. **Review.** Watch the run, then try to break it. Approve the skill, or download it as an
   [Agent Skills](https://agentskills.io) folder.

On Review you can:

- **Shuffle** the table or **stress-test** the skill across many layouts.
- **Make a step fail** to watch the recovery.
- **Drag a thing** to correct the scene, or **say what to change**.
- **See each move checked** against the video frame that shows it.

## What a skill is

Plain files you can read:

```
pen-to-tray/
  SKILL.md       the intent, in words, and what to do if something goes wrong
  program.json   the steps: pick "pen", place on "tray"
  checks.json    the goals: pen rests on tray
  scene.json     the table it was taught on
```

- **Named by role.** Things are "pen" and "tray", never coordinates, so a skill still works on a
  rearranged table.
- **Four ready-made moves.** `pick`, `place`, `push` and `draw` plan the arm's path and check their own
  result.
- **Smaller steps when those do not fit.** `move`, `grip` and `wait`, with wrist tilt and
  move-until-touch, which a program can group into its own routines.
- **Loops and branches.** For "every block" and "if it is pink".

[skill_format.md](backend/reenact/runtime/skill_format.md) is the whole format.

## Code today, model later

- **Today an approved skill runs mostly as code.** The program does the routine steps.
- **A model is called at one point.** If a step fails and its retries run out, Reenact asks Claude to
  choose a recovery from a fixed list: retry, put it back and skip it, or stop and call a person. Claude
  cannot move the arm or change the program.
- **The skill is the part meant to last.** It records the intent, the things by role, the checks and what
  to do on failure. None of that depends on who carries a step out.
- **Steps are meant to move to the model.** A step moves once the model passes its checks as often as the
  code does, with the program kept as the fallback. That handover is not built yet.

[docs/architecture.md](docs/architecture.md#code-today-model-later) says more.

## Quick start

You need [uv](https://docs.astral.sh/uv/) and Node 26. On Linux, also run
`sudo apt-get install libegl1 libgl1 libosmesa6`.

```bash
git clone https://github.com/wangjohn/reenact-robotics && cd reenact-robotics
export ANTHROPIC_API_KEY=sk-ant-...   # optional: needed only to teach new skills
make dev                              # http://localhost:3000
```

Then create an account on the sign-in page. The confirmation code is printed in the terminal.

- **What `make dev` does.** It installs the Python and Node packages, fetches the UR5e arm model once,
  writes `.env.local`, and starts the backend (port 8000) and the frontend together.
- **Four examples come with it**, each taught from a real phone clip: a block tower, pink then blue into
  a bin, dominoes, and a smiley face.
- **Without an API key** you can play back how each example was taught, then run, shuffle and
  stress-test the skill.
- **With an API key** you can teach from those same clips or your own.

### Development

| To do this | Use |
| --- | --- |
| Run what CI runs (lint, tests, type check, build) before a pull request | `make check` |
| Change settings, the database tables or the recordings | [docs/development.md](docs/development.md) |
| Grade taught skills against goals a person wrote (live API, costs money, run by hand) | [evals/README.md](evals/README.md) |

## Deploy

Production is one Ubuntu server running Docker Compose. No GPU is needed.

- **Four containers.** Caddy (HTTPS), the Next.js app, the Python backend and Postgres.
- **Secrets are in the repo, encrypted.** `deploy/secrets.enc.env`, with [sops](https://getsops.io) and
  [age](https://age-encryption.org).
- **Every merge to `main` deploys.** After CI passes, a GitHub Actions job decrypts the settings, copies
  the code to the server and runs `docker compose up -d --build --wait`.
- **Migrations run on start.** The backend applies database changes when it starts.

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
| [docs/design.md](docs/design.md) | The product and its screens |
| [skill_format.md](backend/reenact/runtime/skill_format.md) | Everything a skill's program and checks can say |
| [evals/README.md](evals/README.md) | How skills are graded |
| [AGENTS.md](AGENTS.md) | The rules the code must keep |
