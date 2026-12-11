# Architecture

The README has the overview. This page has the details.

The backend runs the simulator ([MuJoCo](https://mujoco.org)). A scene is a list of things, kept as
plain data and compiled into a MuJoCo model. The browser simulates nothing. It draws the geometry
and poses that the backend sends. Every run is saved, so you can replay it or run it again from the
same start.

## Where things are

```
backend/reenact/
  sim/          scene, MuJoCo model, world state, and the driver (the only code that moves the arm)
  runtime/      skill format and the executor that runs a program
  agent/        the teaching loop, its tools, and the recovery call
  service.py    scenes, skills, runs
  db.py         storage (SQLite or Postgres)
  migrations/   one file per change to the tables, applied on start
  spend.py      what each call to Claude cost, and the monthly limits
  examples.py   example videos and recorded sessions
  monitor.py    error emails, the daily summary, and the uptime check
  api.py        HTTP API
  viewer.py     scene data for the browser
backend/tests/  backend tests
app/, components/, lib/   Home, Skills, and the three teaching screens; the 3D viewer; the API client
tests/          frontend tests
public/look/    room photo and textures (CC0, from Poly Haven)
examples/<name>/          hand-written example skills, each with its scene.json. Tests and evals use
                          them; the app does not show them
examples/videos/          example videos to teach from, listed in videos.json
examples/recordings/      finished teaching sessions to play back, with the skills they taught
evals/          teaches real cases with the live API and grades the skills (see evals/README.md)
deploy/         Docker Compose, Caddyfile, and the encrypted settings (see deploy.md)
docs/           design draft, development and deploy guides, the path to a real arm
```

## Accounts and organizations

Sign-in is [Better Auth](https://better-auth.com), configured in `lib/auth.ts` and served by this app
at `/api/auth`. People sign up with GitHub, Google, or email, get a personal organization, and can
invite people to it from Settings (`/settings`). Accounts are by invitation: an address can
sign up only if it has a pending invitation or is listed in `SIGNUP_ALLOWED` (put your own address
there to create the first account, or `*` locally), or arrives by a join link, `/join/CODE`, with a code from `SIGNUP_CODES`.
The link keeps the code in a cookie that the sign-up check reads, so it works for GitHub and Google
sign-ups too. Reviewers get one.

Only the homepage (`app/welcome`, shown at `/` to a signed-out visitor) and signing in are public.
`proxy.ts` sends a signed-out visitor to `/sign-in` from every other page, and turns
the sign-in cookie into a 15-minute signed token on each backend call. The Python backend verifies
that token against the public keys at `/api/auth/jwks` on every route except `/api/health`.
`AUTH_JWKS_URL` says where it fetches the keys (default `http://127.0.0.1:3000/api/auth/jwks`);
`AUTH_DISABLED=1` turns the check off for using the backend alone on your own machine.

Every scene, skill, run, and teaching session belongs to the organization that made it, and another
organization gets "not found" for it (`db.current_org`, checked in `service.get`). Each organization
gets its own copy of each recorded session, with the skill it taught, on its first visit.

## Examples and recordings

Two things let someone see Reenact work without filming (`backend/reenact/examples.py`):
example videos in `examples/videos/`, which teach through the real flow, and recorded sessions in
`examples/recordings/`, which the progress page plays back in about a minute
(`/sessions/<id>?play=1`). [development.md](development.md) says how to add either.

## Spend limits

Each call to Claude is priced and saved (`backend/reenact/spend.py`). An organization may spend
`ORG_BUDGET_USD` a month (default 10) and everyone together `SITE_BUDGET_USD` (default 150); past either,
new teaching is refused until the 1st and runs fall back to the fixed recovery policy. A session that
has already started may finish, up to $1 over (`spend.GRACE`). Settings shows an organization its usage.

One session may work for `SESSION_MINUTES` (10, not counting the wait for an answer) and spend
`SESSION_DOLLARS` (2), both in `agent/loop.py`. A session that ends, or is cut short, without a passing
test run of the skill it wrote ends as `failed` with the reason, never as ready.

Passing its own goals is not enough, because Reenact wrote those goals. A separate check compares the
scene with the start of the video, and the last test run with the change the video shows. It is asked
three times and the majority decides (`judge` in `agent/loop.py`). A session whose last run passes but
does not make the change the video shows also ends as `failed`. [evals/README.md](../evals/README.md#the-video-check)
says how the check itself is measured.

## Code today, model later

Today an approved skill runs mostly as code. The program does the routine steps, and a model is called at
one point: if a step fails and its retries run out, Reenact asks Claude to choose a recovery from a fixed
list (retry, put it back and skip it, or stop and call a person). Claude cannot move the arm or change the
program.

That split is where the build stands, not where it is meant to stay. A skill records what the task is: the
intent, the things by role, the checks that say it worked, and what to do when it did not. None of that
depends on who carries a step out. The plan is for steps to move from the program to the model as models
get reliable, with the program kept as the fallback and the skill's checks deciding when: a step moves once
the model passes its checks as often as the code does. That handover is not built yet.

## Why one backend process

The backend keeps runs in progress in memory and uses a process lock in place of row locks, so it runs
as one process. Teaching sessions hold a lease, so after a restart the new backend picks a session up
from its last finished step. A simulation run in progress stops.

## Limits

- One arm, a tabletop, rigid things. It can pick up, set down, drop into a bin, stack, turn a thing,
  stand it on end, tilt it with the wrist, push, and draw or write with a pen. It cannot pour, open drawers or
  lids, handle cloth, or use two hands.
- Movable things have contact physics, and the fingers must close on a thing to hold it. Once closed,
  the hold is rigid: an attachment, not friction, so nothing slips in the grip.
- Thing positions come from the simulator, not from a camera. A scene that Claude builds from a
  video is an estimate from still frames and a measurement of the table.
- A step marked `learned` is a normal placement with random error you set. No neural network runs.
  Its success rates say nothing about real models.
- The driver has the shape of a Model Hardware Standard driver. It does not use the standard.
- Claude sees sampled frames, not video.
- A run is mostly code. The only call to a model during a run is the choice of a recovery after a step's
  retries run out. Handing whole steps to the model, with the skill's checks deciding when, is the
  direction and is not built.
