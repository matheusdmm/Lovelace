import * as db from "./storage.js";
import { capture } from "./capture.js";
import { documents } from "./core.js";
import { probeGPU } from "./gpu.js";
import { beginLive } from "./tinyasr/live.js";
import {
  languageMenu,
  languageName,
  whisperCode,
} from "./tinyasr/languages.js";

const $ = (id) => document.getElementById(id);
const toolbar = $("record").closest(".toolbar");
toolbar.hidden = true;
const menu = await languageMenu();
const profiles = {
  live: { tiny: true, cpu: true },
  notes: { tiny: true, qwen: "1.5B" },
  balanced: { whisper: "base", qwen: "1.5B" },
  quality: { whisper: "small", qwen: "3B" },
  cpu: { whisper: "tiny", cpu: true },
};
const panel = document.createElement("section");
panel.className = "model-group";
panel.innerHTML = `
<label for="profile">On-device processing</label>
<select id="profile">
<option value="live">Live · TinyASR · Transcript only</option>
<option value="notes">Live · TinyASR + Qwen 1.5B</option>
<option value="balanced">Balanced · Whisper Base + Qwen 1.5B</option>
<option value="quality">Quality · Whisper Small + Qwen 3B</option>
<option value="cpu">CPU · Whisper Tiny · Transcript only</option>
</select>
<p class="model-meta" id="gpu"></p>
<p class="model-intro" id="privacy"></p>
<div class="model-actions">
<button class="button primary" id="install">Download and test</button>
<button class="button secondary" id="cancel" hidden>Cancel</button>
<button class="button secondary" id="benchmark">Benchmark audio file</button>
<input hidden type="file" id="sample" accept="audio/*">
</div>
<p class="model-path" role="status" id="result"></p>`;
$("model-setup-hint").after(panel);
document.querySelector(".model-manager").hidden = true;
document.querySelector('[data-view-target="captions"]').hidden = true;
document.querySelector('[data-action="folder"]').hidden = true;
for (const kind of ["summary", "transcript"])
  document.querySelector('[data-action="' + kind + '"]').textContent =
    "Download " + kind;
$("restart-description").textContent =
  "Reprocess the original recording and replace its transcript and summary. Audio is preserved.";
const select = $("profile");
const isTiny = () => profiles[select.value].tiny;
const engine = () => (isTiny() ? "tinyasr/worker" : "whisper");
let stream;
let fp16 = false,
  gpu = false,
  testing = false,
  current,
  stop,
  url;
let state = { phase: "idle", attempt: 0 };
let installingPack = false;
const busy = () => !["idle", "done", "failed"].includes(state.phase);
function status(text) {
  if (installingPack) {
    menu.feedback.textContent = text;
    return;
  }
  $("result").textContent = text;
  if (busy()) state.engine_log = text;
}
function approved() {
  if (isTiny())
    return (
      menu.ready($("language").value) &&
      (select.value === "live" ||
        localStorage.getItem("tinyasr-notes-" + $("language").value) ===
          "ready")
    );
  return localStorage.getItem("lovelace-profile") === select.value;
}
function controls() {
  const locked = testing || busy();
  menu.render();
  menu.button.disabled = locked;
  menu.cancel.hidden = !installingPack;
  menu.settings.disabled = locked;
  panel.hidden = state.phase === "recording" && isTiny();
  select.disabled = locked;
  $("install").disabled =
    locked || (isTiny() && $("language").value === "auto");
  $("cancel").hidden = !current || !testing;
  $("benchmark").disabled = locked || !approved();
  $("install").textContent = approved() ? "Check models" : "Download and test";
  toolbar.hidden = (!approved() && !isTiny()) || testing;
  $("record").parentElement.hidden = !approved() && !busy();
}
function describe() {
  $("privacy").textContent =
    (select.value === "live"
      ? "Models download directly from Hugging Face after confirmation. "
      : "Models download from Hugging Face. GPU summaries also use a runtime from GitHub. ") +
    "Audio and documents stay in this browser. Clearing site data deletes them.";
  const cpu = select.value === "cpu";
  $("gpu").textContent =
    (cpu ? "CPU · WASM" : "WebGPU · " + (fp16 ? "FP16" : "FP32")) +
    " · Allow " +
    (cpu ? "100 MB" : select.value === "quality" ? "4 GB" : "2 GB") +
    " for model files.";
  if (isTiny()) {
    const lang = $("language").value;
    $("gpu").textContent =
      "TinyASR · CPU · " +
      (lang === "auto"
        ? "Select a language below"
        : languageName(lang) + " · " + menu.format(lang)) +
      (select.value === "notes" ? " + WebGPU summary · allow 2 GB" : "");
  } else if (
    $("language").value !== "auto" &&
    whisperCode($("language").value) === "auto"
  ) {
    $("gpu").textContent += " · Whisper will auto-detect this language.";
  }
  status(
    isTiny() && $("language").value === "auto"
      ? "Auto-detect is available with Whisper. Choose a language below to use TinyASR."
      : approved()
        ? "Profile enabled. Record or benchmark an audio file."
        : "Select Download and test to enable this profile.",
  );
  controls();
}
select.onchange = describe;
$("language").addEventListener("change", () => {
  if (!busy() && !testing) describe();
});
try {
  const adapter = await probeGPU();
  gpu = !!adapter;
  fp16 = !!adapter?.fp16;
} catch {}
for (const option of select.options)
  option.disabled = !gpu && !profiles[option.value].cpu;
const saved = localStorage.getItem("lovelace-profile");
select.value =
  Object.hasOwn(profiles, saved) && (gpu || profiles[saved].cpu)
    ? saved
    : "live";
describe();
if (!gpu)
  status(
    "WebGPU unavailable. CPU transcription is available without summaries.",
  );

function run(name, data = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("./" + name + ".js", { type: "module" });
    const finish = (error, value) => {
      worker.terminate();
      current = null;
      if (error) reject(Error(error));
      else resolve(value);
    };
    current = () => finish("Cancelled");
    controls();
    worker.onerror = (e) => finish(e.message || "Worker failed");
    worker.onmessage = ({ data }) => {
      if (data.progress !== undefined) status(data.progress);
      else finish(data.error, data);
    };
    worker.postMessage(
      {
        ...data,
        language:
          name === "whisper" ? whisperCode(data.language) : data.language,
        profile: profiles[select.value],
        fp16,
      },
      data.samples ? [data.samples.buffer] : [],
    );
  });
}
$("cancel").onclick = () => current?.();
menu.cancel.onclick = () => current?.();
menu.button.onclick = async () => {
  if (testing || busy()) return;
  const language = menu.settings.value;
  testing = installingPack = true;
  controls();
  let message;
  try {
    void navigator.storage?.persist?.().catch(() => {});
    await run("tinyasr/worker", { language, download: true });
    await menu.refresh();
    message = languageName(language) + " is ready offline.";
  } catch (error) {
    message = String(error);
  } finally {
    testing = installingPack = false;
    describe();
    menu.feedback.textContent = message;
  }
};
const seconds = (ms) => (ms / 1000).toFixed(2) + "s";
async function test(file) {
  if (busy() || testing || (file && !approved())) return;
  testing = true;
  controls();
  try {
    let samples,
      detail = [];
    if (file) {
      status("Decoding locally…");
      const context = new OfflineAudioContext(1, 1, 16000);
      const buffer = await context.decodeAudioData(await file.arrayBuffer());
      samples = buffer.getChannelData(0);
      detail.push("Audio " + seconds(buffer.duration * 1000));
    } else {
      status("Preparing models…");
      void navigator.storage?.persist?.().catch(() => {});
    }
    const language = $("language").value;
    const w = await run(engine(), { samples, language, download: !file });
    detail.push(
      (isTiny() ? "TinyASR" : "Whisper") + " load " + seconds(w.load),
    );
    if (file) detail.push("transcription " + seconds(w.elapsed));
    if (!profiles[select.value].cpu) {
      const q = await run("qwen", { segments: w.result, language });
      detail.push("Qwen load " + seconds(q.load));
      if (file)
        detail.push(
          "summary " + seconds(q.elapsed),
          q.tokens
            ? ((q.tokens * 1000) / q.elapsed).toFixed(1) + " tokens/s"
            : "No speech detected",
        );
    }
    if (isTiny()) await menu.refresh();
    if (select.value === "notes")
      localStorage.setItem("tinyasr-" + select.value + "-" + language, "ready");
    localStorage.setItem("lovelace-profile", select.value);
    describe();
    status(detail.join(" · "));
  } catch (e) {
    status(String(e));
  } finally {
    testing = false;
    controls();
  }
}
$("install").onclick = () => test();
$("benchmark").onclick = () => $("sample").click();
$("sample").onchange = (e) => {
  const file = e.target.files[0];
  if (file) void test(file);
  e.target.value = "";
};

async function processSession(id, language, restart, live) {
  const session = await db.get(id);
  if (!session) throw Error("Session no longer exists");
  if (live) {
    state.phase = "transcribing";
    try {
      session.segments = await live.finish();
    } finally {
      live.close();
    }
    await db.save(session);
  } else if (!session.segments || restart) {
    state.phase = "transcribing";
    const blob = await db.get(id, "audio");
    const pcm = new Int16Array(await blob.slice(44).arrayBuffer());
    const w = await run(engine(), {
      samples: Float32Array.from(pcm, (x) => x / 32768),
      language,
    });
    session.segments = w.result;
    session.notes = undefined;
    await db.save(session);
  }
  if (!profiles[select.value].cpu) {
    state.phase = "synthesizing";
    session.notes = session.segments.length
      ? (await run("qwen", { segments: session.segments, language })).result
      : [];
    await db.save(session);
  }
}
function processJob(id, language, restart = false, live) {
  state = {
    phase: "preparing",
    session: id,
    attempt: state.attempt + (state.phase === "saving" ? 0 : 1),
  };
  controls();
  void processSession(id, language, restart, live)
    .then(() => {
      state.phase = "done";
      status("Saved in this browser.");
    })
    .catch((e) => {
      state.phase = "failed";
      state.error = String(e);
      status(state.error);
    })
    .finally(controls);
}
async function invoke(name, args = {}) {
  const { id, language } = args;
  switch (name) {
    case "status":
      return { ...state };
    case "list_audio_inputs":
      return (await navigator.mediaDevices.enumerateDevices())
        .filter(
          (d) =>
            d.kind === "audioinput" && d.deviceId && d.deviceId !== "default",
        )
        .map((d, i) => ({
          id: d.deviceId,
          name: d.label || "Microphone " + (i + 1),
        }));
    case "get_settings":
      return {
        backdrops: ["solid"],
        preferences: JSON.parse(localStorage.getItem("lovelace-settings")) ?? {
          appearance: "system",
          backdrop: "solid",
          spoken_language: "pt",
        },
      };
    case "save_settings":
      return localStorage.setItem(
        "lovelace-settings",
        JSON.stringify(args.preferences),
      );
    case "history":
      return (await db.list())
        .sort((a, b) => b.timestamp - a.timestamp)
        .map((s) => ({
          id: s.id,
          timestamp: s.timestamp,
          favorite: s.favorite,
          has_summary: !!s.notes,
          has_transcript: !!s.segments,
        }));
    case "review":
      return {
        ...documents(await db.get(id)),
        audio_path: await db.get(id, "audio"),
      };
    case "delete_session":
      if (busy()) throw Error("Wait for processing to finish.");
      return db.remove(id);
    case "set_favorite":
      if (busy() && state.session === id)
        throw Error("Wait for processing to finish.");
      return db.save({ ...(await db.get(id)), favorite: args.favorite });
    case "open_session_source": {
      const doc = documents(await db.get(id))[args.source];
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob([doc.markdown], { type: "text/markdown" }),
      );
      a.download = args.source + ".md";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return;
    }
    case "start_recording":
      if (!approved() || testing || busy())
        throw Error("Enable a profile in Recorder first.");
      state = {
        phase: "starting",
        attempt: state.attempt + 1,
        language,
        level: 0,
      };
      controls();
      try {
        if (isTiny())
          stream = await beginLive(language, (message) => {
            if (state.phase === "recording") panel.hidden = false;
            status(message);
          });
        stop = await capture(
          args.inputId,
          (value) => (state.level = value),
          stream?.push,
        );
        state.phase = "recording";
        controls();
      } catch (e) {
        stream?.close();
        stream = null;
        state.phase = "idle";
        controls();
        throw e;
      }
      return;
    case "stop_recording": {
      state.phase = "saving";
      controls();
      try {
        const audio = await stop();
        stop = null;
        const session = { id: crypto.randomUUID(), timestamp: Date.now() };
        await db.save(session, audio);
        processJob(session.id, state.language, false, stream);
        stream = null;
      } catch (e) {
        stream?.close();
        stream = null;
        state.phase = "failed";
        state.error = String(e);
        controls();
        throw e;
      }
      return;
    }
    case "restart":
    case "retry":
      if (busy() || testing || !approved())
        throw Error(
          "Wait for processing to finish and enable a profile in Recorder.",
        );
      return processJob(id, language, name === "restart");
    default:
      throw Error("Unavailable in the browser");
  }
}
window.lovelaceWeb = {
  languageChanged() {
    if (!busy() && !testing) describe();
  },
  invoke,
  convertFileSrc(blob) {
    if (url) URL.revokeObjectURL(url);
    return (url = URL.createObjectURL(blob));
  },
};
window.addEventListener("beforeunload", (e) => {
  if (busy() || testing) {
    e.preventDefault();
    e.returnValue = true;
  }
});
await import("./app.js");
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("./sw.js")
    .catch((e) => status("Offline setup failed: " + e));
