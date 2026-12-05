# Reenact Robotics

Teach a simulated robot a task from a video: Claude watches, asks questions, tests in simulation and
writes a skill that then runs with no model in the loop. The backend (`backend/`, Python, FastAPI,
MuJoCo) holds the simulator, executor, agent loop and storage. The frontend (repository root,
Next.js) is three screens and a 3D viewer.

Read [README.md](README.md) for the code layout and how to run both servers, and
[docs/design.md](docs/design.md) for what the product is meant to be.

## Commands

- `make check` from the repository root runs everything CI runs. Run it before opening a pull request.
- `make check-backend` or `make check-frontend` runs one side.
- While iterating: `cd backend && uv run pytest -q tests/test_executor.py` for one test file, and
  `npm run typecheck` for the frontend.

## Done means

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

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
