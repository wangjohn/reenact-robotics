# Reenact Robotics

This repo teaches a simulated robot a task from a video: Claude watches, asks questions, tests in
simulation, and writes code / skills that then run to perform that task. The backend (`backend/`,
Python, FastAPI, MuJoCo) holds the simulator, executor, agent loop, and storage. The frontend
(repository root, Next.js) is the pages (Home, Skills, Teach, Working, Review, Settings) and a 3D viewer.

Read [README.md](README.md) for how to run both servers, [docs/architecture.md](docs/architecture.md) for
the code layout, and
[docs/design.md](docs/design.md) for what the product is meant to be.

## Commands

- `make dev` from the repository root installs what is missing and runs both servers.
- `make check` from the repository root runs everything CI runs. Run it before opening a pull request.
- `make check-backend` or `make check-frontend` runs one side.
- `make smoke` clicks through the real app in a browser (`tests/smoke`). CI runs it too. Run it after changing a page or a link.
- While iterating: `cd backend && uv run pytest -q tests/test_executor.py` for one test file, and
  `npm run typecheck` for the frontend. `npx vitest run tests/proxy.test.ts` runs one frontend test file.
- Tests live in `backend/tests/` and `tests/`. `make check` fails when coverage drops below the minimums
  in the `Makefile` (backend packages) and `vitest.config.mts` (frontend files).

## PR checks needed to be ready to review

- `make check` passes.
- New behavior has a test.
- A change to a table in `backend/reenact/db.py` comes with a migration: `make migration m="what changed"`.
- The pull request says what changed, what was run, and anything that was not tested.

## Rules that must hold

- Only `backend/reenact/sim/driver.py` moves the arm.
- The executor calls Claude only through the recover callback, and only after a step's retries are spent.
- The browser simulates nothing. It draws the geometry and poses the backend sends.

## How to write code here

- Prefer less code. Delete before adding.
- Keep it simple enough to understand in one read.
- Keep pull requests small.
- Add a dependency or a new abstraction only with a stated reason.
- Build screens from `components/ui.tsx`. Never a raw `<select>`: use `Select` (lint enforces it).
- A page keeps its state after you leave it (Next.js hides it instead of removing it). Give a page with an id in its address `key={id}`, and empty a form once it is sent.

## Testing best practices

- Test what a user would notice, not how the code is arranged.
- Prefer one test through the real path over many small ones. Fake only Claude's replies.
- Never write a test to reach a number. Lower the coverage minimum in the pull request and say why.
- Test performance is important, so try to keep `make check` fast.
