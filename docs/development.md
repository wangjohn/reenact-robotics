# Development

The README's quick start is enough to run the app. This page covers the rest.

## Settings

`make dev` writes `.env.local` from `.env.example` on its first run, with a random `BETTER_AUTH_SECRET`
and `SIGNUP_ALLOWED=*`, so anyone on your machine can create an account. `.env.example` lists every
setting. Locally nothing else is needed: accounts go in a SQLite file, GitHub and Google buttons stay
hidden until their credentials are set, and emails (confirm, invite, reset) are printed to the
`make dev` log. For a deployment set `AUTH_DATABASE_URL` to Postgres and `RESEND_API_KEY` to send real
email.

Teaching needs `ANTHROPIC_API_KEY` in your shell (`REENACT_ROBOTICS_CLAUDE_API_KEY` also works). Without
an API key, everything except teaching works: open any of the nine example skills, run it, shuffle the scene,
replay saved runs, or run the stress test. `REENACT_MODEL` picks the model.

## Checks

`make check` runs everything CI runs. `make check-backend` or `make check-frontend` runs one side.
[AGENTS.md](../AGENTS.md) has the commands for a single test file and the rules a pull request must meet.

## Database changes

Changes to the tables are applied when the backend starts (the migrations in
`backend/reenact/migrations`). After changing a table in `backend/reenact/db.py`, run
`make migration m="what changed"`, read the file it writes, and commit it.

If your `backend/data/reenact.db` is from before migrations were added and the backend fails on it,
delete it once. The next start rebuilds it with the examples.

## Example videos and recordings

- Add an example video: put an `.mp4` in `examples/videos/` and a line in `videos.json`. It teaches
  through the real flow.
- Record a finished session from your database so it can be played back without an API key:

  ```bash
  cd backend && uv run python -m reenact.examples <session id> <name> "Title"
  ```

## Spend

`cd backend && uv run python -m reenact.spend` lists what each organization spent this month, and
`uv run python -m reenact.spend ORGANIZATION_ID DOLLARS` gives one its own monthly limit.

## Evals

[evals/README.md](../evals/README.md) teaches real cases with the live API and grades the skills against
answers a person wrote. Evals cost money, so they run by hand, never in CI.
