FROM oven/bun:1.4.5 AS build
WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY web/build.js web/sw.js ./
COPY web/src/ ./src/
COPY web/workers/ ./workers/
COPY ui/ /app/ui/
COPY website/ /app/website/
RUN bun ../website/build.js

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /app/website/dist/ /usr/share/nginx/html/

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD wget -q -T 3 -O /dev/null http://127.0.0.1:8080/ || exit 1
