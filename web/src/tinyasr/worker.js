import { Transcript } from "./transcript.js";
import { base, cacheName, languages, vad, para } from "./catalog.js";

async function readModel({ file, sha256: expected }, download) {
  const url = base + file;
  const cache = await caches.open(cacheName);
  const cached = await cache.match(url);
  if (!cached && !download)
    throw Error("Model missing. Use Check models to download it again.");
  postMessage({ progress: (cached ? "Loading " : "Downloading ") + file });
  const response =
    cached ??
    (await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" }));
  if (!response.ok) throw Error(file + " HTTP " + response.status);
  const data = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  if (
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("") !==
    expected
  ) {
    await cache.delete(url);
    throw Error("Invalid model checksum: " + file);
  }
  if (!cached) await cache.put(url, new Response(data));
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const transcript = new Transcript();
let api, session, loaded, load, live;
function string(ptr) {
  const bytes = new Uint8Array(api.memory.buffer);
  const end = bytes.indexOf(0, ptr);
  if (!ptr || end < 0) throw Error("Invalid TinyASR response");
  return new TextDecoder().decode(bytes.subarray(ptr, end));
}

// Allocate inside the WASM heap. Memory growth invalidates earlier JS views.
function withBytes(bytes, call) {
  const size = bytes.byteLength;
  const ptr = api.tinyasr_alloc(size);
  try {
    new Uint8Array(api.memory.buffer, ptr, size).set(
      new Uint8Array(bytes.buffer, bytes.byteOffset, size),
    );
    return call(ptr, size);
  } finally {
    api.tinyasr_dealloc(ptr, size);
  }
}
function checked(call) {
  return withBytes(new Uint8Array(512), (err, n) => {
    const result = call(err, n);
    if (!result) throw Error(string(err) || "TinyASR initialization failed");
    return result;
  });
}
async function init({ language, download }) {
  if (!languages.has(language)) throw Error("Choose a TinyASR language.");
  const start = performance.now();
  const wasm = await fetch("./tinyasr.wasm");
  const { instance } = await WebAssembly.instantiate(await wasm.arrayBuffer(), {
    env: { now: () => performance.now() / 1000 },
  });
  api = instance.exports;
  const weights = await readModel(languages.get(language), download);
  const detector = await readModel(vad, download);
  const model = withBytes(weights, (p, n) =>
    withBytes(detector, (v, k) =>
      checked((err, len) => api.tinyasr_load(p, n, v, k, err, len)),
    ),
  );
  const paragraphs = await readModel(para, download);
  withBytes(paragraphs, (p, n) =>
    checked((err, len) => api.tinyasr_set_para(model, p, n, err, len)),
  );
  session = withBytes(new TextEncoder().encode(language + "\0"), (p) =>
    checked((err, n) =>
      api.tinyasr_session_new(model, p, api.tinyasr_clock(), 1, 0, err, n),
    ),
  );
  loaded = performance.now();
  load = loaded - start;
}
function ingest(ptr) {
  const events = JSON.parse(string(ptr));
  if (events.length) {
    const change = transcript.update(events);
    if (live) postMessage({ change });
  }
}
function push(samples) {
  if (samples.length)
    withBytes(samples, (p) =>
      ingest(api.tinyasr_session_push(session, p, samples.length)),
    );
}
function finish() {
  ingest(api.tinyasr_session_finish(session));
  api.tinyasr_session_free(session);
  postMessage({
    result: transcript.segments(),
    elapsed: performance.now() - loaded,
    load,
  });
}
self.onmessage = async ({ data }) => {
  try {
    if (data.pcm) {
      push(Float32Array.from(data.pcm, (x) => x / 32768));
      return;
    }
    if (data.finish) {
      finish();
      return;
    }
    live = data.live;
    await init(data);
    if (live) {
      postMessage({ ready: true });
      return;
    }
    if (data.samples) {
      for (let i = 0; i < data.samples.length; i += 8192)
        push(data.samples.subarray(i, i + 8192));
      finish();
    } else postMessage({ load, elapsed: 0 });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
