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
  examples.py   example skills, example videos and recorded sessions
  api.py        HTTP API
  viewer.py     scene data for the browser
backend/tests/  backend tests
app/, components/, lib/   Home, Skills and the three teaching screens; the 3D viewer; the API client
tests/          frontend tests
public/look/    room photo and textures (CC0, from Poly Haven)
examples/<name>/          five example skills, each with its scene.json. Loaded for each organization
                          on its first visit
examples/videos/          example videos to teach from, listed in videos.json
examples/recordings/      finished teaching sessions to play back
evals/          teaches real cases with the live API and grades the skills (see evals/README.md)
deploy/         Docker Compose, Caddyfile and the encrypted settings (see deploy.md)
docs/           design draft, research and requirements, deploy guide
```

## Accounts and organizations

Sign-in is [Better Auth](https://better-auth.com), configured in `lib/auth.ts` and served by this app
at `/api/auth`. People sign up with GitHub, Google or email, get a personal organization, and can
invite people to it from Settings (`/settings`). Accounts are by invitation: an address can
sign up only if it has a pending invitation or is listed in `SIGNUP_ALLOWED` (put your own address
there to create the first account, or `*` locally), or brings an access code from `SIGNUP_CODES`. A code is
typed when creating an account or comes in a link, `/sign-in?code=CODE`. The page keeps it in a cookie
that the sign-up check reads, so a code works for GitHub and Google sign-ups too. Reviewers get one.

Only the homepage (`app/welcome`, shown at `/` to a signed-out visitor) and signing in are public.
`proxy.ts` sends a signed-out visitor to `/sign-in` from every other page, and turns
the sign-in cookie into a 15-minute signed token on each backend call. The Python backend verifies
that token against the public keys at `/api/auth/jwks` on every route except `/api/health`.
`AUTH_JWKS_URL` says where it fetches the keys (default `http://127.0.0.1:3000/api/auth/jwks`);
`AUTH_DISABLED=1` turns the check off for using the backend alone on your own machine.

Every scene, skill, run and teaching session belongs to the organization that made it, and another
organization gets "not found" for it (`db.current_org`, checked in `service.get`). Each organization
gets its own copy of the five examples on its first visit, and of each recorded session.

## Examples and recordings

Two things let someone see Reenact work without filming (`backend/reenact/examples.py`):
example videos in `examples/videos/`, which teach through the real flow, and recorded sessions in
`examples/recordings/`, which the progress page plays back in about a minute
(`/working?session=<id>&play=1`). [development.md](development.md) says how to add either.

## Spend limits

Each call to Claude is priced and saved (`backend/reenact/spend.py`). An organization may spend
`ORG_BUDGET_USD` a month (default 10) and everyone together `SITE_BUDGET_USD` (default 150); past either,
new teaching is refused until the 1st and runs fall back to the fixed recovery policy. A session that
has already started may finish, up to $1 over (`spend.GRACE`). Settings shows an organization its usage.

## Why one backend process

The backend keeps runs in progress in memory and uses a process lock in place of row locks, so it runs
as one process. Teaching sessions hold a lease, so after a restart the new backend picks a session up
from its last finished step. A simulation run in progress stops.

## Limits

- One arm, a tabletop, rigid things. It can pick up, set down, drop into a bin, stack, and turn a
  thing about the vertical. It cannot tilt, flip, push, pour, open drawers or lids, use tools,
  handle cloth, or use two hands.
- Movable things have contact physics. Grasping does not: it is an attachment, not friction, and
  only from straight above.
- Thing positions come from the simulator, not from a camera. A scene that Claude builds from a
  video is an estimate from still frames and a measurement of the table.
- A step marked `learned` is a normal placement with random error you set. No neural network runs.
  Its success rates say nothing about real models.
- The driver has the shape of a Model Hardware Standard driver. It does not use the standard.
- Claude sees sampled frames, not video.
