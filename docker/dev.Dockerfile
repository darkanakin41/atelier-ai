ARG REGISTRY=harbor.local.darkanakin41.com/docker-hub/library

FROM ${REGISTRY}/node:26-bookworm-slim AS node

FROM ${REGISTRY}/rust:1-bookworm
# mingw-w64 cross-compiles src-tauri for Windows, so #[cfg(windows)] code gets checked, as in CI.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev build-essential \
        mingw-w64 \
    && rm -rf /var/lib/apt/lists/*
RUN rustup component add clippy && rustup target add x86_64-pc-windows-gnu
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
# Node 25+ no longer ships corepack, which activates the pnpm pinned in package.json.
RUN node /usr/local/lib/node_modules/npm/bin/npm-cli.js install -g --silent corepack \
    && rm -rf /root/.npm
# The e2e tests run in headless Chromium. The Makefile passes the Playwright version pinned in pnpm-lock.yaml.
ARG PLAYWRIGHT_VERSION
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
RUN : "${PLAYWRIGHT_VERSION:?build through make}" \
    && node /usr/local/lib/node_modules/npm/bin/npx-cli.js -y "playwright@${PLAYWRIGHT_VERSION}" install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm
# Dev containers run as the host user so files they write stay editable; named volumes copy these modes on creation.
RUN mkdir -p /app/node_modules /app/apps/desktop/node_modules /app/packages/shared/node_modules \
        /cargo-target /opt/corepack /usr/local/cargo/registry \
    && chmod -R a+rwX /app /cargo-target /opt/corepack /usr/local/cargo
WORKDIR /app
# The target dir lives outside /app because `make dev` builds into src-tauri/target on the host with other system libraries.
ENV CARGO_TARGET_DIR=/cargo-target HOME=/tmp COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
