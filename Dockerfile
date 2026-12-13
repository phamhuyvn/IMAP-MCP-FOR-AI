# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818

FROM ${NODE_IMAGE} AS build
WORKDIR /src
# Node 26 no longer ships corepack.
RUN npm install -g pnpm@11.10.0 --no-audit --no-fund
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
RUN pnpm build && pnpm --filter @mailgateway/server deploy --prod --legacy /out
# better-sqlite3 ships sources and binaries for every platform; keep only the glibc Linux ones.
RUN cd /out/node_modules/.pnpm/better-sqlite3@*/node_modules/better-sqlite3 \
  && rm -rf deps src binding.gyp prebuilds/darwin-* prebuilds/win32-* prebuilds/linuxmusl-*

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 \
    DB_PATH=/data/mailgateway.sqlite \
    MASTER_KEY_FILE=/run/secrets/master_key \
    CURSOR_KEY_FILE=/run/secrets/cursor_key
# Security fixes Debian has published since the pinned base image was built (CVE-2026-84243,
# CVE-2026-136270). Drop these two lines once a newer base digest includes libc6 2.41-12+deb13u6.
RUN apt-get update && apt-get install -y --no-install-recommends --only-upgrade libc6 libc-bin \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --gid 10001 mailgateway \
  && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin mailgateway \
  && install -d -o 10001 -g 10001 -m 0700 /data \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
  && printf '#!/bin/sh\nexec node /app/dist/cli.js "$@"\n' > /usr/local/bin/mgw \
  && chmod 0755 /usr/local/bin/mgw
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/web/dist ./public
COPY migrations ./migrations
USER 10001:10001
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
