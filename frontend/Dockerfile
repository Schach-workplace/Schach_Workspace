# Build from the repository root so Next can trace imports in shared/.
FROM oven/bun:1.3.11 AS bun
FROM node:24-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src/frontend
COPY frontend/package.json frontend/bun.lock ./
RUN bun install --frozen-lockfile
COPY frontend/ ./
COPY shared/ /src/shared/
ARG WORKSPACE_WEB_REVISION=local
ENV WORKSPACE_WEB_REVISION=${WORKSPACE_WEB_REVISION}
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun run build:next

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
ARG WORKSPACE_WEB_REVISION=local
ENV WORKSPACE_WEB_REVISION=${WORKSPACE_WEB_REVISION}
COPY --from=build --chown=node:node /src/frontend/.next/standalone ./
COPY --from=build --chown=node:node /src/frontend/.next/static ./frontend/.next/static
COPY --from=build --chown=node:node /src/frontend/public ./frontend/public
RUN chmod -R a+rX frontend/public frontend/.next/static \
    && mkdir -p /app/retained-assets/_next/static \
    && chown -R node:node /app/retained-assets
COPY --from=build --chmod=0755 /src/frontend/scripts/start-next-container.sh /app/start-web
USER node
EXPOSE 3000
ENTRYPOINT ["/app/start-web"]
CMD ["node", "frontend/server.js"]

FROM oven/bun:1.3.14 AS bun-runtime-binary
FROM runtime AS bun-runtime
COPY --from=bun-runtime-binary /usr/local/bin/bun /usr/local/bin/bun
CMD ["bun", "frontend/server.js"]
