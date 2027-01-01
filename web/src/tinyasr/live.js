const live = document.createElement("section");
live.hidden = true;
live.id = "live-transcript";
live.innerHTML =
  '<h3>Live transcript</h3><div tabindex="0" aria-label="Live transcript"><span></span><span></span></div>';
const output = live.querySelector("div");
const [final, draft] = output.children;
document.querySelector(".toolbar").after(live);
const styles = document.createElement("link");
styles.rel = "stylesheet";
styles.href = "./tinyasr/live.css";
document.head.append(styles);

export async function beginLive(language, status) {
  const worker = new Worker("./tinyasr/worker.js", { type: "module" });
  let resolve, reject;
  let failure;
  const ready = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  function fail(error) {
    failure = error;
    worker.terminate();
    status("Live transcription interrupted. " + error.message);
    reject(error);
  }
  worker.onerror = (e) => fail(Error(e.message || "TinyASR failed"));
  worker.onmessage = ({ data }) => {
    if (data.error) return fail(Error(data.error));
    if (data.progress) return status(data.progress);
    if (data.ready) return resolve();
    if (data.change) {
      const follow =
        output.scrollTop + output.clientHeight >= output.scrollHeight - 32;
      if (data.change.committed !== undefined)
        final.textContent = data.change.committed;
      draft.textContent =
        (final.textContent ? " " : "") + (data.change.partial ?? "");
      if (follow) output.scrollTop = output.scrollHeight;
    } else resolve(data.result);
  };
  worker.postMessage({ live: true, language });
  await ready;
  live.hidden = false;
  final.textContent = "";
  draft.textContent = "Listening…";
  status("TinyASR · Transcribing on this device");
  return {
    push(pcm) {
      if (!failure) worker.postMessage({ pcm });
    },
    finish() {
      if (failure) return Promise.reject(failure);
      return new Promise((ok, fail) => {
        resolve = ok;
        reject = fail;
        worker.postMessage({ finish: true });
      });
    },
    close() {
      live.hidden = true;
      final.textContent = draft.textContent = "";
      worker.terminate();
    },
  };
}
