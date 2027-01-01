mod install;
use install::{copy_verified, extract_archive, merge_runtime_files};

use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use anyhow::{Context, Result, bail, ensure};
use lovelace::{Language, ProcessingOptions, TranscriptionOptions};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Kind {
    WhisperModel,
    LlamaModel,
    WhisperEngine,
    LlamaEngine,
}

impl Kind {
    const ALL: [Self; 4] = [
        Self::WhisperModel,
        Self::LlamaModel,
        Self::WhisperEngine,
        Self::LlamaEngine,
    ];

    fn default_path(self, root: &Path) -> PathBuf {
        root.join(match self {
            Self::WhisperModel => "models/ggml-small-q5_1.bin",
            Self::LlamaModel => "models/qwen2.5-3b-instruct-q4_k_m.gguf",
            Self::WhisperEngine if cfg!(windows) => "engines/whisper/Release/whisper-cli.exe",
            Self::WhisperEngine => "engines/whisper/Release/whisper-cli",
            Self::LlamaEngine if cfg!(windows) => "engines/llama/llama-server.exe",
            Self::LlamaEngine => "engines/llama/llama-server",
        })
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Asset {
    id: String,
    kind: Kind,
    label: String,
    platform: String,
    #[serde(default = "default_architecture")]
    architecture: String,
    #[serde(default)]
    backend: String,
    #[serde(default)]
    notes: String,
    url: String,
    sha256: String,
    size: u64,
    filename: String,
    executable: Option<String>,
    source: String,
    license: String,
    #[serde(default)]
    runtimes: Vec<DownloadFile>,
}

#[derive(Clone, Deserialize, Serialize)]
struct DownloadFile {
    url: String,
    sha256: String,
    size: u64,
    filename: String,
}

fn default_architecture() -> String {
    "x86_64".into()
}

impl Asset {
    fn download_size(&self) -> u64 {
        self.size + self.runtimes.iter().map(|file| file.size).sum::<u64>()
    }

    fn files(&self) -> Vec<DownloadFile> {
        let mut files = vec![DownloadFile {
            url: self.url.clone(),
            sha256: self.sha256.clone(),
            size: self.size,
            filename: self.filename.clone(),
        }];
        files.extend(self.runtimes.iter().cloned());
        files
    }
}

fn catalog_for(platform: &str, architecture: &str) -> Vec<Asset> {
    let assets: Vec<Asset> = serde_json::from_str(include_str!("model-catalog.json"))
        .expect("Invalid bundled model catalog");
    assets
        .into_iter()
        .filter(|asset| {
            asset.platform == "all"
                || (asset.platform == platform && asset.architecture == architecture)
        })
        .collect()
}

fn catalog() -> Vec<Asset> {
    catalog_for(std::env::consts::OS, std::env::consts::ARCH)
}

#[derive(Clone, Default, Serialize)]
struct Download {
    id: String,
    stage: String,
    received: u64,
    total: u64,
    error: Option<String>,
}

impl Download {
    fn busy(&self) -> bool {
        matches!(
            self.stage.as_str(),
            "downloading" | "installing" | "cancelling"
        )
    }
}

#[derive(Default)]
struct Inner {
    paths: HashMap<Kind, PathBuf>,
    download: Download,
}

pub(super) struct ModelStore {
    root: PathBuf,
    directory: PathBuf,
    config: PathBuf,
    inner: Mutex<Inner>,
    cancel: AtomicBool,
}

#[derive(Serialize)]
struct InstalledAsset {
    #[serde(flatten)]
    asset: Asset,
    path: Option<PathBuf>,
    download_size: u64,
}

#[derive(Serialize)]
struct ActivePath {
    kind: Kind,
    path: PathBuf,
    exists: bool,
}

#[derive(Serialize)]
pub(super) struct Snapshot {
    catalog: Vec<InstalledAsset>,
    active: Vec<ActivePath>,
    download: Download,
    directory: PathBuf,
    job_busy: bool,
}

fn find_executable(directory: &Path, name: &str) -> Result<PathBuf> {
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_file() && entry.file_name() == name {
            return Ok(entry.path());
        }
        if ty.is_dir() {
            if let Ok(path) = find_executable(&entry.path(), name) {
                return Ok(path);
            }
        }
    }
    bail!("The engine archive does not contain {name}")
}

fn asset_path(directory: &Path, asset: &Asset) -> Result<PathBuf> {
    let path = if let Some(name) = &asset.executable {
        find_executable(directory, name)?
    } else {
        directory.join(&asset.filename)
    };
    ensure!(super::is_regular_file(&path), "Model file is unavailable");
    Ok(path)
}

fn validate_path(kind: Kind, path: &Path) -> Result<PathBuf> {
    let path = path
        .canonicalize()
        .context("The selected file is unavailable")?;
    ensure!(path.is_file(), "Select a file, not a folder");
    match kind {
        Kind::WhisperModel | Kind::LlamaModel => {
            let mut magic = [0; 4];
            fs::File::open(&path)?
                .read_exact(&mut magic)
                .context("The model file is incomplete")?;
            let expected = if kind == Kind::WhisperModel {
                *b"lmgg"
            } else {
                *b"GGUF"
            };
            ensure!(
                magic == expected,
                "Select a compatible {} model",
                if kind == Kind::WhisperModel {
                    "Whisper GGML .bin"
                } else {
                    "GGUF"
                }
            );
        }
        _ => {
            #[cfg(windows)]
            ensure!(
                path.extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("exe")),
                "Select an engine executable (.exe)"
            );
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                ensure!(
                    fs::metadata(&path)?.permissions().mode() & 0o111 != 0,
                    "The engine file is not executable"
                );
            }
        }
    }
    Ok(path)
}

impl ModelStore {
    pub(super) fn new(root: PathBuf, directory: PathBuf, config: PathBuf) -> Result<Self> {
        let paths = match fs::File::open(&config) {
            Ok(file) => serde_json::from_reader(file).context("Could not read model settings")?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => HashMap::new(),
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            root,
            directory,
            config,
            inner: Mutex::new(Inner {
                paths,
                ..Inner::default()
            }),
            cancel: AtomicBool::new(false),
        })
    }

    fn path(&self, inner: &Inner, kind: Kind) -> PathBuf {
        inner
            .paths
            .get(&kind)
            .cloned()
            .unwrap_or_else(|| kind.default_path(&self.root))
    }

    pub(super) fn processing_options(&self, language: Option<Language>) -> ProcessingOptions {
        let inner = self.inner.lock().unwrap();
        let mut options = ProcessingOptions::desktop(&self.root, language);
        options.transcription.set_paths(
            self.path(&inner, Kind::WhisperEngine),
            self.path(&inner, Kind::WhisperModel),
        );
        options.set_summary_paths(
            self.path(&inner, Kind::LlamaEngine),
            self.path(&inner, Kind::LlamaModel),
        );
        options
    }

    pub(super) fn transcription_options(&self, language: Option<Language>) -> TranscriptionOptions {
        self.processing_options(language).transcription
    }

    pub(super) fn downloading(&self) -> bool {
        self.inner.lock().unwrap().download.busy()
    }

    fn snapshot(&self, job_busy: bool) -> Snapshot {
        let inner = self.inner.lock().unwrap();
        Snapshot {
            catalog: catalog()
                .into_iter()
                .map(|asset| {
                    let path = asset_path(&self.directory.join(&asset.id), &asset)
                        .and_then(|path| Ok(path.canonicalize()?))
                        .ok();
                    let download_size = asset.download_size();
                    InstalledAsset {
                        asset,
                        path,
                        download_size,
                    }
                })
                .collect(),
            active: Kind::ALL
                .into_iter()
                .map(|kind| {
                    let path = self.path(&inner, kind);
                    let path = path.canonicalize().unwrap_or(path);
                    let exists = path.is_file();
                    ActivePath { kind, path, exists }
                })
                .collect(),
            download: inner.download.clone(),
            directory: self.directory.clone(),
            job_busy,
        }
    }

    fn save_paths(&self, paths: &HashMap<Kind, PathBuf>) -> Result<()> {
        let parent = self
            .config
            .parent()
            .context("Model settings folder is unavailable")?;
        fs::create_dir_all(parent)?;
        let mut file = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer_pretty(file.as_file_mut(), paths)?;
        file.as_file().sync_all()?;
        file.persist(&self.config)
            .context("Could not save model settings")?;
        Ok(())
    }

    fn select(&self, kind: Kind, path: Option<PathBuf>) -> Result<()> {
        let mut inner = self.inner.lock().unwrap();
        ensure!(
            !inner.download.busy(),
            "Wait for the download to finish or cancel it first"
        );
        let mut paths = inner.paths.clone();
        if let Some(path) = path {
            paths.insert(kind, validate_path(kind, &path)?);
        } else {
            paths.remove(&kind);
        }
        self.save_paths(&paths)?;
        inner.paths = paths;
        inner.download = Download::default();
        Ok(())
    }

    fn remove(&self, id: &str) -> Result<()> {
        let asset = catalog()
            .into_iter()
            .find(|asset| asset.id == id)
            .context("Unknown download")?;
        let mut inner = self.inner.lock().unwrap();
        ensure!(
            !inner.download.busy(),
            "Wait for the download to finish or cancel it first"
        );
        // Only catalog IDs can name a managed directory. Never delete a user-selected path.
        let root = self.directory.canonicalize()?;
        let directory = root.join(&asset.id);
        ensure!(
            fs::symlink_metadata(&directory)?.is_dir() && directory.canonicalize()? == directory,
            "Invalid managed model folder"
        );
        let installed = asset_path(&directory, &asset)?;
        let mut paths = inner.paths.clone();
        if self.path(&inner, asset.kind).canonicalize().ok() == installed.canonicalize().ok() {
            paths.remove(&asset.kind);
            self.save_paths(&paths)?;
            inner.paths = paths;
        }
        fs::remove_dir_all(directory).context("Could not delete the download")?;
        if inner.download.id == id {
            inner.download = Download::default();
        }
        Ok(())
    }

    fn check_cancelled(&self) -> Result<()> {
        ensure!(!self.cancel.load(Ordering::Relaxed), "Download cancelled");
        Ok(())
    }

    fn install(&self, asset: &Asset) -> Result<()> {
        fs::create_dir_all(&self.directory)?;
        let staging = tempfile::Builder::new()
            .prefix(".download-")
            .tempdir_in(&self.directory)?;
        let agent = ureq::Agent::config_builder()
            .https_only(true)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_per_read(Some(Duration::from_secs(15)))
            .build()
            .new_agent();
        let files = asset.files();
        let mut offset = 0;
        for (index, file) in files.iter().enumerate() {
            self.check_cancelled()?;
            let archive = staging.path().join(format!("download-{index}"));
            let mut response = agent
                .get(&file.url)
                .header("User-Agent", "Lovelace model manager")
                .call()
                .with_context(|| {
                    format!(
                        "Could not download {}. Check your internet connection",
                        file.filename
                    )
                })?;
            copy_verified(
                response.body_mut().as_reader(),
                fs::File::create(&archive)?,
                file.size,
                &file.sha256,
                |received| {
                    self.check_cancelled()?;
                    self.inner.lock().unwrap().download.received = offset + received;
                    Ok(())
                },
            )?;
            offset += file.size;
        }
        self.check_cancelled()?;
        self.inner.lock().unwrap().download.stage = "installing".into();
        let extracted = staging.path().join("files");
        fs::create_dir(&extracted)?;
        let archive = staging.path().join("download-0");
        if asset.executable.is_some() {
            extract_archive(
                &archive,
                &extracted,
                asset.filename.ends_with(".zip"),
                || self.check_cancelled(),
            )?;
        } else {
            fs::rename(&archive, extracted.join(&asset.filename))?;
        }
        let path = asset_path(&extracted, asset)?;
        // CUDA runtime packages have different top-level folders on Linux.
        // Collect their library files beside llama-server, whose rpath is $ORIGIN.
        for (index, file) in files.iter().enumerate().skip(1) {
            let runtime = staging.path().join(format!("runtime-{index}"));
            fs::create_dir(&runtime)?;
            extract_archive(
                &staging.path().join(format!("download-{index}")),
                &runtime,
                file.filename.ends_with(".zip"),
                || self.check_cancelled(),
            )?;
            merge_runtime_files(
                &runtime,
                path.parent().context("Engine folder is unavailable")?,
                || self.check_cancelled(),
            )?;
        }
        validate_path(asset.kind, &path)?;
        self.check_cancelled()?;
        let destination = self.directory.join(&asset.id);
        ensure!(
            !destination.exists(),
            "This download is already installed. Delete it before downloading again"
        );
        fs::rename(&extracted, &destination)?;
        // Resolve only after moving the staging folder; temporary paths are never persisted.
        let installed = asset_path(&destination, asset)?.canonicalize()?;
        let mut inner = self.inner.lock().unwrap();
        let mut paths = inner.paths.clone();
        paths.insert(asset.kind, installed);
        self.save_paths(&paths).context(
            "Download installed, but could not activate it. Select Use in Settings to retry",
        )?;
        inner.paths = paths;
        Ok(())
    }

    fn start(self: &Arc<Self>, id: &str) -> Result<()> {
        let asset = catalog()
            .into_iter()
            .find(|asset| asset.id == id)
            .context("Unknown download")?;
        let mut inner = self.inner.lock().unwrap();
        ensure!(!inner.download.busy(), "A download is already in progress");
        ensure!(
            !self.directory.join(&asset.id).exists(),
            "This download is already installed"
        );
        self.cancel.store(false, Ordering::Relaxed);
        inner.download = Download {
            id: asset.id.clone(),
            stage: "downloading".into(),
            total: asset.download_size(),
            ..Download::default()
        };
        let store = Arc::clone(self);
        if let Err(error) = std::thread::Builder::new()
            .name("model-download".into())
            .spawn(move || {
                let result = store.install(&asset);
                let mut inner = store.inner.lock().unwrap();
                match result {
                    Ok(()) => {
                        inner.download.stage = "done".into();
                        inner.download.error = None;
                    }
                    Err(error) => {
                        inner.download.stage = if store.cancel.load(Ordering::Relaxed) {
                            "cancelled"
                        } else {
                            "failed"
                        }
                        .into();
                        inner.download.error = Some(format!("{error:#}"));
                    }
                }
            })
        {
            inner.download.stage = "failed".into();
            inner.download.error = Some(error.to_string());
            return Err(error.into());
        }
        Ok(())
    }
}

#[tauri::command]
pub(super) fn get_models(state: State<'_, super::Desktop>) -> Snapshot {
    let job = state.job.lock().unwrap();
    state.models.snapshot(job.status.phase.busy())
}

#[tauri::command]
pub(super) fn download_model(id: String, state: State<'_, super::Desktop>) -> Result<(), String> {
    let job = state.job.lock().unwrap();
    if job.status.phase.busy() {
        return Err("Wait for the active job to finish".into());
    }
    state.models.start(&id).map_err(super::error_message)
}

#[tauri::command]
pub(super) fn cancel_model_download(state: State<'_, super::Desktop>) {
    let mut inner = state.models.inner.lock().unwrap();
    if inner.download.busy() {
        state.models.cancel.store(true, Ordering::Relaxed);
        inner.download.stage = "cancelling".into();
    }
}

#[tauri::command]
pub(super) fn use_model_path(
    kind: Kind,
    path: Option<PathBuf>,
    state: State<'_, super::Desktop>,
) -> Result<(), String> {
    let job = state.job.lock().unwrap();
    if job.status.phase.busy() {
        return Err("Wait for the active job to finish".into());
    }
    state
        .models
        .select(kind, path)
        .map_err(super::error_message)
}

#[tauri::command]
pub(super) async fn delete_model(
    id: String,
    state: State<'_, super::Desktop>,
) -> Result<(), String> {
    let models = Arc::clone(&state.models);
    let job = Arc::clone(&state.job);
    tauri::async_runtime::spawn_blocking(move || {
        let job = job.lock().unwrap();
        ensure!(
            !job.status.phase.busy(),
            "Wait for the active job to finish"
        );
        models.remove(&id)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(super::error_message)
}

#[tauri::command]
pub(super) async fn pick_model_file(
    kind: Kind,
    window: tauri::WebviewWindow,
) -> Result<Option<PathBuf>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Select a local model or engine");
        let dialog = match kind {
            Kind::WhisperModel => dialog.add_filter("Whisper model", &["bin"]),
            Kind::LlamaModel => dialog.add_filter("GGUF model", &["gguf"]),
            _ if cfg!(windows) => dialog.add_filter("Engine executable", &["exe"]),
            _ => dialog,
        };
        dialog
            .blocking_pick_file()
            .map(|file| file.into_path())
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests;
