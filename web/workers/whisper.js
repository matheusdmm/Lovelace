import { env, pipeline } from "@huggingface/transformers";
import { normalize } from "../src/core.js";
env.allowLocalModels = false;
env.useBrowserCache = true;
env.backends.onnx.wasm.wasmPaths = new URL("./", self.location.href).href;
env.backends.onnx.wasm.numThreads = 1;
self.onmessage = async ({ data: { profile, fp16, samples, language } }) => {
  try {
    const start = performance.now();
    const transcribe = await pipeline(
      "automatic-speech-recognition",
      "onnx-community/whisper-" + profile.whisper,
      {
        device: profile.cpu ? "wasm" : "webgpu",
        dtype: profile.cpu ? "q8" : fp16 ? "fp16" : "fp32",
        progress_callback: (p) => {
          if (p.status === "progress")
            postMessage({
              progress: p.file + " " + Math.floor(p.progress) + "%",
            });
        },
      },
    );
    const loaded = performance.now();
    postMessage({ progress: "Whisper ready" });
    let result;
    if (samples) {
      const output = await transcribe(samples, {
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
        task: "transcribe",
        language: language === "auto" ? undefined : language,
      });
      result = normalize(output.chunks, samples.length / 16000);
      if (!result.length && output.text.trim())
        throw Error("Missing timestamps");
    }
    const elapsed = performance.now() - loaded;
    await transcribe.dispose();
    postMessage({ result, load: loaded - start, elapsed });
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
