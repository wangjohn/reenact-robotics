# The checks CI runs. Run `make check` before opening a pull request.
# Needs uv and Node 22; run `npm ci` once first.
.PHONY: check check-backend check-frontend

check: check-backend check-frontend

check-backend:
	cd backend && ./scripts/fetch_models.sh && uv run ruff check . && uv run pytest -q

check-frontend:
	npm run lint && npm run typecheck && npm run build
