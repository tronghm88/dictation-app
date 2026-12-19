# Build from the repo root: docker build -f apps/api/Dockerfile -t dictation-api .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json .npmrc ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/grading/package.json packages/grading/
COPY packages/timeline/package.json packages/timeline/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
RUN npm ci --workspace apps/api --include-workspace-root
COPY packages ./packages
COPY apps/api ./apps/api
RUN npm run build -w packages/grading -w packages/timeline -w packages/contracts \
 && cd apps/api && npx prisma generate && npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json .npmrc ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/grading/package.json packages/grading/
COPY packages/timeline/package.json packages/timeline/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
RUN npm ci --workspace apps/api --include-workspace-root --omit=dev && npm install --no-save prisma@6 -w apps/api
COPY --from=build /repo/packages/grading/dist packages/grading/dist
COPY --from=build /repo/packages/grading/data packages/grading/data
COPY --from=build /repo/packages/timeline/dist packages/timeline/dist
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/packages/contracts/schemas packages/contracts/schemas
COPY --from=build /repo/packages/contracts/openapi.yaml packages/contracts/openapi.yaml
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/apps/api/prisma apps/api/prisma
COPY --from=build /repo/node_modules/.prisma node_modules/.prisma
WORKDIR /repo/apps/api
USER node
EXPOSE 3000
# Migrations run as a separate, human-approved step in production (runbook):
#   docker compose run --rm api npx prisma migrate deploy
CMD ["node", "dist/main.js"]
