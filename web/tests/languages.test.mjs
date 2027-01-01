import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { languages } from "../src/tinyasr/catalog.js";

const browser = await chromium.launch({
  channel: process.env.CHANNEL || "msedge",
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  const errors = [],
    requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname === "huggingface.co")
      requests.push(url.pathname.split("/").at(-1));
  });
  await page.goto("http://127.0.0.1:4175/app/");
  await page.waitForFunction(() => !!window.lovelaceWeb);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.click(".nav-item[data-view-target=settings]");
  assert.equal(
    await page.locator("#setting-language option").count(),
    languages.size + 1,
  );
  await page.selectOption("#setting-language", "fr");
  assert.match(await page.innerText("#pack-detail"), /German/);
  await page.selectOption("#setting-language", "es");
  assert.match(await page.innerText("#pack-detail"), /Portuguese/);
  assert.deepEqual(requests, []);
  await page.click("#pack-download");
  await page.waitForFunction(
    () => !document.getElementById("pack-cancel").offsetWidth,
    null,
    { timeout: 90000 },
  );
  console.log(await page.innerText("#pack-status"));
  assert.match(await page.innerText("#pack-info"), /Available offline/);
  assert.deepEqual(requests, [
    "en-es-it-pt.tzf.gz",
    "silero_vad.onnx.gz",
    "tinypar.tpar.gz",
  ]);
  await page.selectOption("#setting-language", "zh-Hant");
  await page.click("#pack-download");
  await page.waitForFunction(
    () => !document.getElementById("pack-cancel").offsetWidth,
    null,
    { timeout: 90000 },
  );
  assert.match(await page.innerText("#pack-info"), /Available offline/);
  assert.deepEqual(requests.slice(3), ["zh.tzf.gz"]);
  await page.selectOption("#setting-language", "es");
  await page.click("#save-settings");
  await page.waitForFunction(
    () =>
      document.getElementById("settings-status").textContent ===
      "Settings saved.",
  );
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForFunction(
    () => document.getElementById("language").value === "es",
  );
  for (const code of ["es", "it", "pt", "zh-Hans", "zh-Hant"]) {
    await page.selectOption("#language", code);
    assert.ok(await page.locator("#record").isVisible());
    await page.click("#install");
    await page.waitForFunction(
      () => !document.getElementById("install").disabled,
    );
    assert.match(await page.innerText("#result"), /TinyASR load/);
  }
  await page.selectOption("#language", "de");
  assert.equal(await page.locator("#record").isVisible(), false);
  assert.equal(requests.length, 4);
  assert.deepEqual(errors, []);
  console.log(
    "Settings, explicit downloads, persisted Spanish and offline initialization for es, it, pt and both Chinese scripts passed.",
  );
} finally {
  await browser.close();
}
