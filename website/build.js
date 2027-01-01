import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { languages, missingBytes } from "../web/src/tinyasr/catalog.js";
import { languageName } from "../web/src/tinyasr/languages.js";
import "../web/build.js";

const site = import.meta.dir;
const output = join(site, "dist");
for (const file of ["styles.css", "app.js", "repository.js", "theme.js", "assets"]) {
  await cp(join(site, file), join(output, file), { recursive: true });
}
// Render the first-download estimates from the same catalog as the recorder.
const options = [...languages.keys()]
  .sort((a, b) => languageName(a).localeCompare(languageName(b), "en"))
  .map((code) => {
    const mb = (missingBytes(code, new Set()) / 1e6).toFixed(1);
    const others = languages.get(code).codes.filter((id) => id !== code).map(languageName);
    return `<option value="${code}" data-size="${mb}" data-others="${Bun.escapeHTML(others.join(", "))}">${Bun.escapeHTML(languageName(code))}</option>`;
  });
const html = await readFile(join(site, "index.html"), "utf8");
await writeFile(join(output, "index.html"), html.replace("<!-- language-options -->", options.join("\n")));
await cp(join(site, "../web/dist"), join(output, "app"), { recursive: true });
