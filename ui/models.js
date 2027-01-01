// Only the desktop app manages local engine and model files.
const byId = (id) => document.getElementById(id);
const workspace = document.querySelector(".workspace");
const invoke = window.__TAURI__?.core.invoke;
const modelControls = byId("model-controls");
const modelsStatus = byId("models-status");
const deleteModelDialog = byId("delete-model");
const modelGroups = new Map();
let modelSnapshot;
let modelActionPending = false;
let modelRefreshTimer;
let modelRefreshGeneration = 0;
let pendingModelDeletion;

const modelKinds = {
  whisper_model: "Whisper · transcription model",
  llama_model: "llama.cpp · summary model",
  whisper_engine: "whisper.cpp · engine",
  llama_engine: "llama.cpp · engine",
};
const downloadBusy = () =>
  ["downloading", "installing", "cancelling"].includes(
    modelSnapshot?.download.stage,
  );
const formatBytes = (bytes) =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(2)} GB`
    : `${(bytes / 1e6).toFixed(1)} MB`;
const assetBytes = (asset) => asset.download_size ?? asset.size;

function setupModelControls() {
  for (const [kind, title] of Object.entries(modelKinds)) {
    const group = document.createElement("div");
    group.className = "model-group";
    const label = document.createElement("label");
    const select = document.createElement("select");
    select.id = `model-${kind}`;
    label.htmlFor = select.id;
    label.textContent = title;
    const meta = document.createElement("p");
    meta.className = "model-meta";
    const requirements = document.createElement("p");
    requirements.className = "model-meta";
    requirements.id = `model-requirements-${kind}`;
    const path = document.createElement("p");
    path.className = "model-path";
    path.id = `model-path-${kind}`;
    select.setAttribute("aria-describedby", `${requirements.id} ${path.id}`);
    const actions = document.createElement("div");
    actions.className = "model-actions";
    const makeButton = (text, handler) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button secondary";
      button.textContent = text;
      button.addEventListener("click", handler);
      actions.append(button);
      return button;
    };
    const install = makeButton("Download & use", () => {
      const asset = modelSnapshot?.catalog.find(
        (asset) => asset.id === select.value,
      );
      if (!asset || install.disabled) return;
      void modelAction(
        asset.path ? "use_model_path" : "download_model",
        asset.path ? { kind, path: asset.path } : { id: asset.id },
      );
    });
    const browse = makeButton("Browse…", () => void browseModel(kind));
    const remove = makeButton("Delete download…", () => {
      const asset = modelSnapshot?.catalog.find(
        (asset) => asset.id === select.value,
      );
      if (!asset?.path || remove.disabled) return;
      pendingModelDeletion = asset.id;
      byId("delete-model-description").textContent =
        `Delete ${asset.label} (${formatBytes(assetBytes(asset))} download) from Lovelace storage? If selected, its selection will return to the default path. You can download it again later.`;
      deleteModelDialog.returnValue = "";
      deleteModelDialog.showModal();
    });
    const reset = makeButton(
      "Use default path",
      () => void modelAction("use_model_path", { kind, path: null }),
    );
    group.append(label, select, requirements, meta, path, actions);
    modelControls.append(group);
    modelGroups.set(kind, {
      select,
      requirements,
      meta,
      path,
      install,
      browse,
      remove,
      reset,
      signature: "",
    });
    select.addEventListener("change", renderModels);
  }
}

function renderModels() {
  if (!modelSnapshot) return;
  byId("model-setup-hint").hidden = modelSnapshot.active.every(
    (active) => active.exists,
  );
  const busy = modelActionPending || downloadBusy() || modelSnapshot.job_busy;
  for (const [kind, controls] of modelGroups) {
    const assets = modelSnapshot.catalog.filter((asset) => asset.kind === kind);
    const active = modelSnapshot.active.find((active) => active.kind === kind);
    const signature = JSON.stringify(
      assets.map((asset) => [asset.id, asset.path]),
    );
    if (signature !== controls.signature) {
      const chosen = controls.select.value;
      controls.select.replaceChildren(
        ...assets.map(
          (asset) =>
            new Option(
              `${asset.label} · ${formatBytes(assetBytes(asset))}${asset.path ? " · installed" : ""}`,
              asset.id,
            ),
        ),
      );
      const selected =
        assets.find((asset) => asset.id === chosen) ||
        assets.find((asset) => asset.path === active?.path) ||
        assets.find((asset) =>
          ["whisper-small", "qwen-3b"].includes(asset.id),
        ) ||
        assets[0];
      controls.select.value = selected?.id || "";
      controls.signature = signature;
    }
    const asset = assets.find((asset) => asset.id === controls.select.value);
    const inUse = asset?.path && asset.path === active?.path;
    controls.path.textContent = `Selected${active?.exists ? "" : " · missing"}: ${active?.path || "No file selected"}`;
    controls.requirements.textContent =
      asset?.notes ||
      (kind === "llama_engine"
        ? "Choose a backend for your graphics hardware, or CPU to run without a GPU."
        : "");
    controls.requirements.hidden = !controls.requirements.textContent;
    controls.meta.textContent = asset
      ? `${asset.license} · ${asset.source}`
      : "No bundled download for this system and architecture. Browse to use a local engine.";
    controls.install.textContent = inUse
      ? "Selected"
      : asset?.path
        ? "Use model / engine"
        : "Download & use";
    controls.install.disabled = busy || !asset || Boolean(inUse);
    controls.select.disabled = busy || !assets.length;
    controls.browse.disabled = busy;
    controls.reset.disabled = busy;
    controls.remove.disabled = busy || !asset?.path;
  }
  byId("models-directory").textContent =
    `Download folder: ${modelSnapshot.directory}`;
  const transfer = modelSnapshot.download;
  const hasTransfer = Boolean(transfer.id);
  byId("model-transfer").hidden = !hasTransfer;
  const asset = modelSnapshot.catalog.find((asset) => asset.id === transfer.id);
  const percent = transfer.total
    ? Math.min(100, Math.floor((transfer.received / transfer.total) * 100))
    : 0;
  const transferText = {
    downloading: `${asset?.label || "Downloading"}: ${percent}% · ${formatBytes(transfer.received)} / ${formatBytes(transfer.total)}`,
    installing: "Download verified. Installing…",
    cancelling: "Cancelling download…",
    done: "Download installed and selected. Ready to use.",
    cancelled: "Download cancelled. Temporary files removed.",
    failed: transfer.error || "Download failed. Please retry.",
  };
  byId("model-transfer-status").textContent =
    transferText[transfer.stage] || "";
  byId("model-transfer-progress").value = percent;
  byId("model-transfer-progress").hidden = !downloadBusy();
  byId("cancel-model-download").hidden = !downloadBusy();
  byId("cancel-model-download").disabled =
    modelActionPending || transfer.stage === "cancelling";
}

export async function refreshModels() {
  if (window.lovelaceWeb) return;
  clearTimeout(modelRefreshTimer);
  const generation = ++modelRefreshGeneration;
  try {
    const snapshot = await invoke("get_models");
    if (generation !== modelRefreshGeneration) return;
    modelSnapshot = snapshot;
    renderModels();
  } catch (error) {
    if (generation === modelRefreshGeneration)
      modelsStatus.textContent = `Could not load models. ${error}`;
  } finally {
    if (
      generation === modelRefreshGeneration &&
      (workspace.dataset.view === "settings" || downloadBusy())
    )
      modelRefreshTimer = setTimeout(refreshModels, 750);
  }
}

async function modelAction(command, args) {
  if (modelActionPending) return;
  modelActionPending = true;
  modelsStatus.textContent = "";
  renderModels();
  try {
    await invoke(command, args);
    modelsStatus.textContent =
      command === "download_model"
        ? "Download started. You can cancel it below."
        : command === "delete_model"
          ? "Download deleted."
          : command === "cancel_model_download"
            ? "Cancelling…"
            : "Selection saved.";
  } catch (error) {
    modelsStatus.textContent = String(error);
  } finally {
    modelActionPending = false;
    await refreshModels();
  }
}

async function browseModel(kind) {
  if (modelActionPending || downloadBusy() || modelSnapshot?.job_busy) return;
  modelActionPending = true;
  renderModels();
  let path;
  try {
    path = await invoke("pick_model_file", { kind });
  } catch (error) {
    modelsStatus.textContent = String(error);
  } finally {
    modelActionPending = false;
    renderModels();
  }
  if (path) await modelAction("use_model_path", { kind, path });
}

if (!window.lovelaceWeb) {
  setupModelControls();
  byId("cancel-model-download").addEventListener(
    "click",
    () => void modelAction("cancel_model_download", {}),
  );
  deleteModelDialog.addEventListener("close", () => {
    const id = pendingModelDeletion;
    pendingModelDeletion = null;
    if (deleteModelDialog.returnValue === "delete" && id)
      void modelAction("delete_model", { id });
  });
}
