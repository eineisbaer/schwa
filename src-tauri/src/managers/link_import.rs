//! Downloads the audio of a link with `yt-dlp`.
//!
//! Free of Tauri so it can be tested alone.

use serde::{Deserialize, Serialize};
use specta::Type;
use std::ffi::OsString;
use std::fmt;
use std::fs;
use std::io::{self, BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Playlists at least this long are confirmed by the user first, so one pasted
/// link cannot start hours of work unnoticed.
pub const PLAYLIST_CONFIRM_FROM: usize = 25;

/// Marks our progress lines, so nothing else `yt-dlp` prints is read as one.
const PROGRESS_PREFIX: &str = "handy-progress:";
/// Marks the final path, printed after `yt-dlp` has moved the file.
const PATH_PREFIX: &str = "handy-path:";

/// How often a running child is checked for a cancel request.
const POLL: Duration = Duration::from_millis(100);
/// How long the pipes may stay open after `yt-dlp` itself has exited.
const DRAIN: Duration = Duration::from_secs(2);

#[cfg(target_os = "windows")]
const EXE: &str = "yt-dlp.exe";
#[cfg(not(target_os = "windows"))]
const EXE: &str = "yt-dlp";

/// The best sound the window can play, by bitrate, though the original language
/// and the untouched source come first.
const FORMAT: [&str; 4] = [
    "-f",
    "bestaudio[ext~='^(m4a|webm|mp3|ogg|opus|flac|wav)$']/bestaudio",
    "-S",
    "lang,quality,source,abr",
];

/// An address that passed [`parse_link`]; the only way to hand one to `yt-dlp`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link(String);

impl Link {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

// One video, either the link itself or an entry of its playlist.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LinkItem {
    pub url: String,
    pub title: String,
    pub duration_secs: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LinkError {
    NotInstalled,
    InvalidLink,
    Cancelled,
    /// The site answered `403`, as YouTube does to an old `yt-dlp`.
    Refused,
    Failed(String),
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotInstalled => f.write_str("yt-dlp is not installed"),
            Self::InvalidLink => f.write_str("not a valid http or https link"),
            Self::Cancelled => f.write_str("cancelled"),
            Self::Refused => f.write_str("link-refused"),
            Self::Failed(reason) => f.write_str(reason),
        }
    }
}

impl std::error::Error for LinkError {}

/// The usual install folders. An app started from Finder inherits hardly any
/// `PATH`, so these are searched before it.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".local/bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    dirs
}

pub fn find_yt_dlp() -> Option<PathBuf> {
    find_program(EXE)
}

/// Looks for a helper program where `yt-dlp` is looked for.
pub fn find_program(name: &str) -> Option<PathBuf> {
    find_in(&search_dirs(), name)
}

/// The first runnable `name` in `dirs`, in order. Relative entries are
/// skipped, so the working directory never decides what gets run.
fn find_in(dirs: &[PathBuf], name: &str) -> Option<PathBuf> {
    dirs.iter()
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(name))
        .find(|candidate| is_executable(candidate))
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

/// Accepts only `http` and `https` with a host, so a pasted string can never
/// become a local file, a script or an option of `yt-dlp`.
pub fn parse_link(input: &str) -> Result<Link, LinkError> {
    let input = input.trim();
    if input.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(LinkError::InvalidLink);
    }
    let (scheme, rest) = input.split_once("://").ok_or(LinkError::InvalidLink)?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err(LinkError::InvalidLink);
    }
    // The URL parser forgives `http:///path`; the host must really be there.
    if rest.starts_with(['/', '\\', '?', '#']) {
        return Err(LinkError::InvalidLink);
    }
    let url = reqwest::Url::parse(input).map_err(|_| LinkError::InvalidLink)?;
    if url.host_str().is_none_or(str::is_empty) {
        return Err(LinkError::InvalidLink);
    }
    Ok(Link(input.to_string()))
}

/// The version `yt_dlp` says it is.
pub fn version(yt_dlp: &Path, cancel: &AtomicBool) -> Result<String, LinkError> {
    let mut command = command(yt_dlp);
    command.arg("--version");
    let mut version = String::new();
    run(command, cancel, &mut |line| version.push_str(line))?;
    Ok(version)
}

/// Expands a link into its videos without downloading anything.
pub fn resolve(
    yt_dlp: &Path,
    link: &Link,
    cancel: &AtomicBool,
) -> Result<Vec<LinkItem>, LinkError> {
    let mut command = command(yt_dlp);
    command.args(["--flat-playlist", "--dump-json", "--"]);
    command.arg(link.as_str());
    let mut items = Vec::new();
    run(command, cancel, &mut |line| {
        items.extend(parse_item(line, link));
    })?;
    Ok(items)
}

/// One line of `--dump-json`. A flat playlist entry names its page in `url`;
/// for a single video `url` is the media stream, so `webpage_url` wins.
fn parse_item(line: &str, link: &Link) -> Option<LinkItem> {
    let json: serde_json::Value = serde_json::from_str(line).ok()?;
    let entry = json.as_object()?;
    let flat = matches!(
        entry.get("_type").and_then(|v| v.as_str()),
        Some("url" | "url_transparent")
    );
    let keys = if flat {
        ["url", "webpage_url"]
    } else {
        ["webpage_url", "original_url"]
    };
    let url = keys
        .iter()
        .filter_map(|key| entry.get(*key)?.as_str())
        .find_map(|url| parse_link(url).ok())
        // A direct media link may carry no page address of its own.
        .or_else(|| (!flat).then(|| link.clone()))?
        .0;
    let title = entry
        .get("title")
        .and_then(|v| v.as_str())
        .filter(|title| !title.trim().is_empty())
        .map_or_else(|| url.clone(), str::to_string);
    let duration_secs = entry
        .get("duration")
        .and_then(|v| v.as_f64())
        .filter(|secs| *secs >= 0.0)
        .map(|secs| secs.round() as u32);
    Some(LinkItem {
        url,
        title,
        duration_secs,
    })
}

/// Downloads the audio of one item into `dir` and returns the file.
///
/// `dir` should be a [`TempDownload`] of its own: a failed or cancelled run
/// removes every file that appeared in it.
pub fn download(
    yt_dlp: &Path,
    item: &LinkItem,
    dir: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u8),
) -> Result<PathBuf, LinkError> {
    let link = parse_link(&item.url)?;
    let dir = std::path::absolute(dir).map_err(failed)?;
    let before = entries(&dir).map_err(failed)?;

    let mut command = command(yt_dlp);
    command
        .args(FORMAT)
        .args(["--no-playlist", "--newline", "--progress"])
        .arg("--progress-template")
        .arg(format!(
            "download:{PROGRESS_PREFIX}%(progress.downloaded_bytes)s/\
             %(progress.total_bytes)s/%(progress.total_bytes_estimate)s"
        ))
        .arg("--print")
        .arg(format!("after_move:{PATH_PREFIX}%(filepath)s"))
        // `-P` keeps a `%` in the folder name out of the output template.
        .arg("-P")
        .arg(&dir)
        .args(["-o", "%(id)s.%(ext)s", "--"])
        .arg(link.as_str());

    let mut file = None;
    let mut last = None;
    let result = run(command, cancel, &mut |line| {
        if let Some(percent) = parse_progress(line) {
            if last != Some(percent) {
                last = Some(percent);
                progress(percent);
            }
        } else if let Some(path) = line.strip_prefix(PATH_PREFIX) {
            file = Some(PathBuf::from(path));
        }
    })
    .and_then(|()| {
        file.filter(|path| path.starts_with(&dir) && path.is_file())
            .ok_or_else(|| LinkError::Failed("yt-dlp produced no file".to_string()))
    });

    if result.is_err() {
        for path in entries(&dir).unwrap_or_default() {
            if !before.contains(&path) {
                // Best effort: the error being returned matters more.
                let _ = fs::remove_file(path);
            }
        }
    }
    result
}

fn entries(dir: &Path) -> io::Result<Vec<PathBuf>> {
    fs::read_dir(dir)?.map(|entry| Ok(entry?.path())).collect()
}

/// Percent from a `downloaded/total/estimate` progress line. Unknown values
/// arrive as `NA`, the estimate as a fraction.
fn parse_progress(line: &str) -> Option<u8> {
    let mut fields = line.strip_prefix(PROGRESS_PREFIX)?.split('/');
    let mut number = || fields.next()?.trim().parse::<f64>().ok();
    let done = number()?;
    let total = number();
    let estimate = number();
    let total = total.or(estimate).filter(|total| *total > 0.0)?;
    Some((done / total * 100.0).clamp(0.0, 100.0) as u8)
}

fn failed(error: io::Error) -> LinkError {
    LinkError::Failed(error.to_string())
}

/// `yt-dlp` with the settings every call shares. `--ignore-config` keeps a
/// user's config from changing the output we parse.
fn command(yt_dlp: &Path) -> Command {
    let mut command = Command::new(yt_dlp);
    command
        .args(["--ignore-config", "--encoding", "utf-8"])
        .env("PATH", child_path(yt_dlp))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // A group of its own, so cancelling also reaches its children.
        command.process_group(0);
    }
    command
}

/// `yt-dlp` starts helpers of its own (`ffmpeg`, a JavaScript runtime), which
/// it finds through `PATH`.
fn child_path(yt_dlp: &Path) -> OsString {
    let mut dirs: Vec<PathBuf> = yt_dlp
        .parent()
        .filter(|dir| dir.is_absolute())
        .map(Path::to_path_buf)
        .into_iter()
        .collect();
    dirs.extend(search_dirs());
    dirs.extend(["/usr/bin", "/bin"].map(PathBuf::from));
    let mut seen = Vec::new();
    dirs.retain(|dir| {
        let new = !seen.contains(dir);
        seen.push(dir.clone());
        new
    });
    std::env::join_paths(dirs).unwrap_or_else(|_| std::env::var_os("PATH").unwrap_or_default())
}

/// Sends each line of `pipe` from a thread of its own, so a full pipe never
/// blocks the child. The channel closes when the pipe does.
fn read_lines(pipe: impl Read + Send + 'static) -> Receiver<String> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        let mut line = Vec::new();
        while matches!(reader.read_until(b'\n', &mut line), Ok(1..)) {
            let text = String::from_utf8_lossy(&line);
            if sender.send(text.trim_end().to_string()).is_err() {
                break;
            }
            line.clear();
        }
    });
    receiver
}

/// Keeps the last `ERROR:` line of stderr, without holding the rest in memory.
fn last_error(lines: Receiver<String>) -> Receiver<Option<String>> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut last = None;
        for line in lines {
            last = error_text(&line).or(last);
        }
        let _ = sender.send(last);
    });
    receiver
}

fn error_text(line: &str) -> Option<String> {
    Some(line.strip_prefix("ERROR:")?.trim().to_string())
}

/// Ends the whole process group and reaps the child. Only call it while the
/// child is unreaped, so its id cannot have been given to another process.
fn kill(child: &mut Child) {
    #[cfg(unix)]
    // SAFETY: a plain signal call on the group created in `command`.
    unsafe {
        libc::killpg(child.id() as libc::pid_t, libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Runs `command`, handing each stdout line to `on_line`, until it ends or
/// `cancel` is set.
fn run(
    mut command: Command,
    cancel: &AtomicBool,
    on_line: &mut dyn FnMut(&str),
) -> Result<(), LinkError> {
    if cancel.load(Ordering::Relaxed) {
        return Err(LinkError::Cancelled);
    }
    let mut child = command.spawn().map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => LinkError::NotInstalled,
        _ => failed(error),
    })?;
    let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        kill(&mut child);
        return Err(LinkError::Failed("yt-dlp has no output".to_string()));
    };
    let stdout = read_lines(stdout);
    let stderr = last_error(read_lines(stderr));

    let status: ExitStatus;
    loop {
        if cancel.load(Ordering::Relaxed) {
            kill(&mut child);
            return Err(LinkError::Cancelled);
        }
        match stdout.recv_timeout(POLL) {
            Ok(line) => on_line(&line),
            Err(RecvTimeoutError::Timeout) => {}
            // Stdout is closed, but the process may still be running.
            Err(RecvTimeoutError::Disconnected) => thread::sleep(POLL / 5),
        }
        match child.try_wait() {
            Ok(Some(exit)) => {
                status = exit;
                break;
            }
            Ok(None) => {}
            Err(error) => {
                kill(&mut child);
                return Err(failed(error));
            }
        }
    }

    // What is still in the pipes. Bounded, because a helper that outlives
    // `yt-dlp` would keep them open.
    let deadline = Instant::now() + DRAIN;
    while let Ok(line) = stdout.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        on_line(&line);
    }
    let error = stderr
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .ok()
        .flatten();

    if status.success() {
        Ok(())
    } else if error.as_ref().is_some_and(|e| e.contains("HTTP Error 403")) {
        Err(LinkError::Refused)
    } else {
        Err(LinkError::Failed(
            error.unwrap_or_else(|| format!("yt-dlp failed: {status}")),
        ))
    }
}

/// A folder of its own for one download, removed when dropped.
#[derive(Debug)]
pub struct TempDownload {
    path: PathBuf,
}

impl TempDownload {
    /// Creates a new folder under `base`. An existing one is never reused, so
    /// dropping the guard cannot remove anybody else's files.
    pub fn new(base: &Path) -> io::Result<Self> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        fs::create_dir_all(base)?;
        loop {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |time| time.as_nanos());
            let count = COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = base.join(format!("link-{}-{nanos}-{count}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Ok(Self { path }),
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDownload {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.path) {
            log::warn!("Could not remove {}: {error}", self.path.display());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    const URL: &str = "https://example.com/watch?v=abc";

    fn item() -> LinkItem {
        LinkItem {
            url: URL.to_string(),
            title: "a".to_string(),
            duration_secs: None,
        }
    }

    #[test]
    fn accepts_web_links() {
        for input in [URL, "  http://example.com\n", "HTTPS://Example.com/a"] {
            assert_eq!(parse_link(input).unwrap().as_str(), input.trim());
        }
    }

    #[test]
    fn rejects_everything_else() {
        for input in [
            "",
            "example.com",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ftp://example.com/a",
            "-oProxy=x",
            "--exec://example.com",
            "https://",
            "http:///path",
            "https://exa mple.com",
            "https://example.com/a\nb",
            "https://example.com/\u{0}",
        ] {
            assert_eq!(parse_link(input), Err(LinkError::InvalidLink), "{input:?}");
        }
    }

    #[test]
    fn reads_single_and_flat_entries() {
        let link = parse_link(URL).unwrap();
        let single = format!(
            r#"{{"url":"https://cdn.example.com/stream","webpage_url":"{URL}","title":"T","duration":61.6}}"#
        );
        assert_eq!(
            parse_item(&single, &link),
            Some(LinkItem {
                url: URL.to_string(),
                title: "T".to_string(),
                duration_secs: Some(62),
            })
        );
        let flat = r#"{"_type":"url","url":"https://example.com/1","duration":null}"#;
        assert_eq!(
            parse_item(flat, &link),
            Some(LinkItem {
                url: "https://example.com/1".to_string(),
                title: "https://example.com/1".to_string(),
                duration_secs: None,
            })
        );
        assert_eq!(parse_item(r#"{"_type":"url","url":"abc"}"#, &link), None);
        assert_eq!(parse_item("not json", &link), None);
        assert_eq!(parse_item("[1]", &link), None);
    }

    /// Which of `formats` (id, ext, kbit/s, language preference, source
    /// preference) the installed `yt-dlp` picks, without any network.
    fn picked(formats: &[(&str, &str, u32, i8, i8)]) -> Option<String> {
        let yt_dlp = find_yt_dlp()?;
        let formats: Vec<_> = formats
            .iter()
            .map(|(id, ext, abr, language, source)| {
                serde_json::json!({
                    "format_id": id, "ext": ext, "abr": abr, "vcodec": "none",
                    "acodec": "x", "url": URL,
                    "language_preference": language, "source_preference": source,
                })
            })
            .collect();
        let info = serde_json::json!({
            "id": "a", "title": "a", "extractor": "generic", "webpage_url": URL,
            "formats": formats,
        });
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("info.json");
        fs::write(&path, info.to_string()).unwrap();
        let output = Command::new(yt_dlp)
            .args(["--ignore-config", "--simulate", "--print", "format_id"])
            .args(FORMAT)
            .arg("--load-info-json")
            .arg(&path)
            .output()
            .unwrap();
        Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }

    #[test]
    fn takes_the_most_bits_that_can_be_played() {
        let there = [("140", "m4a", 129, -1, -1), ("251", "webm", 160, -1, -1)];
        let Some(format) = picked(&there) else { return };
        assert_eq!(format, "251");
        let more = [("140", "m4a", 192, -1, -1), ("251", "webm", 160, -1, -1)];
        assert_eq!(picked(&more).unwrap(), "140");
        // Nothing beats sound the window can play, not even more bits.
        let other = [("140", "m4a", 129, -1, -1), ("9", "wma", 320, -1, -1)];
        assert_eq!(picked(&other).unwrap(), "140");
        assert_eq!(picked(&other[1..]).unwrap(), "9");
        // Not a dub, and not the flattened variant.
        let dubbed = [("own", "m4a", 129, 10, -1), ("dub", "webm", 160, -1, -1)];
        assert_eq!(picked(&dubbed).unwrap(), "own");
        let flattened = [("own", "webm", 130, -1, -1), ("drc", "webm", 160, -1, -2)];
        assert_eq!(picked(&flattened).unwrap(), "own");
    }

    #[test]
    fn reads_progress_lines() {
        let parse = |fields: &str| parse_progress(&format!("{PROGRESS_PREFIX}{fields}"));
        assert_eq!(parse("50/200/NA"), Some(25));
        assert_eq!(parse("50/NA/100.5"), Some(49));
        assert_eq!(parse("300/200/NA"), Some(100));
        assert_eq!(parse("50/NA/NA"), None);
        assert_eq!(parse("NA/200/NA"), None);
        assert_eq!(parse_progress("[download] 50%"), None);
    }

    #[test]
    fn reads_error_lines() {
        assert_eq!(
            error_text("ERROR: [youtube] abc: Private video"),
            Some("[youtube] abc: Private video".to_string())
        );
        assert_eq!(error_text("WARNING: ERROR: no"), None);
    }

    #[test]
    fn temp_download_removes_only_its_own_folder() {
        let base = tempfile::tempdir().unwrap();
        fs::write(base.path().join("keep"), "x").unwrap();
        let first = TempDownload::new(base.path()).unwrap();
        let second = TempDownload::new(base.path()).unwrap();
        assert_ne!(first.path(), second.path());
        let path = first.path().to_path_buf();
        fs::write(path.join("a"), "x").unwrap();
        drop(first);
        assert!(!path.exists());
        assert!(second.path().is_dir());
        assert!(base.path().join("keep").is_file());
    }

    #[cfg(unix)]
    mod fake {
        use super::*;
        use std::os::unix::fs::PermissionsExt;

        /// Finds the `-P` folder, then runs `body`.
        const HEAD: &str = "#!/bin/sh\ndir=\nwhile [ $# -gt 0 ]; do\n\
            [ \"$1\" = -P ] && dir=$2\n[ \"$1\" = -- ] && url=$2\nshift\ndone\n";

        fn script(folder: &Path, body: &str) -> PathBuf {
            let path = folder.join(EXE);
            fs::write(&path, format!("{HEAD}{body}\n")).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            path
        }

        struct Setup {
            _root: tempfile::TempDir,
            yt_dlp: PathBuf,
            out: PathBuf,
        }

        fn setup(body: &str) -> Setup {
            let root = tempfile::tempdir().unwrap();
            let yt_dlp = script(root.path(), body);
            let out = root.path().join("100% out");
            fs::create_dir(&out).unwrap();
            Setup {
                _root: root,
                yt_dlp,
                out,
            }
        }

        fn fetch(setup: &Setup, cancel: &AtomicBool) -> (Result<PathBuf, LinkError>, Vec<u8>) {
            let mut seen = Vec::new();
            let result = download(&setup.yt_dlp, &item(), &setup.out, cancel, &mut |p| {
                seen.push(p)
            });
            (result, seen)
        }

        #[test]
        fn searches_folders_in_order() {
            let root = tempfile::tempdir().unwrap();
            let [a, b, c] = ["a", "b", "c"].map(|name| {
                let dir = root.path().join(name);
                fs::create_dir(&dir).unwrap();
                dir
            });
            // Not executable, so it is passed over.
            fs::write(a.join(EXE), "").unwrap();
            script(&b, "");
            script(&c, "");
            let dirs = vec![PathBuf::from("."), a, b.clone(), c];
            assert_eq!(find_in(&dirs, EXE), Some(b.join(EXE)));
            assert_eq!(find_in(&[], EXE), None);
        }

        #[test]
        fn downloads_and_reports_changes_only() {
            let setup = setup(&format!(
                "for n in 0 50 50 100; do echo \"{PROGRESS_PREFIX}$n/100/NA\"; done\n\
                 echo data > \"$dir/abc.m4a\"\necho \"{PATH_PREFIX}$dir/abc.m4a\""
            ));
            let (result, seen) = fetch(&setup, &AtomicBool::new(false));
            assert_eq!(result, Ok(setup.out.join("abc.m4a")));
            assert_eq!(seen, [0, 50, 100]);
        }

        #[test]
        fn failure_reports_the_reason_and_cleans_up() {
            let setup = setup(
                "echo part > \"$dir/abc.m4a.part\"\necho 'ERROR: first' >&2\n\
                 echo 'ERROR: Private video' >&2\necho trailing >&2\nexit 1",
            );
            let (result, _) = fetch(&setup, &AtomicBool::new(false));
            assert_eq!(result, Err(LinkError::Failed("Private video".to_string())));
            assert_eq!(entries(&setup.out).unwrap(), Vec::<PathBuf>::new());
        }

        #[test]
        fn a_refused_download_is_told_apart() {
            let setup = setup(
                "echo 'ERROR: unable to download video data: HTTP Error 403: Forbidden' >&2\nexit 1",
            );
            let (result, _) = fetch(&setup, &AtomicBool::new(false));
            assert_eq!(result, Err(LinkError::Refused));
        }

        #[test]
        fn long_stderr_does_not_block() {
            let setup = setup(
                "i=0\nwhile [ $i -lt 20000 ]; do\n\
                 echo 'WARNING: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' >&2\n\
                 i=$((i+1))\ndone\necho 'ERROR: at the end' >&2\nexit 1",
            );
            let (result, _) = fetch(&setup, &AtomicBool::new(false));
            assert_eq!(result, Err(LinkError::Failed("at the end".to_string())));
        }

        #[test]
        fn cancel_kills_the_group_and_leaves_nothing() {
            // The background child stands for a helper such as `ffmpeg`.
            let setup = setup(
                "echo part > \"$dir/abc.m4a.part\"\n\
                 sleep 30 &\necho $! > \"$dir/../child\"\nwait",
            );
            let cancel = Arc::new(AtomicBool::new(false));
            let pid_file = setup.out.join("../child");
            let trigger = thread::spawn({
                let cancel = cancel.clone();
                let pid_file = pid_file.clone();
                move || {
                    while !fs::read_to_string(&pid_file).is_ok_and(|s| s.ends_with('\n')) {
                        thread::sleep(Duration::from_millis(10));
                    }
                    cancel.store(true, Ordering::Relaxed);
                    Instant::now()
                }
            });
            let (result, _) = fetch(&setup, &cancel);
            let cancelled_at = trigger.join().unwrap();
            assert_eq!(result, Err(LinkError::Cancelled));
            assert!(cancelled_at.elapsed() < Duration::from_secs(1));
            assert_eq!(entries(&setup.out).unwrap(), Vec::<PathBuf>::new());

            let pid: libc::pid_t = fs::read_to_string(pid_file)
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            // The orphan is reaped by the system, which takes a moment.
            let deadline = Instant::now() + Duration::from_secs(2);
            // SAFETY: signal 0 only asks whether the process exists.
            while unsafe { libc::kill(pid, 0) } == 0 {
                assert!(Instant::now() < deadline, "helper survived the cancel");
                thread::sleep(Duration::from_millis(10));
            }
        }

        #[test]
        fn resolves_a_playlist() {
            let setup = setup(
                "[ \"$url\" = 'https://example.com/list' ] || exit 1\n\
                 echo '{\"_type\":\"url\",\"url\":\"https://example.com/1\",\"title\":\"One\"}'\n\
                 echo '{\"_type\":\"url\",\"url\":null,\"title\":\"Gone\"}'\n\
                 printf '{\"_type\":\"url\",\"url\":\"https://example.com/2\",\"title\":\"Zw\\303\\266lf\"}'",
            );
            let link = parse_link("https://example.com/list").unwrap();
            let items = resolve(&setup.yt_dlp, &link, &AtomicBool::new(false)).unwrap();
            let titles: Vec<_> = items.iter().map(|item| item.title.as_str()).collect();
            assert_eq!(titles, ["One", "Zwölf"]);
        }

        #[test]
        fn missing_program_is_not_installed() {
            let link = parse_link(URL).unwrap();
            let result = resolve(
                Path::new("/nonexistent/yt-dlp"),
                &link,
                &AtomicBool::new(false),
            );
            assert_eq!(result, Err(LinkError::NotInstalled));
        }
    }
}
