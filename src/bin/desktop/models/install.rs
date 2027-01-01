use std::{
    fs,
    io::{Read, Write},
    path::Path,
};

use anyhow::{Context, Result, ensure};
use sha2::{Digest, Sha256};

pub(super) fn copy_verified(
    mut reader: impl Read,
    mut output: fs::File,
    size: u64,
    checksum: &str,
    mut progress: impl FnMut(u64) -> Result<()>,
) -> Result<()> {
    let mut hasher = Sha256::new();
    let mut received = 0;
    let mut buffer = [0; 128 * 1024];
    loop {
        progress(received)?;
        let count = reader
            .read(&mut buffer)
            .context("Download interrupted. Retry to download again")?;
        if count == 0 {
            break;
        }
        received += count as u64;
        ensure!(received <= size, "Downloaded file is larger than expected");
        output
            .write_all(&buffer[..count])
            .context("Could not write download. Check available disk space")?;
        hasher.update(&buffer[..count]);
    }
    ensure!(
        received == size,
        "Incomplete download: expected {size} bytes, received {received}"
    );
    ensure!(
        format!("{:x}", hasher.finalize()) == checksum,
        "Download checksum did not match. Please retry"
    );
    output.sync_all()?;
    Ok(())
}

pub(super) fn merge_runtime_files(
    directory: &Path,
    destination: &Path,
    check: impl Fn() -> Result<()> + Copy,
) -> Result<()> {
    for entry in fs::read_dir(directory)? {
        check()?;
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            merge_runtime_files(&entry.path(), destination, check)?;
        } else {
            ensure!(ty.is_file(), "Unexpected link in runtime package");
            let target = destination.join(entry.file_name());
            ensure!(
                !target.try_exists()?,
                "Runtime package would overwrite {}",
                target.display()
            );
            fs::rename(entry.path(), target)?;
        }
    }
    Ok(())
}

pub(super) fn extract_archive(
    archive: &Path,
    destination: &Path,
    zipped: bool,
    check: impl Fn() -> Result<()>,
) -> Result<()> {
    if zipped {
        let mut zip = zip::ZipArchive::new(fs::File::open(archive)?)?;
        for index in 0..zip.len() {
            check()?;
            let mut entry = zip.by_index(index)?;
            let path = entry.enclosed_name().context("Invalid archive path")?;
            ensure!(!entry.is_symlink(), "Unexpected link in engine ZIP");
            let path = destination.join(path);
            if entry.is_dir() {
                fs::create_dir_all(path)?;
            } else {
                fs::create_dir_all(path.parent().context("Invalid archive path")?)?;
                std::io::copy(&mut entry, &mut fs::File::create(path)?)?;
            }
        }
    } else {
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(fs::File::open(archive)?));
        for entry in tar.entries()? {
            check()?;
            ensure!(
                entry?.unpack_in(destination)?,
                "Invalid engine archive path"
            );
        }
    }
    Ok(())
}
