# Reenact Robotics

This repo teaches a simulated robot a task from a video: Claude watches, asks questions, tests in
simulation and writes code / skills that then run to perform that task. The backend (`backend/`,
Python, FastAPI, MuJoCo) holds the simulator, executor, agent loop and storage. The frontend
(repository root, Next.js) is three screens and a 3D viewer.

Read [README.md](README.md) for the code layout and how to run both servers, and
[docs/design.md](docs/design.md) for what the product is meant to be.

## Commands

- `make dev` from the repository root installs what is missing and runs both servers.
- `make check` from the repository root runs everything CI runs. Run it before opening a pull request.
- `make check-backend` or `make check-frontend` runs one side.
- While iterating: `cd backend && uv run pytest -q tests/test_executor.py` for one test file, and
  `npm run typecheck` for the frontend. `npx vitest run tests/proxy.test.ts` runs one frontend test file.
- Tests live in `backend/tests/` and `tests/`. `make check` fails when coverage drops below the minimums
  in the `Makefile` (backend packages) and `vitest.config.mts` (frontend files).

## PR checks needed to be ready to review

- `make check` passes.
- New behaviour has a test.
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

## How to test here

- Test what a user or caller would notice. A test should fail when something that matters breaks, and
  keep passing when code is only rearranged.
- Prefer one test through the real path (the API, the simulator, the sign-in database) over many small
  ones. Fake only what cannot run in a test, such as Claude's replies.
- Every bug fix gets a test. New behaviour gets one test for the main path and one for each failure a
  user could hit. No tests for wording variants or for what the type checker already rules out.
- Never write a test to reach a number. The coverage minimums are a floor a few points under the current
  figure: if new code is not worth testing, lower the minimum in the pull request and say why.
- Keep `make check` fast. If the tests pass about three minutes, delete or merge some.
