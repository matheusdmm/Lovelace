# Maintaining Lovelace

The CLI and Tauri desktop app share a Rust library. The desktop and browser apps share the HTML, CSS and JavaScript in [ui/](../ui/). The browser implements its own processing pipeline and storage.

## Where to make a change

| Change | Start here | Also check |
| --- | --- | --- |
| CLI flags and defaults | [main.rs](../src/main.rs), [lib.rs](../src/lib.rs) | [CLI tests](../tests/cli.rs), [OBS integration](../obs/lovelace_captions.py) |
| Native recording and cancellation | [audio.rs](../src/audio.rs), [job.rs](../src/job.rs) | [Desktop job state](../src/bin/desktop.rs) |
| Native transcription, notes and retry | [pipeline.rs](../src/pipeline.rs), [transcript.rs](../src/transcript.rs), [synthesis.rs](../src/synthesis.rs) | [Session file layout](../README.md#pipeline-and-storage) |
| SRT generation | [captions.rs](../src/captions.rs) | CLI, desktop and OBS callers |
| Desktop preferences and file opening | [settings.rs](../src/bin/desktop/settings.rs), [opener.rs](../src/bin/desktop/opener.rs) | Windows and Linux paths |
| Desktop model selection | [catalog](../src/bin/desktop/models/model-catalog.json), [store and commands](../src/bin/desktop/models/mod.rs) | [Installer](../src/bin/desktop/models/install.rs), [controls](../ui/models.js), [tests](../src/bin/desktop/models/tests.rs) |
| Recorder, history and review | [markup](../ui/index.html), [app.js](../ui/app.js), [styles](../ui/styles.css) | [Theme overrides](../ui/themes/loveless.css) and both command providers |
| Browser recording and retry | [capture.js](../web/src/capture.js), [pipeline.js](../web/src/pipeline.js), [storage.js](../web/src/storage.js) | [AudioWorklet](../web/src/pcm.js) and IndexedDB schema |
| Browser inference | [profiles and worker calls](../web/src/browser.js), [Whisper and Qwen](../web/workers/), [TinyASR](../web/src/tinyasr/) | [Batching and documents](../web/src/core.js), [WebGPU probe](../web/src/gpu.js) |
| Landing page and release links | [website/](../website/), [repository.js](../website/repository.js) | [Release workflow](../.github/workflows/build.yml) |

## Boundaries to preserve

- **UI commands** — Tauri loads `ui/index.html` directly. The [web build](../web/build.js) changes the entry to `browser.js`, which defines `window.lovelaceWeb` before importing `app.js`. For shared actions, check command names, argument keys and response fields in both providers. Keep desktop-only actions out of browser navigation.
- **Session recovery** — The browser stores the recording before processing and saves segments before generating notes. Retry can reuse segments. Restart reads the saved WAV again. The WAV reader expects the recorder's own mono PCM layout. Imported benchmark files use the browser decoder.
- **Offline assets** — The web build copies `ui/` and `web/src/` into the same public directory. Avoid filename collisions and keep tests outside both. Bun bundles `web/workers/` into `whisper.js` and `qwen.js` at the public root. TinyASR keeps its worker, WASM and notices together. The build hashes files in `web/dist/` for [sw.js](../web/sw.js). A stale file left in that directory can enter the cache manifest.
- **Deployment** — The [site build](../website/build.js) places the same recorder under `/app/`. Keep asset paths relative. When adding a build input outside the copied trees, check both Dockerfiles and their adjacent Docker ignore files.

## Review by area

The [native workflow](../.github/workflows/build.yml) builds Windows and Linux binaries. It does not run the JavaScript checks. The [root README](../README.md#regression-tests) covers native and shared UI checks. The [web guide](../web/README.md#verification) separates unit tests, browser smoke checks and real model downloads. The [site guide](../website/README.md) covers the combined deployment.

Treat `target/`, `gen/`, `web/dist/` and `website/dist/` as generated output. Local engines, models and recordings live in ignored directories. The tracked TinyASR WASM has its own [provenance and licenses](../web/src/tinyasr/NOTICE.txt).
