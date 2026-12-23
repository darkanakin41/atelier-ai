# Checks and tests run inside containers; `make dev` and `make release-linux` run on the host (desktop session, system WebKitGTK).
.DEFAULT_GOAL := help
.PHONY: help dev storybook test typecheck lint rust rust-windows e2e ci dev-image release-linux

ifneq ($(OS),Windows_NT)
export UID := $(shell id -u)
export GID := $(shell id -g)
# Rootless Podman maps the container user to the host user only with keep-id, or the container cannot write the checkout. Docker ignores it.
export PODMAN_USERNS := keep-id
# The dev image installs the browser build that this Playwright version drives.
export PLAYWRIGHT_VERSION := $(shell sed -n 's/^  playwright@\(.*\):$$/\1/p' pnpm-lock.yaml | head -1)
endif

COMPOSE := docker compose
RUN := $(COMPOSE) run --rm dev
PNPM := corepack pnpm
INSTALL := $(PNPM) install --frozen-lockfile
DESKTOP := $(PNPM) --filter @atelier/desktop
TAURI_MANIFEST := apps/desktop/src-tauri/Cargo.toml
# Existing mount points keep Docker from creating root-owned node_modules folders on the host.
NODE_MODULES := node_modules apps/desktop/node_modules packages/shared/node_modules

help: ## List the targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-z0-9-]+:.*## / {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

dev: ## Run the desktop app on the host with hot reload
	$(INSTALL)
	$(PNPM) dev

storybook: dev-image ## Run Storybook on http://localhost:6006
	@mkdir -p $(NODE_MODULES)
	$(COMPOSE) run --rm -p 127.0.0.1:6006:6006 dev sh -c '$(INSTALL) && $(DESKTOP) exec storybook dev --port 6006 --host 0.0.0.0 --no-open'

test: dev-image ## Run the frontend unit tests of every package
	@mkdir -p $(NODE_MODULES)
	$(RUN) sh -c '$(INSTALL) && $(PNPM) test'

typecheck: dev-image ## Run the TypeScript check of every package
	@mkdir -p $(NODE_MODULES)
	$(RUN) sh -c '$(INSTALL) && $(PNPM) typecheck'

lint: dev-image ## Run ESLint on the desktop app
	@mkdir -p $(NODE_MODULES)
	$(RUN) sh -c '$(INSTALL) && $(DESKTOP) lint'

# tauri::generate_context! needs the frontend dist folder to exist, even empty, to compile.
rust: dev-image ## Check the Tauri crate for Linux and run its unit tests
	@mkdir -p apps/desktop/dist
	$(RUN) sh -c 'cargo check --manifest-path $(TAURI_MANIFEST) --all-targets && cargo test --manifest-path $(TAURI_MANIFEST) --lib'

# A cross-compile check, like CI: it does not replace `pnpm check:rust` on a Windows host before merging (docs/development.md).
rust-windows: dev-image ## Cross-check the Tauri crate for Windows, #[cfg(windows)] code included
	@mkdir -p apps/desktop/dist
	$(RUN) env CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc \
		cargo check --manifest-path $(TAURI_MANIFEST) --target x86_64-pc-windows-gnu --all-targets

e2e: dev-image ## Run the Playwright end-to-end tests on the frontend, with the Tauri API mocked
	@mkdir -p $(NODE_MODULES)
	$(RUN) sh -c '$(INSTALL) && $(DESKTOP) test:e2e'

ci: dev-image typecheck lint test e2e rust rust-windows ## Run what CI runs: typecheck, lint, unit tests, browser tests, Rust tests, Windows cross-check

# compose run reuses an existing image, so a Dockerfile change would otherwise go untested.
dev-image:
	$(COMPOSE) build dev

release-linux: ## Build the Linux .deb and AppImage on the host
	$(INSTALL)
	$(PNPM) build:desktop:linux
