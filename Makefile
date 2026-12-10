# `make dev` runs the app. `make check` runs the checks CI runs, and `make smoke` the browser test. All need uv and Node 26.
.PHONY: dev check check-backend check-frontend smoke migration

# Installs whatever is missing, then starts the backend (port 8000) and the frontend
# (http://localhost:3000) together. Ctrl-C stops both.
dev:
	@command -v uv >/dev/null || { echo "uv is missing. Install it: curl -LsSf https://astral.sh/uv/install.sh | sh"; exit 1; }
	@command -v npm >/dev/null || { echo "Node is missing. Install Node 26: https://nodejs.org (or: brew install node)"; exit 1; }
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

# The least each backend package may be covered by the tests, in percent of lines. The frontend's
# minimums are in vitest.config.mts. Raise a number when you add tests; lower one only with a reason
# in the pull request.
COVERAGE_MINIMUMS = reenact/*.py:96 reenact/agent/*:95 reenact/runtime/*:96 reenact/sim/*:93

check-backend:
	cd backend && ./scripts/fetch_models.sh && uv run ruff check . && uv run pytest -q --cov=reenact --cov-report=
	@cd backend && for minimum in $(COVERAGE_MINIMUMS); do \
		uv run coverage report --include="$${minimum%:*}" --fail-under="$${minimum#*:}" | tail -1 | sed "s|^TOTAL|$${minimum%:*}|"; \
		uv run coverage report --include="$${minimum%:*}" --fail-under="$${minimum#*:}" >/dev/null \
			|| { echo "Coverage of $${minimum%:*} is below $${minimum#*:}%. See what is missed: cd backend && uv run coverage report -m"; exit 1; }; \
	done

check-frontend:
	npm run lint && npm run typecheck && npm test && npm run build

# Clicks through the real app in a browser (tests/smoke), on its own ports and an empty data folder.
# The first time, fetch the browser: npx playwright install chromium
smoke:
	cd backend && uv sync --quiet && ./scripts/fetch_models.sh
	npx playwright test

# After changing a table in backend/reenact/db.py: make migration m="what changed"
# Writes a file in backend/reenact/migrations/versions. Read it, then commit it. The backend applies it on start.
migration:
	@[ -n "$(m)" ] || { echo 'Say what changed: make migration m="add a column"'; exit 1; }
	cd backend && uv run python -c "import sys; from reenact import db; db.new_migration(sys.argv[1])" "$(m)"
