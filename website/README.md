# Lovelace website

The landing page lives at `/` and the browser recorder at `/app/`. Build both from the repository root with Bun.

```sh
cd web
bun install --frozen-lockfile
cd ..
bun website/build.js
bun web/serve.js --site
```

Open http://127.0.0.1:4175/. Run `node web/tests/site.test.mjs` in another terminal with Edge installed to test both links and the offline app. Run `node web/tests/languages.test.mjs` to check the language menu and pack downloads.

For production, serve `website/dist/` over HTTPS, preserving the `app/` directory. The combined Docker build requires the repository root as its build context.

```sh
docker build -f website/Dockerfile -t lovelace-site .
```

The image listens on port 8080. The recorder's service worker only covers `/app/`. Changing the origin, including the port, creates a separate browser storage area.
