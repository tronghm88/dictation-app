# Build from the repo root: docker build -f apps/web/Dockerfile -t dictation-web .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY package.json package-lock.json .npmrc ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/grading/package.json packages/grading/
COPY packages/timeline/package.json packages/timeline/
COPY packages/contracts/package.json packages/contracts/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/web --include-workspace-root
COPY packages ./packages
COPY apps/web ./apps/web
RUN npm run generate -w packages/contracts && npm run build -w apps/web

# Static files only. The host nginx terminates HTTPS (Cloudflare origin cert) and routes /api.
FROM nginx:1-alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
