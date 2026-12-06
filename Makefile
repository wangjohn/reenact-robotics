# `make dev` runs the app. `make check` runs the checks CI runs. Both need uv and Node 22.
.PHONY: dev check check-backend check-frontend migration

# Installs whatever is missing, then starts the backend (port 8000) and the frontend
# (http://localhost:3000) together. Ctrl-C stops both.
dev:
	@command -v uv >/dev/null || { echo "uv is missing. Install it: curl -LsSf https://astral.sh/uv/install.sh | sh"; exit 1; }
	@command -v npm >/dev/null || { echo "Node is missing. Install Node 22: https://nodejs.org (or: brew install node@22)"; exit 1; }
	@[ "$$(uname)" != Linux ] || ldconfig -p | grep -q libEGL.so.1 || { echo "MuJoCo needs GL libraries: sudo apt-get install libegl1 libgl1 libosmesa6"; exit 1; }
	@cd backend && uv sync --quiet && ./scripts/fetch_models.sh
	@npm install --no-audit --no-fund --loglevel=error
	@[ -f .env.local ] || { sed -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$$(openssl rand -hex 32)|" -e 's|^SIGNUP_ALLOWED=.*|SIGNUP_ALLOWED=*|' .env.example > .env.local; \
		echo "Wrote .env.local. On this machine anyone can create an account, and emails are printed here instead of sent."; }
	@npm run --silent auth:migrate
	@[ -n "$$ANTHROPIC_API_KEY" ] || [ -z "$$REENACT_ROBOTICS_CLAUDE_API_KEY" ] || export ANTHROPIC_API_KEY="$$REENACT_ROBOTICS_CLAUDE_API_KEY"; \
	[ -n "$$ANTHROPIC_API_KEY" ] || echo "No ANTHROPIC_API_KEY set: everything works except teaching."; \
	(cd backend && exec uv run uvicorn reenact.api:app --reload --port 8000) & \
	trap "kill $$!" EXIT; \
	npm run dev

check: check-backend check-frontend

check-backend:
	cd backend && ./scripts/fetch_models.sh && uv run ruff check . && uv run pytest -q

check-frontend:
	npm run lint && npm run typecheck && npm run build

# After changing a table in backend/reenact/db.py: make migration m="what changed"
# Writes a file in backend/reenact/migrations/versions. Read it, then commit it. The backend applies it on start.
migration:
	@[ -n "$(m)" ] || { echo 'Say what changed: make migration m="add a column"'; exit 1; }
	cd backend && uv run python -c "import sys; from reenact import db; db.new_migration(sys.argv[1])" "$(m)"
