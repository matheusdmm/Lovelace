import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const origin = "http://127.0.0.1:" + (process.env.PORT || 4175);
const browser = await chromium.launch({ channel: process.env.CHANNEL || "msedge" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.route("https://**", (route) => route.abort());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  for (const [width, area] of [[1440, ".hero-actions"], [390, ".download-list"]]) {
    await page.setViewportSize({ width, height: 850 });
    await page.goto(origin);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const platform of ["windows", "linux"]) {
      const link = page.locator('[data-repository-link="' + platform + '"]');
      assert.ok(await link.isVisible());
      assert.match(await link.getAttribute("href"), /github.com.*releases/);
    }
    const language = page.locator("#pack-language");
    await language.selectOption("pt");
    assert.equal(await page.locator("#pack-size").textContent(), "34.9 MB");
    assert.match(await page.locator("#pack-sharing").textContent(), /Spanish, Italian/);
    await language.selectOption("bn");
    assert.equal(await page.locator("#pack-sharing").textContent(), "Dedicated language pack.");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (area === ".download-list") await page.click(".hero-actions .button-secondary");
    await page.click(area + ' a[href="./app/"]');
    await page.waitForSelector("#install");
    assert.equal(page.url(), origin + "/app/");
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), origin + "/app/");
    const home = page.getByRole("link", { name: "Lovelace home" });
    assert.equal(await home.getAttribute("href"), "../");
    if (width === 1440) await home.locator("svg").click();
    else await home.press("Enter");
    await page.waitForURL(origin + "/");
    await page.waitForSelector("#hero-title");
    console.log(width, "px", area, "passed");
  }
  await page.goto(origin + "/app/");
  await page.context().setOffline(true);
  await page.reload();
  await page.waitForSelector("#install");
  const installation = await page.evaluate(async () => {
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(manifestUrl)).json();
    const icons = [document.querySelector('link[rel="apple-touch-icon"]'), ...manifest.icons];
    const sizes = await Promise.all(icons.map(async (icon) => {
      const image = new Image();
      image.src = icon.href || new URL(icon.src, manifestUrl).href;
      await image.decode();
      return [String(icon.sizes), image.naturalWidth, image.naturalHeight];
    }));
    return { start: new URL(manifest.start_url, manifestUrl).href, sizes };
  });
  assert.equal(installation.start, origin + "/app/");
  assert.deepEqual(installation.sizes, [180, 192, 512].map(n => [`${n}x${n}`, n, n]));
  assert.deepEqual(errors, []);
  console.log("Offline app passed");
} finally {
  await browser.close();
}
