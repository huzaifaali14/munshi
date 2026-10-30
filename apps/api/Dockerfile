# Build from the repository root:  docker build -f apps/api/Dockerfile -t munshi-api .
FROM node:22-slim AS build
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /repo

# Manifests first so dependency installation is cached until they change.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile

COPY apps/api apps/api
COPY packages packages
RUN pnpm --filter @munshi/api... build
# Production-only dependency tree for the API and the packages it uses.
RUN pnpm --filter @munshi/api --prod deploy /out

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
ENV STORAGE_DIR=/data/storage PORT=4000
EXPOSE 4000
# Apply migrations first with: docker run --rm <image> node node_modules/@munshi/db/dist/migrate.js
CMD ["node", "dist/main.js"]
