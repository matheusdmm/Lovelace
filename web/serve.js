import { join } from "node:path";
const site = process.argv.includes("--site");
const root = site ? join(import.meta.dir, "../website/dist") : join(import.meta.dir, "dist");
const server = Bun.serve({
  hostname: process.env.LOVELACE_HOST || "127.0.0.1",
  port: Number(process.env.PORT ?? (site ? 4175 : 4173)),
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (site && path === "/app") return Response.redirect(new URL("/app/", request.url));
    const file = Bun.file(join(root, path.slice(1), path.endsWith("/") ? "index.html" : ""));
    if (!(await file.exists()))
      return new Response("Missing file", { status: 404 });
    return new Response(file, { headers: { "Cache-Control": "no-cache" } });
  },
});
console.log("Lovelace Web", server.url.href);
