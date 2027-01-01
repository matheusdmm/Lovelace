use std::io::Write;

use sha2::{Digest, Sha256};

use super::*;

fn store(root: &Path) -> ModelStore {
    ModelStore::new(
        root.into(),
        root.join("managed"),
        root.join("config/models.json"),
    )
    .unwrap()
}

#[test]
fn catalog_has_unique_pinned_urls_and_checksums() {
    let mut ids = std::collections::HashSet::new();
    let assets: Vec<Asset> = serde_json::from_str(include_str!("model-catalog.json")).unwrap();
    for asset in assets {
        assert!(ids.insert(asset.id.clone()));
        for file in asset.files() {
            assert!(file.url.starts_with("https://"));
            assert!(!file.url.contains("/main/"));
            assert_eq!(file.sha256.len(), 64);
            assert!(file.sha256.bytes().all(|byte| byte.is_ascii_hexdigit()));
            assert!(file.size > 0);
        }
    }
}

#[test]
fn engine_choices_match_platform_and_architecture_and_include_cpu_fallback() {
    for platform in ["windows", "linux"] {
        for architecture in ["x86_64", "aarch64"] {
            let assets = catalog_for(platform, architecture);
            let engines: Vec<_> = assets
                .iter()
                .filter(|asset| asset.kind == Kind::LlamaEngine)
                .collect();
            assert!(
                engines
                    .iter()
                    .all(|asset| asset.platform == platform && asset.architecture == architecture)
            );
            for backend in ["cpu", "vulkan"] {
                assert!(
                    engines.iter().any(|asset| asset.backend == backend),
                    "Missing {backend} on {platform} {architecture}"
                );
            }
            for asset in &engines {
                assert!(!asset.notes.is_empty());
                if asset.backend.starts_with("cuda-") {
                    assert_eq!(asset.runtimes.len(), 1);
                    assert!(asset.runtimes[0].filename.starts_with("cudart-llama-"));
                    assert_eq!(asset.download_size(), asset.size + asset.runtimes[0].size);
                }
            }
            if architecture == "x86_64" {
                for backend in ["rocm", "openvino"] {
                    assert!(engines.iter().any(|asset| asset.backend == backend));
                }
                assert!(
                    engines
                        .iter()
                        .any(|asset| asset.backend.starts_with("sycl"))
                );
                // Keep IDs used by existing installations and saved paths.
                assert!(
                    engines
                        .iter()
                        .any(|asset| asset.id == format!("llama-b12289-{platform}"))
                );
            }
        }
    }
    assert!(
        catalog_for("linux", "riscv64")
            .iter()
            .all(|asset| asset.platform == "all")
    );
}

#[test]
fn cuda_runtime_libraries_are_merged_beside_the_engine_without_overwriting_it() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let engine = temp.path().join("engine/bin");
    let runtime = temp.path().join("runtime/cudart-llama-b12289");
    fs::create_dir_all(&engine)?;
    fs::create_dir_all(&runtime)?;
    fs::write(engine.join("llama-server"), b"engine")?;
    for file in ["libcudart.so.12", "libcublas.so.12", "libcublasLt.so.12"] {
        fs::write(runtime.join(file), b"library")?;
    }
    merge_runtime_files(&temp.path().join("runtime"), &engine, || Ok(()))?;
    assert_eq!(fs::read(engine.join("libcublas.so.12"))?, b"library");
    assert_eq!(fs::read(engine.join("llama-server"))?, b"engine");
    fs::write(runtime.join("llama-server"), b"overwrite")?;
    assert!(merge_runtime_files(&runtime, &engine, || Ok(())).is_err());
    assert_eq!(fs::read(engine.join("llama-server"))?, b"engine");
    assert!(merge_runtime_files(&runtime, &engine, || bail!("Cancelled")).is_err());
    Ok(())
}

#[test]
fn selections_persist_and_invalid_or_missing_files_leave_settings_unchanged() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let store = store(temp.path());
    let whisper = temp.path().join("my-whisper.bin");
    let llama = temp.path().join("my-summary.gguf");
    fs::write(&whisper, b"lmgg-whisper")?;
    fs::write(&llama, b"GGUF-summary")?;
    store.select(Kind::WhisperModel, Some(whisper.clone()))?;
    store.select(Kind::LlamaModel, Some(llama.clone()))?;
    assert!(
        store
            .select(Kind::LlamaModel, Some(whisper.clone()))
            .is_err()
    );
    assert!(
        store
            .select(Kind::WhisperModel, Some(temp.path().join("missing")))
            .is_err()
    );
    let reopened = self::store(temp.path());
    let snapshot = reopened.snapshot(false);
    assert_eq!(
        snapshot
            .active
            .iter()
            .find(|path| path.kind == Kind::WhisperModel)
            .unwrap()
            .path,
        whisper.canonicalize()?
    );
    assert_eq!(
        snapshot
            .active
            .iter()
            .find(|path| path.kind == Kind::LlamaModel)
            .unwrap()
            .path,
        llama.canonicalize()?
    );
    reopened.select(Kind::WhisperModel, None)?;
    assert!(whisper.is_file());
    assert!(
        !self::store(temp.path())
            .inner
            .lock()
            .unwrap()
            .paths
            .contains_key(&Kind::WhisperModel)
    );
    Ok(())
}

#[test]
fn deletion_is_limited_to_catalog_downloads_and_preserves_external_files() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let store = store(temp.path());
    let asset = catalog()
        .into_iter()
        .find(|asset| asset.id == "whisper-tiny")
        .unwrap();
    let directory = store.directory.join(&asset.id);
    fs::create_dir_all(&directory)?;
    let managed = directory.join(&asset.filename);
    fs::write(&managed, b"lmgg-managed")?;
    let external = temp.path().join("external.bin");
    fs::write(&external, b"lmgg-external")?;
    store.select(Kind::WhisperModel, Some(external.clone()))?;
    assert!(store.remove("../external.bin").is_err());
    store.remove(&asset.id)?;
    assert!(external.is_file());
    assert_eq!(
        store.inner.lock().unwrap().paths[&Kind::WhisperModel],
        external.canonicalize()?
    );
    fs::create_dir_all(&directory)?;
    fs::write(&managed, b"lmgg-managed")?;
    store.select(Kind::WhisperModel, Some(managed))?;
    store.remove(&asset.id)?;
    assert!(!directory.exists());
    assert!(
        !store
            .inner
            .lock()
            .unwrap()
            .paths
            .contains_key(&Kind::WhisperModel)
    );
    Ok(())
}

#[test]
fn streaming_rejects_truncation_corruption_oversize_and_cancellation() -> Result<()> {
    let data = b"GGUF-test-model";
    let checksum = format!("{:x}", Sha256::digest(data));
    let temp = tempfile::tempdir()?;
    let output = || fs::File::create(temp.path().join("download")).unwrap();
    let mut received = 0;
    copy_verified(&data[..], output(), data.len() as u64, &checksum, |bytes| {
        received = bytes;
        Ok(())
    })?;
    assert_eq!(received, data.len() as u64);
    assert!(
        copy_verified(&data[..4], output(), data.len() as u64, &checksum, |_| Ok(
            ()
        ))
        .is_err()
    );
    assert!(
        copy_verified(
            &data[..],
            output(),
            data.len() as u64,
            &"0".repeat(64),
            |_| Ok(())
        )
        .is_err()
    );
    assert!(copy_verified(&data[..], output(), 1, &checksum, |_| Ok(())).is_err());
    assert!(
        copy_verified(
            &data[..],
            output(),
            data.len() as u64,
            &checksum,
            |_| bail!("Cancelled")
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn zip_extraction_preserves_engine_libraries_and_rejects_traversal() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let archive = temp.path().join("engine.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&archive)?);
    for name in ["Release/whisper-cli.exe", "Release/whisper.dll"] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())?;
        zip.write_all(b"engine")?;
    }
    zip.finish()?;
    let destination = temp.path().join("installed");
    fs::create_dir(&destination)?;
    extract_archive(&archive, &destination, true, || Ok(()))?;
    assert!(find_executable(&destination, "whisper-cli.exe")?.is_file());
    assert!(destination.join("Release/whisper.dll").is_file());
    let mut zip = zip::ZipWriter::new(fs::File::create(&archive)?);
    zip.start_file("../outside", zip::write::SimpleFileOptions::default())?;
    zip.write_all(b"invalid")?;
    zip.finish()?;
    assert!(extract_archive(&archive, &destination, true, || Ok(())).is_err());
    assert!(!temp.path().join("outside").exists());
    Ok(())
}

#[test]
fn download_blocks_mutations_and_job_launches() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let store = Arc::new(store(temp.path()));
    store.inner.lock().unwrap().download.stage = "downloading".into();
    assert!(store.downloading());
    assert!(store.select(Kind::WhisperModel, None).is_err());
    assert!(store.start("whisper-tiny").is_err());
    let desktop = super::super::Desktop {
        root: temp.path().into(),
        models: store,
        job: Arc::default(),
        level: Arc::default(),
        audio_inputs: Mutex::default(),
    };
    assert!(
        desktop
            .launch(super::super::Phase::Preparing, |_| Ok(()))
            .is_err()
    );
    Ok(())
}

#[test]
#[ignore = "Downloads official engines and Whisper Tiny; requires internet"]
fn official_downloads_install_and_select_working_engines() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let store = store(temp.path());
    for asset in catalog().into_iter().filter(|asset| {
        asset.id == "whisper-tiny"
            || asset.kind == Kind::WhisperEngine
            || (asset.kind == Kind::LlamaEngine && asset.backend == "cpu")
    }) {
        store
            .install(&asset)
            .with_context(|| format!("Could not install {}", asset.id))?;
        let snapshot = store.snapshot(false);
        let path = &snapshot
            .active
            .iter()
            .find(|path| path.kind == asset.kind)
            .unwrap()
            .path;
        assert!(path.is_file());
        assert!(!path.to_string_lossy().contains(".download-"));
        if asset.executable.is_some() {
            let mut command = std::process::Command::new(path);
            command.arg("--help");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x08000000);
            }
            let output = command.output()?;
            ensure!(
                output.status.success(),
                "Engine could not start: {:?}: {}",
                output.status,
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }
    assert!(!fs::read_dir(&store.directory)?.any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(".download-")
    }));
    Ok(())
}
