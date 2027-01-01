const ready = new Promise((resolve, reject) => {
  const request = indexedDB.open("lovelace-web", 1);
  request.onupgradeneeded = () => {
    for (const name of ["sessions", "audio"])
      request.result.createObjectStore(name);
  };
  request.onerror = () => reject(request.error);
  request.onsuccess = () => resolve(request.result);
});
async function transaction(names, mode, run) {
  const db = await ready;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    tx.onabort = () => reject(tx.error ?? Error("Storage aborted"));
    const request = run((name) => tx.objectStore(name));
    tx.oncomplete = () => resolve(request?.result);
  });
}
export const list = () =>
  transaction("sessions", "readonly", (store) => store("sessions").getAll());
export const get = (id, name = "sessions") =>
  transaction(name, "readonly", (store) => store(name).get(id));
export const save = (session, audio) =>
  transaction(
    audio ? ["sessions", "audio"] : "sessions",
    "readwrite",
    (store) => {
      if (audio) store("audio").put(audio, session.id);
      store("sessions").put(session, session.id);
    },
  );
export const remove = (id) =>
  transaction(["sessions", "audio"], "readwrite", (store) => {
    store("sessions").delete(id);
    store("audio").delete(id);
  });
