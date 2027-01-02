import { cacheName, languages, missingBytes } from "./catalog.js";

const labels = new Intl.DisplayNames(["en"], { type: "language" });
const variants = new Map(
  Object.entries({
    "ar-EG": "Egypt",
    "ar-Levantine": "Levantine",
    "ar-Gulf": "Gulf",
    "ar-IQ": "Iraq",
    "ar-MA": "Morocco",
    "ar-DZ": "Algeria",
    "ar-TN": "Tunisia",
    "ar-LY": "Libya",
    "ar-SD": "Sudan",
    "ar-YE": "Yemen",
    "ar-MR": "Mauritania",
    "zh-Hans": "Simplified",
    "zh-Hant": "Traditional",
    "hi-Deva": "Devanagari",
    "mr-Deva": "Devanagari",
    "uz-Latn": "Latin",
    "uz-Cyrl": "Cyrillic",
    "uz-Latin-Russian": "Latin + Russian",
    "no-Bokmål": "Bokmål",
    "no-Nynorsk": "Nynorsk",
    "ja-Hira": "Hiragana",
    "ja-Kana": "Katakana",
    "ku-Kurmanji": "Kurmanji",
    "ku-Sorani": "Sorani",
    sr_latn: "Latin",
    sr: "Cyrillic",
  }),
);
export function languageName(code) {
  if (code === "auto") return "Auto-detect (Whisper only)";
  const name = code === "bn" ? "Bengali" : labels.of(code.split(/[-_]/)[0]);
  return variants.has(code) ? name + " (" + variants.get(code) + ")" : name;
}

export function defaultSpokenLanguage(browser) {
  const preferred = browser.languages?.length
    ? browser.languages
    : [browser.language];
  for (const tag of preferred) {
    if (!tag) continue;
    let locale;
    try {
      locale = new Intl.Locale(tag);
    } catch {
      continue;
    }
    const { language, region, script } = locale;
    if (languages.has(locale.baseName)) return locale.baseName;
    const regional = language + "-" + region;
    if (region && languages.has(regional)) return regional;
    // Some packs use custom codes instead of standard locale tags.
    if (language === "sr" && script === "Latn") return "sr_latn";
    if (language === "nb" || language === "no") return "no-Bokmål";
    if (language === "nn") return "no-Nynorsk";
    if (language === "ku" || language === "kmr") return "ku-Kurmanji";
    if (language === "ckb") return "ku-Sorani";
    if (languages.has(language)) return language;
    const scripted = language + "-" + locale.maximize().script;
    if (languages.has(scripted)) return scripted;
  }
  return "en";
}

export function whisperCode(code) {
  if (code === "no-Nynorsk") return "nn";
  const root = code.split(/[-_]/)[0];
  return ["ku", "or", "yue"].includes(root) ? "auto" : root;
}

export async function languageMenu() {
  const recorder = document.getElementById("language");
  const settings = document.getElementById("setting-language");
  const sorted = [...languages.keys()].sort((a, b) =>
    languageName(a).localeCompare(languageName(b), "en"),
  );
  for (const select of [settings, recorder]) {
    const value = select.value;
    select.replaceChildren(
      ...[...sorted, "auto"].map(
        (code) => new Option(languageName(code), code),
      ),
    );
    select.value = value;
  }
  document.getElementById("defaults-heading").textContent = "Spoken language";
  const info = document.createElement("section");
  info.className = "language-pack";
  info.innerHTML = `<p id="pack-info"></p><p class="model-meta" id="pack-detail"></p>
 <div class="model-actions"><button type="button" class="button secondary" id="pack-download">Download language pack</button>
 <button type="button" class="button quiet" id="pack-cancel" hidden>Cancel</button></div>
 <p role="status" class="model-path" id="pack-status"></p>`;
  settings.closest("fieldset").append(info);
  const button = info.querySelector("#pack-download");
  const cancel = info.querySelector("#pack-cancel");
  const feedback = info.querySelector("#pack-status");
  let cached = new Set();
  async function refresh() {
    const cache = await caches.open(cacheName);
    cached = new Set((await cache.keys()).map((r) => r.url));
  }
  try {
    await refresh();
  } catch {
    feedback.textContent = "Browser cache unavailable.";
  }
  const size = (code) => missingBytes(code, cached);
  const format = (code) =>
    size(code) === 0
      ? "Available offline"
      : (size(code) / 1e6).toFixed(1) + " MB";
  function render() {
    const code = settings.value;
    const pack = languages.get(code);
    const title = info.querySelector("#pack-info");
    const detail = info.querySelector("#pack-detail");
    button.hidden = !pack || size(code) === 0;
    if (!pack) {
      title.textContent = "Auto-detect requires Whisper.";
      detail.textContent = "Choose a specific language for live transcription.";
      return;
    }
    title.textContent = "TinyASR · " + format(code);
    const other = pack.codes.filter((c) => c !== code).map(languageName);
    detail.textContent =
      (other.length ? "Also includes " + other.join(", ") + ". " : "") +
      (size(code)
        ? "Download directly from Hugging Face to use offline. "
        : "") +
      "Save settings to make this your default.";
  }
  settings.addEventListener("change", () => {
    feedback.textContent = "";
    render();
  });
  return {
    refresh,
    format,
    render,
    button,
    cancel,
    feedback,
    settings,
    ready: (code) => size(code) === 0,
  };
}
