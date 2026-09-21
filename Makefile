# ott-chat — the single entry point. `make` lists what is here.
#
# Servant needs a deterministic gate (docs/ops/servant.md): `make lint` and `make test`.
# CI runs exactly `make ci`, so a green pull request means the same thing everywhere.

SHELL := /bin/bash
.DEFAULT_GOAL := help

# ─── help ───────────────────────────────────────────────────────────────────
.PHONY: help
help: ## show this
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) \
	  | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

# ─── setup ──────────────────────────────────────────────────────────────────
.PHONY: install
install: ## install dependencies (enables pnpm via corepack)
	@corepack enable pnpm
	pnpm install

# ─── local stack ────────────────────────────────────────────────────────────
.PHONY: dev-up
dev-up: ## start Supabase + LocalStack (dependencies only; the app runs on the host)
	supabase start
	docker compose up -d --wait
	@echo "→ Supabase Studio  http://127.0.0.1:54323"
	@echo "→ LocalStack       http://127.0.0.1:4566"

.PHONY: dev-down
dev-down: ## stop the local stack
	docker compose down
	supabase stop

.PHONY: dev
dev: dev-up ## start the local stack, then the app
	pnpm -r --parallel dev

# ─── database ───────────────────────────────────────────────────────────────
.PHONY: db-reset
db-reset: ## rebuild the local database from zero — the check CI runs on every PR (D-64)
	supabase db reset

.PHONY: db-new
db-new: ## scaffold a migration: make db-new NAME=chat_create_messages
	@test -n "$(NAME)" || { echo "NAME= is required, e.g. make db-new NAME=chat_create_messages"; exit 1; }
	supabase migration new $(NAME)

.PHONY: db-push-dev
db-push-dev: ## apply migrations to the cloud dev project
	supabase db push --linked

# ─── gate ───────────────────────────────────────────────────────────────────
.PHONY: lint
lint: ## types + eslint + formatting + the five architecture rules
	pnpm typecheck
	pnpm lint
	pnpm format:check
	pnpm lint:arch

.PHONY: format
format: ## rewrite files to the formatting rules
	pnpm format

.PHONY: test-unit
test-unit: ## use cases and kernel — no Docker, no AWS, no network
	pnpm test:unit

.PHONY: test-integration
test-integration: ## adapters against real Postgres and LocalStack (needs make dev-up)
	pnpm test:integration

.PHONY: test-e2e
test-e2e: ## Playwright against the local stack
	pnpm test:e2e

.PHONY: test
test: test-unit test-integration ## the tests a pull request must pass

.PHONY: ci
ci: lint test ## exactly what CI runs

# ─── housekeeping ───────────────────────────────────────────────────────────
.PHONY: clean
clean: ## remove build output
	rm -rf **/dist **/*.tsbuildinfo
