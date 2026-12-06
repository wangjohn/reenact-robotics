# Deploying Reenact

One Ubuntu server runs everything with Docker Compose ([deploy/compose.yaml](../deploy/compose.yaml)):

- **caddy** answers on ports 80 and 443 and gets the HTTPS certificate by itself.
- **web** is the Next.js app. It also passes `/api` calls to the backend.
- **backend** is FastAPI and MuJoCo. It needs no GPU: physics runs on the CPU and the few pictures
  Claude looks at are drawn in software.
- **db** is Postgres. The app's tables and the account tables share one database.

Videos and the database live in Docker volumes (`reenact_data`, `reenact_db`), so they survive a deploy.
Every merge to `main` deploys: the `deploy` job in [ci.yml](../.github/workflows/ci.yml) waits for
the checks, copies the code to the server and runs `docker compose up -d --build --wait`.

## What you need

- A server: Ubuntu 24.04, 4 to 8 vCPUs, 8 to 16 GB of memory, 80 GB of disk. No GPU.
- A domain name, with an A record that points at the server's address.
- An Anthropic API key made only for this server, with a spend limit.
- A [Resend](https://resend.com) key with your domain verified, and
  GitHub and Google OAuth apps if you want those sign-in buttons.

## Set up the server, once

1. On your own machine, make a key that only the deploy uses, and add it to the server:

   ```bash
   ssh-keygen -t ed25519 -N '' -f reenact-deploy
   ssh-copy-id -i reenact-deploy.pub ubuntu@SERVER
   ```

2. On the server, install Docker, open the firewall for SSH and the web, and make the folder:

   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER
   sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
   mkdir -p ~/reenact/deploy
   ```

3. On the server, write `~/reenact/deploy/.env`. Copy [deploy/.env.example](../deploy/.env.example)
   and fill it in. Then `chmod 600 ~/reenact/deploy/.env`.

4. In the GitHub repository, under Settings, Secrets and variables, Actions, add:

   | Kind     | Name                 | Value                                         |
   | -------- | -------------------- | --------------------------------------------- |
   | Secret   | `DEPLOY_SSH_KEY`     | the contents of the `reenact-deploy` file     |
   | Variable | `DEPLOY_HOST`        | `ubuntu@SERVER`                               |
   | Variable | `DEPLOY_KNOWN_HOSTS` | the output of `ssh-keyscan -t ed25519 SERVER` |

   Write `SERVER` the same way in both variables: the IP address in both, or the name in both.

5. Merge something to `main`, or run the CI workflow by hand from the Actions tab. The first deploy
   builds both images and takes about five minutes. Then open `https://DOMAIN`.

For GitHub and Google sign-in, set each OAuth app's callback to
`https://DOMAIN/api/auth/callback/github` and `https://DOMAIN/api/auth/callback/google`.

## Day to day

Run these on the server in `~/reenact/deploy`.

- Logs: `docker compose logs -f backend` (or `web`, `caddy`, `db`).
- Spending: `docker compose exec backend uv run --no-dev --no-sync python -m reenact.spend` lists what each
  organization spent on Claude this month. Add `ORGANIZATION_ID DOLLARS` to give one its own monthly limit.
  `ORG_BUDGET_USD` and `SITE_BUDGET_USD` in `deploy/.env` change the usual limit and the limit for everyone.
- After changing `.env`: `docker compose up -d`.
- Back up the database: `docker compose exec -T db pg_dump -U reenact reenact > ~/backup.sql`. Keep files
  of your own outside `~/reenact`: a deploy deletes anything there that is not in the repository,
  except `deploy/.env`.
- Roll back: revert the commit on `main`. The deploy runs again.
- A new major version of Postgres (the number in `image: postgres:19`) cannot read the old one's
  files. Back up first, then `docker compose down`, `docker volume rm reenact_db`, deploy, and load
  the backup: `docker compose exec -T db psql -U reenact reenact < ~/backup.sql`.

## Things to know

- A deploy restarts the backend. A simulation run in progress stops. A teaching session carries on: the new backend picks it up from its last finished step.
- Changes to the tables are applied when the backend starts (the migrations in
  `backend/reenact/migrations`), so a deploy needs no extra step and keeps the data.
- Keep `BETTER_AUTH_SECRET` the same once people have signed in. If you change it, everyone is signed
  out and backend calls fail until you empty the old signing keys:
  `docker compose exec db psql -U reenact -c 'delete from jwks'`.
- A video can be up to 200 MB. Caddy refuses anything bigger.
- The backend keeps open scenes in memory, so it runs as one process. For more people at once, pick a
  bigger server before trying more copies.
- To try the whole stack on your own machine, put `DOMAIN=localhost` in `deploy/.env` and run
  `docker compose up -d --build --wait` in `deploy/`. Caddy makes its own certificate, so the browser
  warns once.
