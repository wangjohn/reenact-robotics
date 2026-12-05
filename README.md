# Reenact Robotics

Show a robot arm a video of a tabletop task. Claude watches it, builds a simulated scene to match
the table, and asks about anything unclear. Then it writes a **skill**: a folder with the intent, a
program, and the goals that say when it worked. Claude tests the skill in simulation, then a person
approves it.

An approved skill runs without a model. It calls Claude only when a step keeps failing, and then
Claude can only pick a recovery from a fixed list.

Five example scenes come with a hand-written skill each: put a pen in a tray, sort blocks by
colour, pack an eight-part kit, stack four blocks, and build a Jenga tower.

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
cp .env.example .env.local         # then set BETTER_AUTH_SECRET (openssl rand -base64 32)
npm run auth:migrate               # creates the account tables, once and after auth changes
npm run dev                        # http://localhost:3000, proxies /api to the backend
```

Without an API key, everything except teaching works. Open any of the five skills, run it, shuffle
the scene, replay saved runs, or run the stress test.

If you have an older `backend/data/reenact.db`, delete it. The schema changed, and the next start
rebuilds it with the examples.

To build the backend as a container: `docker build -f backend/Dockerfile -t reenact-backend .`

## Accounts and organizations

Sign-in is [Better Auth](https://better-auth.com), configured in `lib/auth.ts` and served by this app
at `/api/auth`. People sign up with GitHub, Google or email, get a personal organization, and can
create others and invite people from `/organization`. Accounts are by invitation: an address can
sign up only if it has a pending invitation or is listed in `SIGNUP_ALLOWED` (put your own address
there to create the first account, or `*` locally). `.env.example` lists every setting. Locally
nothing else is needed: accounts go in a SQLite file, GitHub and Google buttons stay hidden until
their credentials are set, and emails (confirm, invite, reset) are printed to the `npm run dev` log.
For a deployment set `AUTH_DATABASE_URL` to Postgres and `RESEND_API_KEY` to send real email.

Nothing is public except signing in. `proxy.ts` sends a signed-out visitor to `/sign-in`, and turns
the sign-in cookie into a 15-minute signed token on each backend call. The Python backend verifies
that token against the public keys at `/api/auth/jwks` on every route except `/api/health`.
`AUTH_JWKS_URL` says where it fetches the keys (default `http://127.0.0.1:3000/api/auth/jwks`);
`AUTH_DISABLED=1` turns the check off for using the backend alone on your own machine.

Every scene, skill, run and teaching session belongs to the organization that made it, and another
organization gets "not found" for it (`db.current_org`, checked in `service.get`). Each organization
gets its own copy of the five examples on its first visit. There are no spend limits yet.

## Check it

Run `make check` from the repository root before you open a pull request. It runs the same lint,
tests, type check and build as CI.

## Where things are

The backend runs the simulator ([MuJoCo](https://mujoco.org)). A scene is a list of things, kept as
plain data and compiled into a MuJoCo model. The browser simulates nothing. It draws the geometry
and poses that the backend sends. Every run is saved, so you can replay it or run it again from the
same start.

```
backend/reenact/
  sim/          scene, MuJoCo model, world state, and the driver (the only code that moves the arm)
  runtime/      skill format and the executor that runs a program
  agent/        the teaching loop, its tools, and the recovery call
  service.py    scenes, skills, runs
  db.py         storage (SQLite or Postgres)
  api.py        HTTP API
  viewer.py     scene data for the browser
backend/tests/  tests
app/, components/, lib/   the three screens, the 3D viewer, the API client
public/look/    room photo and textures (CC0, from Poly Haven)
examples/<name>/          five example skills, each with its scene.json. Loaded into an empty
                          database on first start
docs/           design draft, research and requirements
```

[AGENTS.md](AGENTS.md) lists the rules the code must keep.
[docs/design.md](docs/design.md) describes the product.

## Limits

- One arm, a tabletop, rigid things. It can pick up, set down, drop into a bin, stack, and turn a
  thing about the vertical. It cannot tilt, flip, push, pour, open drawers or lids, use tools,
  handle cloth, or use two hands.
- Movable things have contact physics. Grasping does not: it is an attachment, not friction, and
  only from straight above.
- Thing positions come from the simulator, not from a camera. A scene that Claude builds from a
  video is an estimate from still frames.
- A step marked `learned` is a normal placement with random error you set. No neural network runs.
  Its success rates say nothing about real models.
- The driver has the shape of a Model Hardware Standard driver. It does not use the standard.
- Claude sees sampled frames, not video.
- The teaching loop has not run against the live Claude API yet. A test runs the whole loop with
  scripted replies.
