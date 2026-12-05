# Build from the repo root: docker build -f apps/web/Dockerfile -t dictation-web .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY package.json package-lock.json .npmrc ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/grading/package.json packages/grading/
COPY packages/contracts/package.json packages/contracts/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/web --include-workspace-root
COPY packages ./packages
COPY apps/web ./apps/web
RUN npm run generate -w packages/contracts && npm run build -w apps/web

# Static files only; Caddy in front terminates HTTPS and routes /api to the api.
FROM caddy:2-alpine AS runtime
COPY --from=build /repo/apps/web/dist /srv
COPY apps/web/Caddyfile.static /etc/caddy/Caddyfile
EXPOSE 8080
