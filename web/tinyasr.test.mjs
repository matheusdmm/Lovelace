import { chromium } from "playwright-core";
import { resolve } from "node:path";
import assert from "node:assert/strict";

// Use a synthetic speech WAV with at least two sentences, never a real microphone.
const [wav, lang = "pt"] = process.argv.slice(2);
if (!wav) throw Error("Pass the path to a test speech WAV and pt or en.");
const browser = await chromium.launch({
  channel: process.env.CHANNEL || "msedge",
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--use-file-for-fake-audio-capture=" + resolve(wav) + "%noloop",
  ],
});
try {
  const page = await browser.newPage();
  const errors = [],
    remote = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().startsWith("https:"))
      remote.push([r.method(), new URL(r.url()).hostname]);
  });
  await page.goto("http://127.0.0.1:4175/app/");
  await page.waitForFunction(() => !!window.lovelaceWeb);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.selectOption("#profile", "live");
  await page.selectOption("#language", lang);
  assert.equal(await page.locator("#record").isVisible(), false);
  assert.deepEqual(remote, []);
  await page.click("#install");
  await page.waitForFunction(
    () => !document.getElementById("install").disabled,
    null,
    { timeout: 120000 },
  );
  console.log(await page.locator("#result").textContent());
  assert.equal(await page.locator("#record").isVisible(), true);
  assert.equal(
    remote.filter(([, host]) => host === "huggingface.co").length,
    3,
  );
  assert.ok(remote.every(([method]) => method === "GET"));
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForFunction(() => !!window.lovelaceWeb);
  await page.selectOption("#language", lang);
  await page.click("#record");
  await page.waitForSelector('#record[data-recording="true"]', {
    timeout: 8000,
  });
  await page.waitForFunction(
    () =>
      document
        .querySelector("#live-transcript div")
        .textContent.trim()
        .split(/\s+/).length > 2,
    null,
    { timeout: 15000 },
  );
  console.log(
    "Before stop:",
    await page.locator("#live-transcript div").textContent(),
  );
  await page.waitForTimeout(4200);
  await page.click("#record");
  await page.waitForSelector("#recent .session", { timeout: 10000 });
  const state = await page.evaluate(() => window.lovelaceWeb.invoke("status"));
  assert.equal(state.phase, "done", state.error);
  await page.reload();
  await page.selectOption("#language", lang);
  await page.click("#recent .session");
  await page.waitForSelector("#document p");
  const text = await page.locator("#document").textContent();
  console.log("After reload:", text);
  assert.ok(text.trim().split(/\s+/).length > 2);
  await page.click("#restart");
  await page.click('#restart-session button[value="restart"]');
  await page.waitForFunction(
    () =>
      document.querySelector("#result").textContent ===
      "Saved in this browser.",
  );
  const replay = await page.evaluate(async () => {
    const [s] = await window.lovelaceWeb.invoke("history");
    return (await window.lovelaceWeb.invoke("review", { id: s.id })).transcript
      .markdown;
  });
  assert.ok(replay.trim().split(/\s+/).length > 2);
  assert.deepEqual(errors, []);
  console.log("TinyASR live and offline passed");
} finally {
  await browser.close();
}
