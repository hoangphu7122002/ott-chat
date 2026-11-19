# The HTTP services as one container (Stage 6, D-164). Build from the repository root:
#
#   docker buildx build --platform linux/arm64 -f tools/api-server/Dockerfile -t ott-api-server .
#
# Two stages, so the image holds one file and a runtime: no node_modules, no pnpm, no
# sources (AGENTS rule 8 - a bundle is read once; a node_modules tree is thousands of stat() calls).

# ---- build: pnpm install for the three services only, then one esbuild bundle ----
FROM node:22-alpine AS build
WORKDIR /app
ENV CI=true
RUN corepack enable
COPY . .
# Only what the bundle imports: the root (esbuild) and the three services with the
# workspace packages they depend on. `clients/*` are never installed.
RUN pnpm install --frozen-lockfile \
      --filter ott-chat \
      --filter "@ott/identity..." --filter "@ott/chat..." --filter "@ott/analytics..."
# `--packages=bundle`: the AWS SDK is bundled too. Lambda's runtime ships it, a container does not.
RUN pnpm exec esbuild tools/api-server/main.ts \
      --bundle --platform=node --target=node22 --format=esm \
      --tsconfig=tsconfig.base.json --minify-whitespace --log-level=warning \
      --outfile=/out/index.mjs \
      --banner:js="import{createRequire as __cr}from'module';const require=__cr(import.meta.url);"

# ---- run: the runtime and the bundle, as a user that owns nothing ----
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build --chown=root:root /out/index.mjs ./index.mjs
# `node` is uid 1000 in the official image. The root filesystem is read-only in the task
# definition, so the process can write nowhere it was not given.
USER node
EXPOSE 8080
# Node's heap defaults to about a quarter of the container; 0.5 GB leaves room for the bundle.
CMD ["node", "--max-old-space-size=320", "index.mjs"]
