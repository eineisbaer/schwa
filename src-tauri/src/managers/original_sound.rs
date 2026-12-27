//! Keeps the sound of a file as it came, beside the 16 kHz recording.
//!
//! Free of Tauri so it can be tested alone.

use crate::audio_toolkit::read_wav_samples;
use crate::managers::ffmpeg::{self, run_counted};
use crate::managers::link_import::TempDownload;
use anyhow::{anyhow, Result};
use log::warn;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;

/// Files of these kinds hold sound only, a cover picture aside.
const AUDIO_EXTENSIONS: &[&str] = &[
    "aac", "aif", "aiff", "amr", "caf", "flac", "m4a", "m4b", "mp3", "oga", "ogg", "opus", "wav",
    "wma",
];

/// Seconds a file may start late before it is rewritten; an MP3 encoder's
/// padding reads as less than this.
const LATE_START: f64 = 0.05;

/// A playlist file must not make `ffmpeg` fetch from the network.
const LOCAL_ONLY: [&str; 2] = ["-protocol_whitelist", "file,crypto,data"];

/// Whose file the sound comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    /// Someone's own file: never changed, moved or deleted.
    Theirs,
    /// A link's download, which holds sound only and may be moved.
    Download,
}

/// Keeps the sound of `source` in `dir` and returns the new file's name, or
/// `None` for a video without `ffmpeg`.
pub fn keep(
    source: &Path,
    whose: Source,
    dir: &Path,
    stem: &str,
    ffmpeg: Option<&Path>,
    cancel: &AtomicBool,
) -> Result<Option<String>> {
    let extension = source
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| e.len() <= 8 && e.bytes().all(|b| b.is_ascii_alphanumeric()))
        .map(str::to_ascii_lowercase);
    let audio = extension
        .as_deref()
        .is_some_and(|e| AUDIO_EXTENSIONS.contains(&e));
    match ffmpeg {
        Some(ffmpeg) => {
            // Absolute, so a file name is never read as an option or a protocol.
            let input = std::path::absolute(source)?;
            let (video, codec, start) = read_streams(&listing(ffmpeg, &input)?);
            // A player waits out a late start that decoding skips, so such a
            // file is rewritten to begin at once.
            if video || (start > LATE_START && codec.is_some()) {
                let codec = codec.ok_or_else(|| anyhow!("The video has no sound"))?;
                let (extension, muxer) = container(&codec);
                let name = format!("{stem}.original.{extension}");
                extract(ffmpeg, &input, muxer, &dir.join(&name), cancel)?;
                return Ok(Some(name));
            }
        }
        // Without it a video cannot be told apart from its sound but by name.
        None if whose == Source::Theirs && !audio => return Ok(None),
        None => {}
    }
    let name = match extension {
        Some(extension) => format!("{stem}.original.{extension}"),
        None => format!("{stem}.original"),
    };
    let kept = dir.join(&name);
    // Another volume cannot be renamed to, so it is copied then.
    if whose == Source::Theirs || fs::rename(source, &kept).is_err() {
        copy(source, &kept)?;
    }
    Ok(Some(name))
}

/// Gives `path` what `write` makes, or nothing at all.
fn whole(path: &Path, write: impl FnOnce(&Path) -> Result<()>) -> Result<()> {
    let mut partial = path.as_os_str().to_owned();
    partial.push(".partial");
    let partial = PathBuf::from(partial);
    let result = write(&partial).and_then(|()| Ok(fs::rename(&partial, path)?));
    if result.is_err() {
        let _ = fs::remove_file(&partial);
    }
    result
}

/// A clone where the file system can, which `fs::copy` does on APFS.
fn copy(source: &Path, destination: &Path) -> Result<()> {
    // Opening a folder or a pipe as a file would not end well.
    if !source.is_file() {
        return Err(anyhow!("{} is not a file", source.display()));
    }
    whole(destination, |partial| {
        fs::copy(source, partial)?;
        unlock(partial)?;
        // The copy came with the source's mode.
        crate::private_files::restrict(partial);
        Ok(())
    })
}

/// A clone takes a file's lock along, and a locked file cannot be deleted.
#[cfg(target_os = "macos")]
fn unlock(path: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes())?;
    // SAFETY: a plain call with a terminated path.
    match unsafe { libc::chflags(path.as_ptr(), 0) } {
        0 => Ok(()),
        _ => Err(std::io::Error::last_os_error()),
    }
}

#[cfg(not(target_os = "macos"))]
fn unlock(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

/// What `ffmpeg` says is in a file.
fn listing(ffmpeg: &Path, input: &Path) -> Result<String> {
    let output = Command::new(ffmpeg)
        .args(["-nostdin", "-hide_banner"])
        .args(LOCAL_ONLY)
        .arg("-i")
        .arg(input)
        .stdin(Stdio::null())
        .output()?;
    Ok(String::from_utf8_lossy(&output.stderr).into_owned())
}

/// Whether `ffmpeg -i` lists a moving picture, the codec of the first sound,
/// and the second the file starts at.
fn read_streams(listing: &str) -> (bool, Option<String>, f64) {
    let mut video = false;
    let mut codec = None;
    let mut start = 0.0;
    for line in listing.lines().map(str::trim_start) {
        if line.starts_with("Duration:") {
            start = line
                .split_once("start: ")
                .and_then(|(_, rest)| rest.split(',').next()?.parse().ok())
                .unwrap_or(0.0);
        }
        // Titles and other metadata may say anything.
        if !line.starts_with("Stream #") {
            continue;
        }
        if line.contains(": Video: ") {
            video |= !line.contains("(attached pic)");
        } else if let Some((_, rest)) = line.split_once(": Audio: ") {
            let name = rest.split([' ', ',']).next().unwrap_or_default();
            codec.get_or_insert_with(|| name.to_string());
        }
    }
    (video, codec, start)
}

/// The file type and `ffmpeg` muxer that take `codec` as it is.
fn container(codec: &str) -> (&'static str, &'static str) {
    match codec {
        "aac" | "alac" | "ac3" | "eac3" => ("m4a", "mp4"),
        "mp3" => ("mp3", "mp3"),
        "flac" => ("flac", "flac"),
        "opus" | "vorbis" => ("webm", "webm"),
        "pcm_s16be" | "pcm_s24be" | "pcm_s32be" => ("aif", "aiff"),
        codec if codec.starts_with("pcm_") => ("wav", "wav"),
        // Takes anything; playback falls back to the recording.
        _ => ("mka", "matroska"),
    }
}

/// The first sound of a video, without coding it anew.
fn extract(
    ffmpeg: &Path,
    input: &Path,
    muxer: &str,
    destination: &Path,
    cancel: &AtomicBool,
) -> Result<()> {
    whole(destination, |partial| {
        let mut command = Command::new(ffmpeg);
        command
            .arg("-nostdin")
            .args(LOCAL_ONLY)
            .arg("-i")
            .arg(input)
            .args(["-map", "0:a:0", "-map_chapters", "-1", "-c", "copy"])
            // Moves a late start to the beginning; the negative times of an
            // encoder's padding stay, so that it is still cut off.
            .args(["-bsf:a", r"setts=ts=TS-max(STARTPTS\,0)"])
            .args(["-f", muxer])
            .arg(partial)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        run_counted(command, cancel)
    })
}

/// A kept original as 16 kHz mono, decoded as the web view plays it: without
/// an encoder's padding and with a track's own start. `None` if the system
/// cannot read it.
#[cfg(target_os = "macos")]
pub fn played_samples(path: &Path, temp: &Path, cancel: &AtomicBool) -> Option<Vec<f32>> {
    let decode = || -> Result<Vec<f32>> {
        let input = std::path::absolute(path)?;
        let folder = TempDownload::new(temp)?;
        let output = folder.path().join("played.wav");
        let mut command = Command::new("/usr/bin/afconvert");
        command
            .args(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", "--mix"])
            .arg(&input)
            .arg(&output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        run_counted(command, cancel)?;
        read_wav_samples(&output)
    };
    decode()
        .inspect_err(|e| warn!("The system cannot read {}: {e}", path.display()))
        .ok()
        .filter(|samples| !samples.is_empty())
}

#[cfg(not(target_os = "macos"))]
pub fn played_samples(_path: &Path, _temp: &Path, _cancel: &AtomicBool) -> Option<Vec<f32>> {
    None
}

/// The 16 kHz mono sound a recording is written from, and whether the
/// original can be played beside it. It is the original as the web view plays
/// it, so that a time means the same place in both, unless that holds less
/// than the file does.
pub fn sound_of(
    source: &Path,
    original: Option<&Path>,
    ffmpeg: Option<&Path>,
    temp: &Path,
    cancel: &AtomicBool,
) -> Result<(Vec<f32>, bool)> {
    // A moved download is only at its new place.
    let input = match original {
        Some(original) if !source.exists() => original,
        _ => source,
    };
    let decoded = ffmpeg::decode(input, ffmpeg, temp, cancel)?;
    Ok(
        match original.and_then(|path| played_samples(path, temp, cancel)) {
            // Decoders differ by their padding, never by a second.
            Some(played) if played.len() + 16_000 >= decoded.len() => (played, true),
            Some(_) => (decoded, false),
            None => (decoded, true),
        },
    )
}

/// Removes what a crash left half written.
pub fn sweep(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("handy-") && name.ends_with(".partial") {
            if let Err(e) = fs::remove_file(entry.path()) {
                warn!("Could not remove {name}: {e}");
            }
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::ffi::OsStrExt;
    use std::path::PathBuf;
    use std::process::Command;

    const RATE: u32 = 44_100;

    /// Three seconds of stereo silence with a click after one second, on the
    /// right only, so a downmix that drops a channel loses it.
    fn click_wav(path: &Path) {
        let spec = hound::WavSpec {
            channels: 2,
            sample_rate: RATE,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(path, spec).unwrap();
        for frame in 0..3 * RATE {
            writer.write_sample(0i16).unwrap();
            let click = (RATE..RATE + 4).contains(&frame);
            writer
                .write_sample(if click { 30_000i16 } else { 0 })
                .unwrap();
        }
        writer.finalize().unwrap();
    }

    /// Where the loudest sample of 16 kHz audio is, in ms.
    fn click_ms(samples: &[f32]) -> f32 {
        let (at, _) = samples
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
            .unwrap();
        at as f32 / 16.0
    }

    struct Setup {
        root: tempfile::TempDir,
        ffmpeg: PathBuf,
        recordings: PathBuf,
        temp: PathBuf,
        click: PathBuf,
    }

    /// `None` on a machine without `ffmpeg`, which these files are made with.
    fn setup() -> Option<Setup> {
        let ffmpeg = ffmpeg::find_ffmpeg()?;
        let root = tempfile::tempdir().unwrap();
        let recordings = root.path().join("recordings");
        fs::create_dir(&recordings).unwrap();
        let temp = root.path().join("temp");
        let click = root.path().join("click.wav");
        click_wav(&click);
        Some(Setup {
            root,
            ffmpeg,
            recordings,
            temp,
            click,
        })
    }

    impl Setup {
        /// A file made from the click: `before` and `after` go around `-i`.
        fn made(&self, name: &str, before: &[&str], after: &[&str]) -> PathBuf {
            let path = self.root.path().join(name);
            let done = Command::new(&self.ffmpeg)
                .args(["-nostdin", "-v", "error"])
                .args(before)
                .arg("-i")
                .arg(&self.click)
                .args(after)
                .arg(&path)
                .status()
                .unwrap();
            assert!(done.success(), "could not make {name}");
            path
        }

        /// The same with a black picture along.
        fn video(&self, name: &str, late: &str, codec: &str) -> PathBuf {
            self.made(
                name,
                &[
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:size=64x64:duration=3:rate=10",
                    "-itsoffset",
                    late,
                ],
                &["-map", "0:v", "-map", "1:a", "-c:a", codec],
            )
        }

        fn keep(&self, source: &Path, whose: Source, ffmpeg: bool) -> Option<String> {
            let ffmpeg = ffmpeg.then_some(self.ffmpeg.as_path());
            keep(
                source,
                whose,
                &self.recordings,
                "r",
                ffmpeg,
                &AtomicBool::new(false),
            )
            .unwrap()
        }

        fn kept_files(&self) -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(&self.recordings)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        }

        /// What `ffmpeg` says is in a file.
        fn streams(&self, path: &Path) -> String {
            let output = Command::new(&self.ffmpeg)
                .args(["-hide_banner", "-i"])
                .arg(path)
                .output()
                .unwrap();
            String::from_utf8_lossy(&output.stderr)
                .lines()
                .filter(|line| line.trim_start().starts_with("Stream #"))
                .collect()
        }
    }

    #[test]
    fn an_audio_file_is_copied_whole_and_stays() {
        let Some(setup) = setup() else { return };
        for ffmpeg in [true, false] {
            let source = setup.made("talk.MP3", &[], &["-f", "mp3"]);
            let name = setup.keep(&source, Source::Theirs, ffmpeg).unwrap();
            assert_eq!(name, "r.original.mp3");
            assert_eq!(
                fs::read(setup.recordings.join(&name)).unwrap(),
                fs::read(&source).unwrap()
            );
            assert_eq!(setup.kept_files(), [name]);
            fs::remove_file(source).unwrap();
        }
    }

    #[test]
    fn a_download_is_moved() {
        let Some(setup) = setup() else { return };
        let source = setup.made("abc.m4a", &[], &[]);
        let bytes = fs::read(&source).unwrap();
        let name = setup.keep(&source, Source::Download, false).unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read(setup.recordings.join(name)).unwrap(), bytes);
    }

    #[test]
    fn a_locked_file_gives_a_copy_that_can_be_deleted() {
        let Some(setup) = setup() else { return };
        let lock = |path: &Path, flags| {
            let path = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
            // SAFETY: a plain call with a terminated path.
            assert_eq!(unsafe { libc::chflags(path.as_ptr(), flags) }, 0);
        };
        lock(&setup.click, libc::UF_IMMUTABLE);
        let name = setup.keep(&setup.click, Source::Theirs, false);
        lock(&setup.click, 0);
        fs::remove_file(setup.recordings.join(name.unwrap())).unwrap();
        assert!(setup.kept_files().is_empty());
    }

    #[test]
    fn a_copy_of_a_shared_file_is_for_the_owner_alone() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("talk.wav");
        fs::write(&source, "sound").unwrap();
        fs::set_permissions(&source, fs::Permissions::from_mode(0o644)).unwrap();
        let cancel = AtomicBool::new(false);
        let name = keep(&source, Source::Theirs, root.path(), "r", None, &cancel)
            .unwrap()
            .unwrap();
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&root.path().join(name)), 0o600);
        assert_eq!(mode(&source), 0o644, "the person's file is not touched");
    }

    #[test]
    fn a_copy_that_fails_leaves_nothing() {
        let Some(setup) = setup() else { return };
        let not_a_file = setup.root.path().join("folder.wav");
        fs::create_dir(&not_a_file).unwrap();
        let cancel = AtomicBool::new(false);
        let kept = keep(
            &not_a_file,
            Source::Theirs,
            &setup.recordings,
            "r",
            None,
            &cancel,
        );
        assert!(kept.is_err());
        assert!(setup.kept_files().is_empty());
    }

    #[test]
    fn without_ffmpeg_a_video_keeps_no_original() {
        let Some(setup) = setup() else { return };
        let video = setup.video("talk.mp4", "0", "aac");
        assert_eq!(setup.keep(&video, Source::Theirs, false), None);
        assert!(setup.kept_files().is_empty());
    }

    #[test]
    fn of_a_video_only_the_sound_is_kept_as_it_is_coded() {
        let Some(setup) = setup() else { return };
        for (video, codec, coded, extension) in [
            ("a.mp4", "aac", "aac", "m4a"),
            ("b.mov", "pcm_s16be", "pcm_s16be", "aif"),
            ("c.mkv", "libmp3lame", "mp3", "mp3"),
            ("d.webm", "libopus", "opus", "webm"),
        ] {
            let source = if extension == "webm" {
                setup.made(video, &[], &["-c:a", codec])
            } else {
                setup.video(video, "0", codec)
            };
            let name = setup.keep(&source, Source::Theirs, true).unwrap();
            assert_eq!(name, format!("r.original.{extension}"), "{video}");
            let streams = setup.streams(&setup.recordings.join(&name));
            assert!(streams.contains(&format!("Audio: {coded}")), "{streams}");
            assert!(!streams.contains("Video:"), "{streams}");
            assert!(source.is_file());
            assert_eq!(setup.kept_files(), [name.as_str()]);
            fs::remove_file(setup.recordings.join(name)).unwrap();
        }
    }

    #[test]
    fn a_cover_picture_does_not_make_a_video() {
        let line = "  Stream #0:1: Video: mjpeg, yuvj420p, 90k tbr (attached pic)";
        let audio = "  Stream #0:0(und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz";
        let title = "    title           : Audio: vorbis Video: none";
        let length = "  Duration: 00:00:03.50, start: 0.476780, bitrate: 46 kb/s";
        assert_eq!(
            read_streams(&[title, length, audio, line].join("\n")),
            (false, Some("aac".to_string()), 0.47678)
        );
        assert_eq!(
            read_streams("  Stream #0:0: Video: h264 (High), yuv420p"),
            (true, None, 0.0)
        );
    }

    #[test]
    fn a_time_means_the_same_place_in_the_recording_and_the_original() {
        let Some(setup) = setup() else { return };
        let fragmented = ["-movflags", "frag_keyframe+empty_moov", "-frag_duration"];
        let files = [
            setup.click.clone(),
            setup.made("a.m4a", &[], &["-c:a", "aac"]),
            setup.made("b.m4a", &[], &["-c:a", "alac"]),
            setup.made("c.mp3", &[], &["-c:a", "libmp3lame"]),
            setup.made("d.mp3", &[], &["-c:a", "libmp3lame", "-q:a", "4"]),
            setup.made("e.flac", &[], &[]),
            setup.made("f.webm", &[], &["-c:a", "libopus"]),
            setup.made("g.ogg", &[], &["-c:a", "libopus"]),
            setup.made("h.m4a", &[], &[&fragmented[..], &["500000"]].concat()),
            setup.video("i.mp4", "0", "aac"),
            // The sound starts half a second after the picture.
            setup.video("j.mp4", "0.5", "aac"),
            setup.video("k.mkv", "0.5", "libopus"),
            setup.made("l.m4a", &[], &["-c:a", "aac", "-output_ts_offset", "0.5"]),
        ];
        let cancel = AtomicBool::new(false);
        for source in files {
            let shown = source.file_name().unwrap().to_string_lossy().into_owned();
            let name = setup.keep(&source, Source::Theirs, true).unwrap();
            let original = setup.recordings.join(name);
            let samples = played_samples(&original, &setup.temp, &cancel).unwrap_or_else(|| {
                ffmpeg::decode(&original, Some(&setup.ffmpeg), &setup.temp, &cancel).unwrap()
            });
            let off = click_ms(&samples) - 1000.0;
            println!("{shown}: {off:+.1} ms, {} ms long", samples.len() / 16);
            // A player waits out a late start, which decoding does not show.
            let listing = listing(&setup.ffmpeg, &original).unwrap();
            let (_, _, start) = read_streams(&listing);
            assert!(start <= 0.05, "{shown} starts {start} s late");
            // Within one frame of the codec: whether its padding is cut
            // differs, but the recording is cut the same way.
            assert!(off.abs() <= 30.0, "{shown} is off by {off} ms");
            assert!(samples.len() >= 2 * 16_000, "{shown} was cut short");
            fs::remove_file(original).unwrap();
        }
        assert_eq!(fs::read_dir(&setup.temp).unwrap().count(), 0);
    }

    #[test]
    fn nothing_that_was_transcribed_before_is_lost() {
        let Some(setup) = setup() else { return };
        // Two files glued together; the header of the first counts only itself.
        let one = fs::read(setup.made("one.mp3", &[], &[])).unwrap();
        let glued = setup.root.path().join("glued.mp3");
        fs::write(&glued, [&one[..], &one[..]].concat()).unwrap();
        let cancel = AtomicBool::new(false);
        for (source, seconds) in [(glued, 6), (setup.click.clone(), 3)] {
            let (samples, plays) = sound_of(
                &source,
                Some(&source),
                Some(&setup.ffmpeg),
                &setup.temp,
                &cancel,
            )
            .unwrap();
            assert!(samples.len() > (seconds * 16_000) - 1600, "cut short");
            // What plays only in part is not played.
            let heard = played_samples(&source, &setup.temp, &cancel).unwrap();
            assert_eq!(plays, heard.len() + 16_000 >= samples.len());
        }
    }

    #[test]
    fn a_download_that_was_moved_is_read_at_its_new_place() {
        let Some(setup) = setup() else { return };
        let gone = setup.root.path().join("gone.wav");
        let cancel = AtomicBool::new(false);
        let text = setup.root.path().join("kept.mka");
        fs::copy(setup.made("a.mka", &[], &["-c:a", "aac"]), &text).unwrap();
        let (samples, plays) = sound_of(
            &gone,
            Some(&text),
            Some(&setup.ffmpeg),
            &setup.temp,
            &cancel,
        )
        .unwrap();
        assert!(samples.len() >= 3 * 16_000 - 1600 && plays);
    }

    #[test]
    fn a_cancelled_extraction_leaves_nothing() {
        let Some(setup) = setup() else { return };
        let video = setup.video("talk.mp4", "0", "aac");
        let kept = keep(
            &video,
            Source::Theirs,
            &setup.recordings,
            "r",
            Some(&setup.ffmpeg),
            &AtomicBool::new(true),
        );
        assert!(kept.is_err());
        assert!(setup.kept_files().is_empty());
    }

    #[test]
    fn sweeping_removes_only_our_half_written_files() {
        let dir = tempfile::tempdir().unwrap();
        let names = [
            "handy-file-1.original.m4a.partial",
            "handy-file-1.wav.partial",
            "handy-file-1.wav",
            "other.partial",
        ];
        for name in names {
            fs::write(dir.path().join(name), "x").unwrap();
        }
        sweep(dir.path());
        let left: Vec<_> = names
            .iter()
            .filter(|name| dir.path().join(name).exists())
            .collect();
        assert_eq!(left, [&"handy-file-1.wav", &"other.partial"]);
    }
}
