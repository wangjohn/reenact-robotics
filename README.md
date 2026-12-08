<img src="public/brand/logo-full.svg" alt="Reenact Robotics" height="48">

# Reenact Robotics

**Teach a robot arm a task by showing it a video.** Reenact watches the video, rebuilds the table in
simulation, asks about anything unclear, and writes a skill: a short program and the goals that say
when it worked. It tests the skill in simulation, and a person approves it. An approved skill runs
without a model in the loop.

**Try it:** [reenactrobotics.com](https://reenactrobotics.com) (accounts are by invitation) ·
**Run it locally:** [Quick start](#quick-start) · **How it is built:** [Architecture](#architecture)

<img src="docs/images/review.webp" alt="The Review screen: a pen-to-tray skill in a simulated room, with its steps beside the arm">

## How it works

1. **Show.** Upload a phone video of a tabletop task and say what you want, such as "put the pen in the tray".
2. **Reenact works.** Claude samples frames, measures where things sit, builds a matching scene, asks a
   question if the video is ambiguous, writes the skill, and runs it in simulation until it passes. Every
   step is visible as it happens.
3. **Review.** Watch the run, shuffle the table, stress-test it, drag a thing to correct the scene, or say
   what to change. Approve it, or download it as an [Agent Skills](https://agentskills.io) folder.

A skill is plain files you can read:

```
pen-to-tray/
  SKILL.md       the intent, in words
  program.json   the steps: pick "pen", place on "tray"
  checks.json    the goals: pen rests on tray
  scene.json     the table it was taught on
```

Things are named by role, never by coordinates, so a skill still works on a rearranged table. At run
time Claude is called only when a step keeps failing, and then it can only pick a recovery from a fixed
list.

## Quick start

You need [uv](https://docs.astral.sh/uv/) and Node 26 (on Linux, also `sudo apt-get install libegl1 libgl1 libosmesa6`).

```bash
git clone https://github.com/wangjohn/reenact-robotics && cd reenact-robotics
export ANTHROPIC_API_KEY=sk-ant-...   # optional: needed only to teach new skills
make dev                              # http://localhost:3000
```

`make dev` installs the Python and Node packages, fetches the UR5e arm model once, writes `.env.local`,
and starts the backend (port 8000) and the frontend together. Create an account on the sign-in page; the
confirmation code is printed in the terminal. Five example skills are ready to run, shuffle and
stress-test, with or without an API key.

Run `make check` before a pull request. It runs the same lint, tests, type check and build as CI.
[docs/development.md](docs/development.md) covers settings, migrations, recordings and evals.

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
  X -.->|"only after retries fail"| C
  P --> D[("Postgres or SQLite")]
```

| Part | Where | What it does |
| --- | --- | --- |
| Teaching loop | `backend/reenact/agent/` | Claude with tools to sample frames, measure the table, build the scene, ask the teacher, write the skill and run it. Each step is saved, so a session survives a restart. |
| Simulator | `backend/reenact/sim/` | A scene is a list of things kept as plain data and compiled to a MuJoCo model. Only `driver.py` moves the arm. |
| Executor | `backend/reenact/runtime/` | Runs a skill's steps and checks its goals. It calls Claude only to choose a recovery. |
| API and storage | `backend/reenact/api.py`, `service.py`, `db.py` | Scenes, skills, runs and sessions, each owned by an organization. Every run is saved and can be replayed. |
| Web app | `app/`, `components/`, `lib/` | Home, Skills, the three teaching screens (Teach, Working, Review), Settings. The browser simulates nothing. |
| Accounts | `lib/auth.ts`, `proxy.ts` | [Better Auth](https://better-auth.com) with organizations and invitations. The backend checks a short-lived token on every call. |

[docs/architecture.md](docs/architecture.md) has the details: the code layout, sign-in and organizations,
spend limits, and what the simulation does not do yet. [docs/design.md](docs/design.md) describes the
product, and [AGENTS.md](AGENTS.md) lists the rules the code must keep.
