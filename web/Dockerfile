FROM oven/bun:1.4.5 AS build
WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY ui/ /app/ui/
COPY web/build.js web/sw.js ./
COPY web/src/ ./src/
COPY web/workers/ ./workers/
RUN bun run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /app/web/dist/ /usr/share/nginx/html/
EXPOSE 8080
