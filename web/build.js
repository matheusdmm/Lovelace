import { cp, readFile, writeFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { relative, join } from "node:path";
process.chdir(import.meta.dir);
await cp("../ui", "dist", { recursive: true });
await cp("src", "dist", { recursive: true });
const html = await readFile("dist/index.html", "utf8");
if (!html.includes("./app.js")) throw Error("Missing shared UI entry");
const webHtml = new HTMLRewriter()
  .on("head", {
    element(head) {
      head.append(
        `<link rel="stylesheet" href="./mobile.css">
        <link rel="icon" type="image/png" sizes="192x192" href="./icon-192.png">
        <link rel="apple-touch-icon" sizes="180x180" href="./apple-touch-icon.png">
        <link rel="manifest" href="./manifest.json">`,
        { html: true },
      );
    },
  })
  .on('meta[name="viewport"]', {
    element(meta) {
      meta.setAttribute(
        "content",
        "width=device-width, initial-scale=1, viewport-fit=cover",
      );
    },
  })
  .on(".sidebar .brand", {
    element(brand) {
      brand.tagName = "a";
      brand.setAttribute("href", "../");
      brand.setAttribute("aria-label", "Lovelace home");
    },
  })
  .transform(html.replace("./app.js", "./browser.js"));
await writeFile("dist/index.html", webHtml);
const build = await Bun.build({
  entrypoints: ["./workers/whisper.js", "./workers/qwen.js"],
  outdir: "dist",
  naming: "[name].[ext]",
  target: "browser",
  minify: true,
});
if (!build.success) throw new AggregateError(build.logs);
for (const ext of ["wasm", "mjs"]) {
  const file = "ort-wasm-simd-threaded.jsep." + ext;
  await cp("node_modules/onnxruntime-web/dist/" + file, "dist/" + file);
}
const assets = (await readdir("dist", { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile() && e.name !== "sw.js")
  .map((e) =>
    relative("dist", join(e.parentPath, e.name)).replaceAll("\\", "/"),
  )
  .sort();
const hash = createHash("sha256");
for (const file of assets)
  hash.update(file).update(await readFile("dist/" + file));
await writeFile(
  "dist/sw.js",
  'const version="lovelace-' +
    hash.digest("hex").slice(0, 16) +
    '", files=' +
    JSON.stringify(assets) +
    ";\n" +
    (await readFile("sw.js", "utf8")),
);
