# syntax=docker/dockerfile:1

# ---- Production dependencies (install scripts are not needed and stay disabled)
FROM node:24.24.0-alpine3.25 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force

# ---- Runtime image
FROM node:24.24.0-alpine3.25

LABEL org.opencontainers.image.title="Steem Reblogger Service" \
      org.opencontainers.image.description="Reblogs, upvotes and comments on Steem posts that match configurable tags." \
      org.opencontainers.image.source="https://github.com/DoctorLai/SteemRebloggerService" \
      org.opencontainers.image.licenses="MIT"

# Package managers are not needed at runtime; removing them shrinks the attack surface.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production \
    REBLOGGER_HEALTH_PORT=8080

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

# The application files stay owned by root, so the service cannot modify them.
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "src/healthcheck.js"]

# Mount the configuration at /app/config.json, or configure the service with
# REBLOGGER_* environment variables. Arguments are passed to the CLI.
ENTRYPOINT ["node", "src/cli.js"]
