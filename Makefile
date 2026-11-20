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
install: ## install dependencies and wire up the git hooks
	@corepack enable pnpm
	pnpm install --frozen-lockfile
	@git config core.hooksPath .githooks
	@echo "→ git hooks enabled (.githooks/pre-push runs lint + unit tests)"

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
env-local: ## write .env and clients/web/.env.local from the running stack (never overwrites)
	./scripts/write-local-env.sh

# Each app on its own, in its own terminal, so one being killed does not take
# the other down (`pnpm -r --parallel` stops the whole group on the first
# failure). Ports are overridable: make dev-api API_PORT=3200, then
# make dev-web WEB_PORT=5273 API_PORT=3200. 5173 is the port supabase/config.toml
# allows as a redirect; password sign-in works on any port.
API_PORT ?= 3000
WEB_PORT ?= 5173
ADMIN_PORT ?= 5174

.PHONY: dev-api dev-web dev-admin
dev-api: ## run only the API (tools/dev-server) on API_PORT (default 3000)
	PORT=$(API_PORT) pnpm dev

dev-web: ## run only the web app on WEB_PORT (default 5173), proxying /api to API_PORT
	cd clients/web && VITE_PORT=$(WEB_PORT) VITE_API_TARGET=http://127.0.0.1:$(API_PORT) pnpm dev

dev-admin: ## run only the admin app on ADMIN_PORT (default 5174), proxying /api to API_PORT
	cd clients/admin && VITE_PORT=$(ADMIN_PORT) VITE_API_TARGET=http://127.0.0.1:$(API_PORT) pnpm dev

dev: dev-up env-local ## start the local stack, then the app
	# --include-workspace-root, or the API never starts: `pnpm -r` skips the root
	# package, and the dev-server's script lives there.
	pnpm -r --parallel --include-workspace-root dev

# ─── database ───────────────────────────────────────────────────────────────
# Every schema's migrations live with the code that owns it (D-129):
#   platform/db/migrations                 Supabase: public.processed_events, extensions
#   services/identity/db/migrations        Supabase (until cognito-migration.md C3)
#   services/chat/db/migrations            Neon ott-chat         (local: neon-chat)
#   services/analytics/db/migrations       Neon ott-analytics    (local: neon-analytics)
#   services/notification/db/migrations    Neon ott-notification (local: neon-notification)  (D-184)
#   services/ai/db/migrations              Neon ott-ai           (local: neon-ai)            (D-184)
# `supabase start` still runs locally — for Auth and the Postgres platform and identity
# live in — but it no longer owns any migration or seed.
DB_OWNERS := platform identity notification chat analytics ai
# The local stand-ins for the Neon projects (docker-compose.yml): one per service that left Supabase.
NEON_SERVICES := neon-chat neon-analytics neon-notification neon-ai
NEON_VOLUMES := $(addprefix ott-chat_,$(NEON_SERVICES))

.PHONY: db-reset db-migrate db-migrate-cloud db-seed db-new
db-reset: ## rebuild every local database from zero, migrate and seed it — the check CI runs on every PR (D-64)
	supabase db reset
	docker compose rm -sfv neon-pooler $(NEON_SERVICES)
	docker volume rm -f $(NEON_VOLUMES)
	docker compose up -d --wait $(NEON_SERVICES) neon-pooler
	@$(MAKE) --no-print-directory db-migrate
	@$(MAKE) --no-print-directory db-seed

db-migrate: ## apply every owner's new migrations to the local databases
	@for s in $(DB_OWNERS); do ./scripts/service-migrate.sh $$s local || exit 1; done

db-migrate-cloud: ## apply every owner's new migrations to dev (AWS_PROFILE required)
	@for s in $(DB_OWNERS); do ./scripts/service-migrate.sh $$s cloud || exit 1; done

db-seed: ## the local demo data: identity's people (Supabase), then chat's conversations (chat's database)
	psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -q -v ON_ERROR_STOP=1 -f services/identity/db/seed.sql
	psql postgresql://chat_owner:local@127.0.0.1:54432/chat -q -v ON_ERROR_STOP=1 -f services/chat/db/seed.sql

db-new: ## scaffold a migration: make db-new SVC=chat NAME=create_pins
	@test -n "$(SVC)" -a -n "$(NAME)" || { echo "usage: make db-new SVC=<$(DB_OWNERS)> NAME=what_it_does" >&2; exit 1; }
	@dir=$$( [ "$(SVC)" = platform ] && echo platform/db/migrations || echo services/$(SVC)/db/migrations ); \
	  test -d $$dir || { echo "no $$dir" >&2; exit 1; }; \
	  f=$$dir/$$(date -u +%Y%m%d%H%M%S)_$(SVC)_$(NAME).sql; touch $$f; echo "→ $$f"

.PHONY: db-pull

db-branch: ## a private database for one branch or Task: make db-branch NAME=t2-chat-store
	./scripts/db-branch.sh $(NAME)

# A gate run that cannot be disturbed by, and cannot disturb, anything else
# working in this repository — a detached worktree at origin/main plus its own
# database. Use it when a second session or a Servant task is active here.
#
# Without it, every result is suspect: a `make ci-full` run alongside another
# session produced five unit failures (files mid-edit), 113 integration
# failures (its `supabase db reset` racing the other run) and a prettier
# ENOENT on `__probe.ts` (the other session's `lint-arch-verify` creating and
# deleting it). None of the three was a defect.
.PHONY: verify-clean
verify-clean: ## run the gate isolated: own worktree at origin/main, own database
	./scripts/verify-clean.sh

db-branch-drop: ## remove one: make db-branch-drop NAME=t2-chat-store
	./scripts/db-branch-drop.sh $(NAME)

.PHONY: identity-superadmin
identity-superadmin: ## make a superadmin, local only (D-161): make identity-superadmin [EMAIL=an@example.com]
	./scripts/identity-superadmin.sh $(EMAIL)

.PHONY: neon-check neon-check-cloud
neon-check: ## the per-service databases, local stand-ins (docker compose): direct, pooled, app driver, isolation
	./scripts/neon-check.sh

neon-check-cloud: ## the same checks against the Neon projects (AWS_PROFILE required)
	./scripts/neon-check.sh cloud

.PHONY: neon-schema-diff
neon-schema-diff: ## a service being moved: its schema is the same in both databases (none is, today)
	./scripts/neon-schema-diff.sh

# ─── gate ───────────────────────────────────────────────────────────────────
.PHONY: lint
lint: ## types + eslint + formatting + the five architecture rules + file guard + deploy-matrix guard
	pnpm typecheck
	pnpm lint
	pnpm format:check
	pnpm lint:arch
	pnpm guard:files
	pnpm guard:deploy-matrix

.PHONY: supply-chain
supply-chain: ## webshell/stray-executable guard + prod audit (high/critical) + gitleaks over all history
	pnpm guard:files
	pnpm audit:prod
	pnpm secrets:scan

.PHONY: lint-arch-verify
lint-arch-verify: ## prove the five architecture rules still fire (run after ANY module-resolution change)
	@scripts/verify-arch-rules.sh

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

# `DATABASE_URL` is exported because the groups and stats specs read Postgres
# directly with `psql` to check what the API actually wrote. Their URL used to
# be hardcoded to the local stack's shared `postgres` database while their HTTP
# went to whatever `PLAYWRIGHT_BASE_URL` names — so on a worktree with its own
# database they asserted about one database and wrote to another, and reached
# into a database another checkout may be live against (T24). The suite now
# takes it from here; `tests/e2e/qa/groups-support.ts` guards it and falls back
# to reading `.env` itself if this target is bypassed.
.PHONY: test-e2e-qa
test-e2e-qa: ## the evaluator suite (tests/e2e/qa) against the local stack; live-push checks fail by design
	set -a; [ -f .env ] && . ./.env; set +a; \
	E2E_QA=1 DATABASE_URL="$$DATABASE_URL" pnpm exec playwright test tests/e2e/qa

# The `@smoke` subset against a deployed environment — the mechanism
# playwright.config.ts was built for (ADR-005, D-89): one suite, a different
# baseURL, no second tool.
#
# This is the only check that exercises the **browser's** view of the deployed
# system. It found a defect no other gate could: every client-side route
# answered S3's `AccessDenied` XML, because CloudFront had no error mapping and
# a private bucket returns 403 for a missing key. In-app navigation never hits
# that path, so a typed URL, a bookmark or a refresh mid-route was broken from
# release #1 until it was found by running this.
#
# `PLAYWRIGHT_BASE_URL` is resolved here and the target **fails** if it cannot
# be. The first version substituted a `terraform output` inline, and without
# AWS credentials that produced an empty string — which `playwright.config.ts`
# then replaced with its `localhost:5173` default. A smoke test silently
# pointed at a dev server that was not running, and reported the deployed
# stack as broken. Deriving the URL and asserting it is the whole difference.
.PHONY: test-e2e-dev
test-e2e-dev: ## the @smoke e2e against the deployed dev stack (needs AWS_PROFILE)
	@url="$${PLAYWRIGHT_BASE_URL:-}"; \
	if [ -z "$$url" ]; then \
		host=$$(terraform -chdir=terraform/live/dev output -raw cloudfront_domain_name 2>/dev/null); \
		[ -n "$$host" ] || { echo "cannot resolve the dev URL — set AWS_PROFILE, or pass PLAYWRIGHT_BASE_URL=https://…" >&2; exit 1; }; \
		url="https://$$host"; \
	fi; \
	echo "── @smoke against $$url ──"; \
	PLAYWRIGHT_BASE_URL="$$url" pnpm test:e2e --grep @smoke

.PHONY: test
test: test-unit test-integration ## the tests a pull request must pass

.PHONY: ci
ci: lint test ## the gate a pull request must pass (needs the stack up)

# GitHub Actions is unavailable (billing), so this is the pipeline. It does what
# .github/workflows/ci.yml would have done, including rebuilding the database from
# zero — the only check that catches a migration ordering mistake (D-64).
.PHONY: ci-full
ci-full: ## the whole pipeline locally: stack up, database from zero, every test
	@echo "── 1/5  dependencies ──────────────────────────────────────────"
	@$(MAKE) --no-print-directory dev-up
	@echo "── 2/5  database from zero ────────────────────────────────────"
	@$(MAKE) --no-print-directory db-reset
	@$(MAKE) --no-print-directory neon-schema-diff
	@echo "── 3/5  lint · types · formatting · architecture rules ────────"
	@$(MAKE) --no-print-directory lint
	@echo "── 4/5  unit ─────────────────────────────────────────────────"
	@$(MAKE) --no-print-directory test-unit
	@echo "── 5/5  integration ──────────────────────────────────────────"
	@$(MAKE) --no-print-directory test-integration
	@echo "── +    supply chain ─────────────────────────────────────────"
	@$(MAKE) --no-print-directory supply-chain
	@echo ""
	@echo "✅ ci-full passed — this is what the pipeline would have run"

.PHONY: hooks
hooks: ## enable the git hooks in this clone (also done by make install)
	@git config core.hooksPath .githooks
	@echo "→ core.hooksPath = .githooks"

# ─── housekeeping ───────────────────────────────────────────────────────────
.PHONY: clean
api-dev: ## sign in to the dev stack and call it — prints the URL and a token (AWS_PROFILE required)
	./scripts/api-dev.sh $(PATH_SUFFIX)

deploy-service: ## ship, smoke and watch one function; rolls back on failure: make deploy-service SERVICE=chat [ENTRYPOINT=ws] [FLAGS=--no-wait]
	./scripts/deploy-service.sh $(SERVICE) dev $(or $(ENTRYPOINT),http) $(FLAGS)

deploy-web: ## build the web app and put it behind CloudFront (AWS_PROFILE required)
	./scripts/deploy-web.sh dev

deploy-keepalive: ## ship the Supabase keepalive Lambda code (AWS_PROFILE required)
	./scripts/deploy-keepalive.sh dev

.PHONY: deploy-keepalive

deploy-backup: ## ship the database backup Lambda code; FLAGS=--run also takes one backup now (AWS_PROFILE required)
	./scripts/deploy-backup.sh dev $(FLAGS)

BACKUP_DIR ?= dist/db-backup
db-backup-local: ## dump the LOCAL databases in the exact format the Lambda writes to S3 (make dev-up first)
	rm -rf $(BACKUP_DIR)
	pnpm exec tsx tools/backup/src/cli.ts $(BACKUP_DIR)

db-restore-drill: ## restore the newest dump into scratch local databases and verify row counts: make db-restore-drill [BACKUP_BUCKET=<bucket>]
	./scripts/db-restore-drill.sh $(if $(BACKUP_BUCKET),--s3 $(BACKUP_BUCKET),--dir $(BACKUP_DIR))

deploy-restore: ## ship the DR restore Lambda (Sydney standby databases); FLAGS=--run also restores now (AWS_PROFILE required)
	./scripts/deploy-restore.sh dev $(FLAGS)

dr-check: ## Sydney pilot light: newest dump age per database, replication status, last restore (AWS_PROFILE required)
	./scripts/dr-check.sh

dr-idle-audit: ## fail if the Sydney Terraform plan holds anything that costs money while idle (AWS_PROFILE required)
	./scripts/dr-idle-audit.sh

.PHONY: deploy-backup db-backup-local db-restore-drill deploy-restore dr-check dr-idle-audit

deploy-admin: ## build the admin app and put it behind its own CloudFront (AWS_PROFILE required)
	./scripts/deploy-admin.sh dev

clean: ## remove build output
	rm -rf **/dist **/*.tsbuildinfo

mac-cert: ## create the self-signed "ott-chat Dev" signing identity (once)
	./scripts/macos/make-cert.sh

mac-build: ## build and sign clients/macos/build/OttApp.app
	./scripts/macos/bundle.sh OttApp

mac-run: ## build, sign and open the macOS app
	./scripts/macos/run.sh

mac-test: ## swift test for the macOS packages
	cd clients/macos && swift test --explicit-target-dependency-import-check error

mobile-build: ## build clients/web for the Capacitor shell (SSM config, AWS_PROFILE required) and sync android
	pnpm --filter @ott/mobile build:web
	pnpm --filter @ott/mobile sync

mobile-sync: ## copy clients/web/dist into the Android project (cap sync)
	pnpm --filter @ott/mobile sync

mobile-ios-sync: ## copy clients/web/dist into the iOS project (cap sync ios; open it in Xcode: see clients/mobile/README.md)
	pnpm --filter @ott/mobile sync:ios

mobile-android: ## build the debug APK (needs JDK 17 + Android SDK, see clients/mobile/README.md)
	pnpm --filter @ott/mobile android:debug

mobile-android-release: ## build the RELEASE-signed APK (key outside the repo, see docs/ops/android-apk-download.md)
	pnpm --filter @ott/mobile android:release

mobile-publish-apk: ## build the release APK and publish it to the web bucket as /download (AWS_PROFILE required)
	./scripts/mobile/publish-apk.sh
