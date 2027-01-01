import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".wasm": "application/wasm",
  ".css": "text/css",
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  try {
    const data = await readFile(
      new URL(
        "../dist" + (path === "/" ? "/index.html" : path),
        import.meta.url,
      ),
    );
    res.setHeader(
      "Content-Type",
      path === "/"
        ? "text/html"
        : types[extname(path)] || "application/octet-stream",
    );
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.CHANNEL || "msedge",
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [],
    remote = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.route("https://**", (route) => {
    remote.push(route.request().url());
    return route.abort();
  });
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.waitForFunction(() => window.lovelaceWeb !== undefined);
  console.log(await page.locator("#gpu").innerText());
  assert.equal(await page.locator("#record").isVisible(), false);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (const name of ["whisper", "qwen"]) {
      await new Promise((resolve, reject) => {
        const worker = new Worker("./" + name + ".js", { type: "module" });
        worker.onerror = (e) => reject(Error(e.message));
        setTimeout(() => {
          worker.terminate();
          resolve();
        }, 1000);
      });
    }
  });
  assert.deepEqual(remote, []);
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForFunction(() => !!window.lovelaceWeb);
  await page.evaluate(() => {
    // Keep the real AudioWorklet, storage and shared UI. Stub only inference.
    window.Worker = class {
      constructor(path) {
        this.path = path;
      }
      terminate() {}
      postMessage({ samples }) {
        if (samples && samples.length < 500) throw Error("Missing PCM audio");
        const result = this.path.includes("whisper")
          ? [{ text: "Hello", start: 0, end: 1 }]
          : [{ title: "Test", idea: "Summary", segments: [1] }];
        setTimeout(
          () => this.onmessage({ data: { result, load: 10, elapsed: 5 } }),
          20,
        );
      }
    };
  });
  await page.selectOption(
    "#profile",
    (await page.locator('option[value="balanced"]').isEnabled())
      ? "balanced"
      : "cpu",
  );
  await page.click("#install");
  await page.click("#record");
  await page.waitForSelector('#record[data-recording="true"]');
  await page.waitForTimeout(550);
  await page.click("#record");
  await page.waitForFunction(
    async () => (await window.lovelaceWeb.invoke("status")).phase === "done",
  );
  await page.waitForSelector("#recent .session");
  await page.reload();
  await page.click("#recent .session");
  await page.waitForFunction(
    () => document.getElementById("audio").duration > 0,
  );
  if ((await page.locator("#profile").inputValue()) !== "cpu") {
    await page.click("#document a");
    await page.waitForSelector("#transcript-paragraph-0.highlight");
  }
  assert.ok(
    await page.evaluate(async () => {
      const [s] = await window.lovelaceWeb.invoke("history");
      return s.has_transcript;
    }),
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);
  console.log(
    "Offline shell, consent, recording, persistence and session review passed.",
  );
} finally {
  await browser?.close();
  server.close();
}
