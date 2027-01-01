import { cp } from "node:fs/promises";
import { join } from "node:path";
import "../web/build.js";

const site = import.meta.dir;
const output = join(site, "dist");
for (const file of ["index.html", "styles.css", "app.js", "repository.js", "theme.js", "assets"]) {
  await cp(join(site, file), join(output, file), { recursive: true });
}
await cp(join(site, "../web/dist"), join(output, "app"), { recursive: true });
