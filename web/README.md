# Lovelace Web (experimental)

Run from `web/` with Bun 1.4.5 and Node 24.

```sh
bun install --frozen-lockfile
bun run dev
```

Open http://127.0.0.1:4173/ in desktop Edge or Chrome. The first load caches the interface and runtimes. The compute check runs a small WebGPU shader and tests readback. It cannot measure available VRAM. Select **Download and test** to authorize model downloads for the selected profile, including future cache misses. **Check models** loads the selected engines again. Keep this tab open while processing.

| Profile | Transcription | Summary |
| --- | --- | --- |
| Live (default) | TinyASR in real time (WASM) | Unavailable |
| Live + notes | TinyASR in real time (WASM) | Qwen 2.5 1.5B Instruct |
| Balanced | Whisper Base | Qwen 2.5 1.5B Instruct |
| Quality | Whisper Small | Qwen 2.5 3B Instruct |
| CPU | Whisper Tiny (WASM) | Unavailable |

For **Live**, choose a default spoken language in **Settings**. The 94 language, dialect and script options share 37 TinyASR packs. **Download language pack** fetches only missing files. **Save settings** applies the default. The recorder also lets you switch temporarily. Portuguese, Spanish and Italian share one pack, for example. Auto-detect requires Whisper.

The browser fetches the selected INT4 model, Silero VAD and TinyPar directly from [Hugging Face](https://huggingface.co/TelegramMessenger/TinyASR/tree/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models), about 35 MB for Portuguese or 36 MB for English. The worker checks SHA-256 before caching and loading. Only explicit installation fetches missing TinyASR weights. Select **Check models** if the cache was evicted.

The recorder feeds 16 kHz PCM to a dedicated single-threaded WASM worker every 128 ms. Draft text can change until the final pass. Stop saves the WAV before finalizing the transcript. If transcription fails, resume from the recording. The default Live profile uses no remote inference or GPU. See [runtime provenance and licenses](src/tinyasr/NOTICE.txt).

WebGPU profiles use FP16 when supported, otherwise FP32. Qwen uses 4-bit weights. Transformers.js and WebLLM cache public model files from Hugging Face. WebLLM downloads a compiled model library from GitHub. These hosts can see download requests. Each engine runs in a separate worker, disposed before the next starts. The browser may reclaim caches. Offline use requires a completed install, the service worker and retained files.

**Benchmark audio file** decodes a local file, uses its first channel at 16 kHz and reports load times, transcription and summary time and generated tokens per second including prompt processing. Run twice with the same spoken audio, then reload offline and repeat. Compare against desktop using the same language and recording. Benchmark results are temporary. The recorder saves WAV audio, segments and notes in IndexedDB. Clear site data only after exporting anything needed. Long recordings are buffered in RAM until stopped. Captions, OBS and desktop file integration remain desktop features.

## Verification

```sh
bun run test
bun run smoke
```

Smoke uses installed Edge (set CHANNEL=chrome for Chrome), a temporary profile, synthetic microphone, real GPU probe where supported, blocked remote downloads and stubbed inference. It checks worker startup, offline reload, audio playback metadata, persistence and citation navigation. Measure real inference separately using the file benchmark.

For a real offline test, start the [combined site](../website/README.md) on port 4175. From this directory run `node tests/tinyasr.test.mjs path/to/speech.wav pt` or replace `pt` with `en`. Use a synthetic recording with at least two spoken sentences. This test downloads real models to a temporary browser profile, disables networking, records from the WAV and checks live text, persistence and reprocessing.

## VPS

Run `bun run build` and serve **only** `web/dist/` via HTTPS. Serve .mjs as JavaScript and .wasm as application/wasm. Use a dedicated origin or a separate path ending in a slash. Keep the existing landing page in `website/`. For Docker, run from the repository root and reverse proxy to the loopback port.

```sh
docker build -f web/Dockerfile -t lovelace-web .
docker run -d --name lovelace-web -p 127.0.0.1:8081:8080 lovelace-web
```

No audio endpoint, database or GPU is required on the VPS. Whisper and Qwen downloads follow upstream repositories and are not independently verified by Lovelace. Test model changes before production rollout.
