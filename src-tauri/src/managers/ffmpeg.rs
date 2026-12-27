//! Reads what the built-in decoder cannot, through an installed `ffmpeg`.
//!
//! Free of Tauri so it can be tested alone.

use crate::audio_toolkit::{decode_audio_file, read_wav_samples};
use crate::managers::link_import::{find_program, TempDownload};
use crate::managers::transcription::panic_payload_message;
use anyhow::{anyhow, Result};
use log::warn;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
const EXE: &str = "ffmpeg.exe";
#[cfg(not(target_os = "windows"))]
const EXE: &str = "ffmpeg";

const POLL: Duration = Duration::from_millis(50);

/// Set on quit, so that no conversion outlives the app.
static QUITTING: AtomicBool = AtomicBool::new(false);
/// Conversions with a child that may still be running.
static RUNNING: AtomicUsize = AtomicUsize::new(0);

pub fn find_ffmpeg() -> Option<std::path::PathBuf> {
    find_program(EXE)
}

/// Stops running conversions and waits, at most `limit`, for them to end.
pub fn shutdown(limit: Duration) {
    QUITTING.store(true, Ordering::Release);
    let deadline = Instant::now() + limit;
    while RUNNING.load(Ordering::Acquire) > 0 && Instant::now() < deadline {
        thread::sleep(POLL / 5);
    }
}

/// The samples of `path` as 16 kHz mono. `ffmpeg` is only asked when the
/// built-in decoder fails; its temporary file goes into `temp`.
pub fn decode(
    path: &Path,
    ffmpeg: Option<&Path>,
    temp: &Path,
    cancel: &AtomicBool,
) -> Result<Vec<f32>> {
    // A malformed file may panic the decoder.
    let error = match catch_unwind(AssertUnwindSafe(|| decode_audio_file(path))) {
        Ok(Ok(samples)) => return Ok(samples),
        Ok(Err(error)) => error,
        Err(payload) => anyhow!(
            "Failed to read the file: {}",
            panic_payload_message(payload.as_ref())
        ),
    };
    // A missing file is not a matter of its format.
    if !path.is_file() {
        return Err(error);
    }
    let Some(ffmpeg) = ffmpeg else {
        return Err(anyhow!("ffmpeg-missing"));
    };
    convert(ffmpeg, path, temp, cancel).map_err(|converting| {
        // The decoder's reason says more about the file than an exit code.
        warn!("ffmpeg could not read {}: {converting}", path.display());
        error
    })
}

fn convert(ffmpeg: &Path, input: &Path, temp: &Path, cancel: &AtomicBool) -> Result<Vec<f32>> {
    // Absolute, so a file name is never read as an option or a protocol.
    let input = std::path::absolute(input)?;
    let folder = TempDownload::new(temp)?;
    let output = folder.path().join("audio.wav");
    let mut command = Command::new(ffmpeg);
    command
        // A playlist file must not make ffmpeg fetch from the network.
        .args(["-nostdin", "-protocol_whitelist", "file,crypto,data", "-i"])
        .arg(&input)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"])
        .args(["-f", "wav"])
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    run_counted(command, cancel)?;
    read_wav_samples(&output)
}

/// Runs a conversion to its end, unless it is cancelled or the app quits.
pub fn run_counted(command: Command, cancel: &AtomicBool) -> Result<()> {
    RUNNING.fetch_add(1, Ordering::AcqRel);
    let result = run(command, cancel);
    RUNNING.fetch_sub(1, Ordering::AcqRel);
    result
}

fn run(mut command: Command, cancel: &AtomicBool) -> Result<()> {
    let stopped = || cancel.load(Ordering::Acquire) || QUITTING.load(Ordering::Acquire);
    if stopped() {
        return Err(anyhow!("cancelled"));
    }
    let mut child = command.spawn()?;
    loop {
        if stopped() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(anyhow!("cancelled"));
        }
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(anyhow!("ffmpeg failed: {status}"))
            };
        }
        thread::sleep(POLL);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::audio_toolkit::save_wav_file;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    struct Setup {
        root: tempfile::TempDir,
        ffmpeg: PathBuf,
        temp: PathBuf,
    }

    /// A fake `ffmpeg` that notes its arguments, then runs `body` with the
    /// output path in `$out`.
    fn setup(body: &str) -> Setup {
        let root = tempfile::tempdir().unwrap();
        let ffmpeg = root.path().join(EXE);
        let script = format!(
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$(dirname \"$0\")/args\"\n\
             for out; do :; done\n{body}\n"
        );
        fs::write(&ffmpeg, script).unwrap();
        fs::set_permissions(&ffmpeg, fs::Permissions::from_mode(0o755)).unwrap();
        let temp = root.path().join("temp");
        Setup { root, ffmpeg, temp }
    }

    fn unreadable(setup: &Setup) -> PathBuf {
        let path = setup.root.path().join("clip.wma");
        fs::write(&path, "not audio").unwrap();
        path
    }

    fn run_decode(setup: &Setup, path: &Path, ffmpeg: bool) -> Result<Vec<f32>> {
        let ffmpeg = ffmpeg.then_some(setup.ffmpeg.as_path());
        decode(path, ffmpeg, &setup.temp, &AtomicBool::new(false))
    }

    #[test]
    fn a_readable_file_does_not_need_ffmpeg() {
        let setup = setup("exit 1");
        let path = setup.root.path().join("a.wav");
        save_wav_file(&path, &[0.0; 1600]).unwrap();
        assert_eq!(run_decode(&setup, &path, true).unwrap().len(), 1600);
        assert!(!setup.root.path().join("args").exists());
    }

    #[test]
    fn asks_for_ffmpeg_only_for_an_existing_file() {
        let setup = setup("exit 1");
        let error = run_decode(&setup, &unreadable(&setup), false).unwrap_err();
        assert_eq!(error.to_string(), "ffmpeg-missing");
        let gone = setup.root.path().join("gone.wma");
        let error = run_decode(&setup, &gone, false).unwrap_err();
        assert_ne!(error.to_string(), "ffmpeg-missing");
    }

    #[test]
    fn converts_with_local_protocols_only_and_cleans_up() {
        let setup = setup("cp \"$(dirname \"$0\")/good.wav\" \"$out\"");
        save_wav_file(setup.root.path().join("good.wav"), &[0.0; 800]).unwrap();
        let path = unreadable(&setup);
        assert_eq!(run_decode(&setup, &path, true).unwrap().len(), 800);

        let args = fs::read_to_string(setup.root.path().join("args")).unwrap();
        let args: Vec<_> = args.lines().collect();
        assert_eq!(
            args[..5],
            [
                "-nostdin",
                "-protocol_whitelist",
                "file,crypto,data",
                "-i",
                path.to_str().unwrap()
            ]
        );
        assert_eq!(fs::read_dir(&setup.temp).unwrap().count(), 0);
    }

    #[test]
    fn a_failed_conversion_keeps_the_decoders_reason() {
        let setup = setup("exit 1");
        let error = run_decode(&setup, &unreadable(&setup), true).unwrap_err();
        assert!(!error.to_string().contains("ffmpeg"), "{error}");
        assert_eq!(fs::read_dir(&setup.temp).unwrap().count(), 0);
    }
}
