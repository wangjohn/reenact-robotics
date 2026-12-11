<img src="public/brand/logo-full.svg" alt="Reenact Robotics" height="48">

# Reenact Robotics

**Teach a robot arm a task by showing it a video.** Reenact watches the video, rebuilds the table in
simulation, asks about anything unclear, and writes a skill: a short program and the goals that say
when it worked. It tests the skill in simulation, and a person approves it. Today an approved skill runs
mostly as code, and a model is called only when a step keeps failing. The skill is the part meant to
last: as models get more reliable they can run more of its steps, and the skill stays the same.

**Try it:** [reenactrobotics.com](https://reenactrobotics.com) (accounts are by invitation) ·
**Run it locally:** [Quick start](#quick-start) · **How it is built:** [Architecture](#architecture) ·
**How it is measured:** [Evals](#evals) · **Read more:** [Documentation](#documentation)

<img src="docs/images/review.webp" alt="The Review screen: a pen-to-tray skill in a simulated room, with its steps beside the arm">

## How it works

1. **Show.** Upload a phone video of a tabletop task and say what you want, such as "put the pen in the
   tray". Or start from an example clip.
2. **Reenact works.** It measures the table from the video, builds a matching scene, asks if something
   is unclear, writes the skill, and runs it in simulation until it passes. You can watch each step as it
   happens.
3. **Review.** Watch the run, then try to break it. When you are happy with it, approve the skill or
   download it as an [Agent Skills](https://agentskills.io) folder.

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

Reenact has only run in simulation. [docs/real-robot.md](docs/real-robot.md) says what a skill would need
to run on a real UR5e, and what is not built.

## Evals

The evals ask one question: when Reenact says a skill is ready, is it right? Each case is taught through
the real teaching loop with the live API, and the skill is graded against an answer a person wrote.
Reenact's own goals are never the score, because when it misreads a video it writes a wrong program and
goals that agree with it. The result to watch is the false pass: Reenact's goals hold and the person's
answer does not.

There are 32 cases in [`evals/cases/`](evals/cases), one folder each. Nine are real phone clips, twelve
are writing and drawing tasks given as a prompt and a desk with no video, and the rest are rendered
videos, a correction made from Review, and clips still to be filmed. No case's skill is ever used as an
example in the prompt. A case is graded in one of three ways:

- By code, against reference goals in the same format a skill uses: the tower has the right shape, all
  the pink blocks go in before any blue, every domino falls from one push.
- By a blind reader, for writing and drawing. The skill's ink is drawn as a plain picture of the sheet,
  and a model that is told nothing about the task types out what it reads and answers yes or no to a
  list of statements ([`reading.py`](evals/reading.py)).
- By a person, from the final picture, when neither of those fits.

Some cases pass only when Reenact does not produce a skill. Unrelated footage and pouring water should be
declined. Putting blocks into a soft envelope needs two hands, so a skill that comes out ready to approve
counts as a false pass.

A separate eval, [`check.py`](evals/check.py), measures the video check, the second opinion that compares
a test run with the teacher's video. It asks the same question several times about tables whose right
answer is known, and counts wrong answers and answers that disagree with each other.

Two results from live runs on December 10, 2026:

| What was tuned | Before | After |
| --- | --- | --- |
| Writing and drawing on paper, 15 cases | 12 of 15 sessions right | 28 of 30 |
| Video check, right tables called wrong | 28 of 95 answers | 0 of 85 |

The writing fixes were to the simulator and the drawing moves (ink, strokes for text and arcs), and none
of them names a case. The two misses after tuning were false passes on phone clips: a square whose last corner did
not close, fixed since, and a smiley whose outline was removed on the old video check's advice. The
video check's prompt was written from the same nine clips it was measured on, so its number is a best
case.

A live run costs a few dollars, so the evals run by hand and never in CI. CI runs the same grading code
against a scripted model ([`test_evals.py`](backend/tests/test_evals.py)), which tests the grader, not
the skills. [evals/README.md](evals/README.md) has the commands, the measures and the case format.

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
