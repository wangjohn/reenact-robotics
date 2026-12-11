# Deploying Reenact

One Ubuntu server runs everything with Docker Compose ([deploy/compose.yaml](../deploy/compose.yaml)):

- **caddy** answers on ports 80 and 443 and gets the HTTPS certificate by itself.
- **web** is the Next.js app. It also passes `/api` calls to the backend.
- **backend** is FastAPI and MuJoCo. It needs no GPU: physics runs on the CPU and the few pictures
  Claude looks at are drawn in software.
- **db** is Postgres. The app's tables and the account tables share one database.

Videos and the database live in Docker volumes (`reenact_data`, `reenact_db`), so they survive a deploy.
Every merge to `main` deploys: the `deploy` job in [ci.yml](../.github/workflows/ci.yml) waits for
the checks, copies the code to the server, and runs `docker compose up -d --build --wait`.

The server's settings and secrets are in `deploy/secrets.enc.env`, encrypted with
[sops](https://getsops.io) and [age](https://age-encryption.org). The names are readable and the
values are not. The deploy job decrypts the file and puts it on the server as `deploy/.env`. The key
is in two places only: your password manager and one GitHub secret.

## What you need

- A server: Ubuntu 24.04, 4 to 8 vCPUs, 8 to 16 GB of memory, 80 GB of disk. No GPU.
- A domain name, with two A records that point at the server's address: one for the name itself
  (`example.com`, which is what goes in `DOMAIN`) and one for `www`. The `www` address redirects.
- A Claude API key made only for this server, with a spend limit.
- A [Resend](https://resend.com) key with your domain verified, and
  GitHub and Google OAuth apps if you want those sign-in buttons.

## Set up the server, once

1. On your own machine, make a key that only the deploy uses, and add it to the server:

   ```bash
   ssh-keygen -t ed25519 -N '' -f reenact-deploy
   ssh-copy-id -i reenact-deploy.pub ubuntu@SERVER
   ```

   On DigitalOcean the login is `root`: add `reenact-deploy.pub` as an SSH key when you create the
   Droplet instead, and write `root@SERVER` wherever this guide says `ubuntu@SERVER`.

2. On the server, install Docker, open the firewall for SSH and the web, and make the folder:

   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER
   sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
   mkdir -p ~/reenact/deploy
   ```

3. On your own machine, make the key that locks the settings. Install the two tools and make the key
   in the folder where sops looks for it on a Mac:

   ```bash
   brew install sops age
   mkdir -p "$HOME/Library/Application Support/sops/age"
   age-keygen -o "$HOME/Library/Application Support/sops/age/keys.txt"    # prints "Public key: age1..."
   ```

   On Linux the folder is `~/.config/sops/age`. If the file already exists, keep it and print its
   public key with `age-keygen -y` followed by the file's path.

   Put the public key in [.sops.yaml](../.sops.yaml) in place of the `age1...` line. Save a copy of
   `keys.txt` in your password manager. Without it nobody can read the settings again.

4. Write the settings. This opens vim on a new file with a few sample lines:

   ```bash
   sops deploy/secrets.enc.env
   ```

   In vim, `:%d` clears the samples and `:r deploy/.env.example` reads in the list of settings. Fill
   in the values and `:wq`. sops encrypts every value as it saves. Commit `deploy/secrets.enc.env`
   and `.sops.yaml`.

5. In the GitHub repository, under Settings, Environments, make an environment named `production`
   and limit its deployment branches to `main`. Add the two secrets there, as environment secrets,
   so no other branch's workflow can read them. Add the two variables under Settings, Secrets and
   variables, Actions, as repository variables:

   | Kind     | Name                 | Value                                              |
   | -------- | -------------------- | -------------------------------------------------- |
   | Secret   | `DEPLOY_SSH_KEY`     | the contents of the `reenact-deploy` file          |
   | Secret   | `SOPS_AGE_KEY`       | the `AGE-SECRET-KEY-...` line from `keys.txt`      |
   | Variable | `DEPLOY_HOST`        | `ubuntu@SERVER`                                    |
   | Variable | `DEPLOY_KNOWN_HOSTS` | the output of `ssh-keyscan -t ed25519 SERVER`      |

   Write `SERVER` the same way in both variables: the IP address in both, or the name in both.

6. Merge something to `main`, or run the CI workflow by hand from the Actions tab. The first deploy
   builds both images and takes about five minutes. Then open `https://DOMAIN`.

For GitHub and Google sign-in, set each OAuth app's callback to
`https://DOMAIN/api/auth/callback/github` and `https://DOMAIN/api/auth/callback/google`.

## Day to day

Run these on the server in `~/reenact/deploy`.

- Logs: `docker compose logs -f backend` (or `web`, `caddy`, `db`).
- Change a setting: run `sops deploy/secrets.enc.env` on your own machine, edit, save, commit, and merge.
  The deploy writes the new values to the server. Do not edit `deploy/.env` on the server; the next
  deploy replaces it.
- Read the settings: `sops decrypt deploy/secrets.enc.env`.
- Spending: `docker compose exec backend uv run --no-dev --no-sync python -m reenact.spend` lists what each
  organization spent on Claude this month. Add `ORGANIZATION_ID DOLLARS` to give one its own monthly limit.
  `ORG_BUDGET_USD` and `SITE_BUDGET_USD` in the settings file change the usual limit and the limit for everyone.
- Knowing when something breaks: set `ALERT_EMAIL` in the settings file (it needs `RESEND_API_KEY`). The backend
  then emails that address when a request ends in a server error or a teaching session fails (at most one
  email every ten minutes), and once a day, at 15:00 UTC, a summary of the last 24 hours: new accounts,
  teaching sessions, runs, server errors, spending, and free disk.
  `docker compose exec backend uv run --no-dev --no-sync python -m reenact.monitor` prints the summary; add
  `send` to email it now. Server errors are kept in the `errors` table.
- Is the site up: the `Uptime` workflow asks the site every hour from GitHub. When it gets no answer it opens
  an issue assigned to the repository's owner, whom GitHub then emails, and closes it when the site is back.
- Back up the database: `docker compose exec -T db pg_dump -U reenact reenact > ~/backup.sql`. Keep files
  of your own outside `~/reenact`: a deploy deletes anything there that is not in the repository.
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
- To try the whole stack on your own machine, put `DOMAIN=localhost`, a `POSTGRES_PASSWORD`, and a
  `BETTER_AUTH_SECRET` in `deploy/.env` and run
  `docker compose up -d --build --wait` in `deploy/`. Caddy makes its own certificate, so the browser
  warns once.
