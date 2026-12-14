FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/server/package.json ./apps/server/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY e2e/package.json ./e2e/package.json

RUN pnpm install --frozen-lockfile --filter '!@bitemap/e2e'

COPY apps ./apps
COPY packages ./packages
COPY scripts/render-start.mjs ./scripts/render-start.mjs

RUN pnpm -r --filter '!@bitemap/e2e' build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=10000
ENV DATA_DIR=/tmp/bitemap-data
ENV TRUST_PROXY=1
ENV MOCK_WORLD=on
ENV MOCK_DRIVER=on
ENV DEMO_SCENARIO=on

EXPOSE 10000

CMD ["node", "scripts/render-start.mjs"]
