FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
# npm says nothing when the download of a part for this system fails. Without the second command Docker would keep that.
RUN npm ci --include=dev --no-audit --no-fund && node node_modules/vite/bin/vite.js --version
COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY scripts/build.mjs ./scripts/
COPY client ./client
COPY shared ./shared
COPY server ./server
RUN npm run build && npm prune --omit=dev --no-audit --no-fund \
    && node -e "require('node-pty')"

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium curl fonts-liberation fonts-noto-color-emoji git gh openssh-client procps tini \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY server/sops.default.yml ./server/
COPY scripts/board-mcp.mjs scripts/claude-session-hook.mjs scripts/claude-statusline.mjs scripts/install-tool.mjs ./scripts/
ENV NODE_ENV=production HOST=127.0.0.1 PORT=5480 HOME=/home/node DATA_DIR=/home/node/data
USER node
RUN mkdir -p /home/node/data /home/node/projects && node -e "require('node-pty')"
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
    CMD curl -fsS "http://127.0.0.1:${PORT}/api/health" || exit 1
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server/index.js"]
