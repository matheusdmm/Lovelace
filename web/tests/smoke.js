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
  const page = await browser.newPage({ locale: "fr-CA" });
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
  const resize = (width, height = 812) =>
    page.setViewportSize({ width, height });
  const visible = async (selector) =>
    page.locator(selector).waitFor({ state: "visible" });
  const fits = async () =>
    assert.deepEqual(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            ".workspace, .view, .page-content, .monitor-footer, .library, .review, .navigation, .player, .settings-page form",
          ),
        ]
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.className),
      ),
      [],
    );
  await resize(390);
  await visible(".advanced #install");
  assert.equal(await page.inputValue("#language"), "fr");
  assert.equal(await page.inputValue("#setting-language"), "fr");
  assert.equal(await page.inputValue("#setting-appearance"), "loveless");
  assert.equal(await page.getAttribute("html", "data-appearance"), "loveless");
  await fits();
  await resize(320, 568);
  await fits();
  await page.click("#language + .picker");
  await page.fill(".mobile-sheet input", "English");
  await page.getByRole("button", { name: "English", exact: true }).click();
  assert.equal(await page.inputValue("#language"), "en");
  await page.click('.nav-item[data-view-target="settings"]');
  await fits();
  await page.click("#setting-language + .picker");
  await page.fill(".mobile-sheet input", "Spanish");
  await page.getByRole("button", { name: "Spanish", exact: true }).click();
  await page.click("#setting-appearance + .picker");
  await page.getByRole("button", { name: "System", exact: true }).click();
  await page.click("#save-settings");
  await page.waitForSelector('html[data-appearance="system"]');
  await page.goBack();
  await visible(".recorder");
  assert.equal(await page.textContent("#language + .picker"), "Spanish");
  await resize(1280);
  await visible(".sidebar .brand");
  assert.equal((await page.locator(".sidebar").boundingBox()).width, 188);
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
  await page.waitForFunction(
    () => document.querySelector("#language").value === "es",
  );
  assert.equal(await page.getAttribute("html", "data-appearance"), "system");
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
  await resize(375);
  await page.click('.navigation [data-view-target="sessions"]');
  await page.click("#active-job");
  await visible("#record");
  await page.waitForTimeout(550);
  await page.click("#record");
  await page.waitForFunction(
    async () => (await window.lovelaceWeb.invoke("status")).phase === "done",
  );
  await page.waitForSelector("#recent .session");
  await fits();
  await page.click("#log-navigation");
  await visible("#processing-status");
  await fits();
  await page.goBack();
  await visible("#recent .session");
  await page.reload();
  await page.click("#recent .session");
  await page.waitForFunction(
    () => document.getElementById("audio").duration > 0,
  );
  await visible(".mobile-back");
  await page.click(".mobile-back");
  await visible("#recent .session");
  await page.click('.navigation [data-view-target="sessions"]');
  await page.fill(".session-search", "non-matching");
  await visible(".session-list .list-empty");
  await page.fill(".session-search", "");
  await page.click("#history .session");
  await page.click(".mobile-more");
  await page.getByRole("button", { name: "Add to favorites" }).click();
  await page.waitForSelector("#history .session-favorite", {
    state: "attached",
  });
  await page.goBack();
  await visible("#history .session");
  await page.goForward();
  await visible("#player");
  for (const width of [320, 390, 767, 768, 1024, 1280, 375]) {
    await resize(width);
    await page.waitForFunction(
      (w) =>
        document.querySelector(".sidebar").offsetWidth ===
        (w < 768 ? w : w < 1024 ? 64 : 188),
      width,
    );
    await fits();
  }
  await visible(".mobile-back");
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
  await page.click(".mobile-more");
  await page
    .getByRole("button", { name: "Delete session…", exact: true })
    .click();
  await page.click('#delete-session [value="delete"]');
  await visible("#history .list-empty");
  await resize(1280);
  await visible(".sidebar .brand");
  await visible("#empty");
  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);
  console.log(
    "Offline shell, consent, recording, persistence and session review passed.",
  );
} finally {
  await browser?.close();
  server.close();
}
