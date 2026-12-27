//! The app's own copy of `yt-dlp`, which it keeps up to date.
//!
//! Sites change, and an old `yt-dlp` stops working with them. So the app does
//! not rely on a copy somebody installed once: it fetches the official macOS
//! build when the first link comes in, and looks for a newer one once a day
//! and whenever a link fails. Without links it never asks.

use crate::managers::link_import::{self, TempDownload};
use anyhow::{bail, ensure, Context, Result};
use futures_util::StreamExt;
use log::{info, warn};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const RELEASES: &str = "https://github.com/yt-dlp/yt-dlp/releases";
/// The unpacked build. The single file unpacks itself on every start, which
/// takes over five seconds instead of a third of one.
const ASSET: &str = "yt-dlp_macos.zip";
const PROGRAM: &str = "yt-dlp_macos";
const SUMS: &str = "SHA2-256SUMS";
const STATE: &str = "state.json";

/// How long an answer about the newest version holds.
const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
/// How soon after a check the next one may follow, however many links fail.
const CHECK_AGAIN: Duration = Duration::from_secs(10 * 60);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
/// A transfer without a byte for this long is dead.
const STALL_TIMEOUT: Duration = Duration::from_secs(20);
/// How often a transfer looks for a cancel request.
const POLL: Duration = Duration::from_millis(100);

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct State {
    /// The version in use, which is also the name of its folder.
    version: String,
    /// When it was last known to be the newest, in Unix seconds.
    checked: u64,
}

pub struct YtDlp {
    dir: PathBuf,
    releases: String,
    /// Percent of a running download, then `None`.
    progress: Box<dyn Fn(Option<u8>) + Send + Sync>,
    /// When a check was last tried. Held during one, so links that arrive
    /// together wait for a single download.
    tried: Mutex<Option<Instant>>,
}

impl YtDlp {
    pub fn new(dir: PathBuf, progress: impl Fn(Option<u8>) + Send + Sync + 'static) -> Self {
        Self::with_releases(dir, RELEASES.to_string(), progress)
    }

    fn with_releases(
        dir: PathBuf,
        releases: String,
        progress: impl Fn(Option<u8>) + Send + Sync + 'static,
    ) -> Self {
        let own = Self {
            dir,
            releases,
            progress: Box::new(progress),
            tried: Mutex::new(None),
        };
        // Nothing runs yet, so only the version in use has to stay.
        own.remove_all_but(&[&own.state().version]);
        own
    }

    /// The version in use, if one was fetched.
    pub fn version(&self) -> Option<String> {
        let version = self.state().version;
        self.program_of(&version).map(|_| version)
    }

    /// The program to run. Looks for a newer version first if that is due, or
    /// if a link just failed (`failed`). When that goes wrong, the version at
    /// hand has to do; `None` if there is none.
    pub fn program(&self, failed: bool, cancel: &AtomicBool) -> Option<PathBuf> {
        // Only macOS builds are fetched.
        if !cfg!(target_os = "macos") {
            return None;
        }
        let mut tried = self.tried.lock().unwrap_or_else(PoisonError::into_inner);
        let state = self.state();
        let current = self.program_of(&state.version);
        if current.is_some() {
            let just_tried = tried.is_some_and(|at| at.elapsed() < CHECK_AGAIN);
            // A clock set back must not stop the checks.
            let fresh = now()
                .checked_sub(state.checked)
                .is_some_and(|age| age < CHECK_EVERY.as_secs());
            if just_tried || (fresh && !failed) {
                return current;
            }
        }
        let result = self.update(&state.version, current.is_some(), cancel);
        *tried = Some(Instant::now());
        match result {
            Ok(program) => Some(program),
            Err(e) => {
                warn!("Could not update yt-dlp: {e:#}");
                current
            }
        }
    }

    fn state(&self) -> State {
        fs::read(self.dir.join(STATE))
            .ok()
            .and_then(|json| serde_json::from_slice(&json).ok())
            .unwrap_or_default()
    }

    fn save(&self, version: &str) -> Result<()> {
        let state = State {
            version: version.to_string(),
            checked: now(),
        };
        // Replaced in one step, so a crash never leaves half a file.
        let part = self.dir.join(format!("{STATE}.part"));
        fs::write(&part, serde_json::to_vec(&state)?)?;
        fs::rename(part, self.dir.join(STATE))?;
        Ok(())
    }

    fn program_of(&self, version: &str) -> Option<PathBuf> {
        let program = self.dir.join(version).join(PROGRAM);
        (is_version(version) && program.is_file()).then_some(program)
    }

    /// Makes the newest version the one in use and returns its program.
    fn update(&self, current: &str, usable: bool, cancel: &AtomicBool) -> Result<PathBuf> {
        fs::create_dir_all(&self.dir)?;
        let latest = self.latest()?;
        if !usable || latest != current {
            info!("Fetching yt-dlp {latest}");
            let result = self.install(&latest, cancel);
            (self.progress)(None);
            result?;
            info!("yt-dlp {latest} is ready");
        }
        self.save(&latest)?;
        // A download may still be running from the version just replaced.
        self.remove_all_but(&[&latest, current]);
        self.program_of(&latest).context("the program is gone")
    }

    /// The newest version, told by where its page redirects to.
    fn latest(&self) -> Result<String> {
        let client = self
            .client()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(CONNECT_TIMEOUT)
            .build()?;
        let url = format!("{}/latest", self.releases);
        let answer = tauri::async_runtime::block_on(async { client.get(url).send().await })?;
        let version = answer
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|to| to.to_str().ok()?.rsplit_once("/tag/"))
            .map(|(_, version)| version)
            .with_context(|| format!("no newest version named (HTTP {})", answer.status()))?;
        // It becomes a folder name.
        ensure!(is_version(version), "not a version: {version:?}");
        Ok(version.to_string())
    }

    /// Fetches `version`, and puts it in place only once it is proven to work.
    fn install(&self, version: &str, cancel: &AtomicBool) -> Result<()> {
        let temp = TempDownload::new(&self.dir)?;
        let zip = temp.path().join(ASSET);
        let release = format!("{}/download/{version}", self.releases);
        let client = self.client().read_timeout(STALL_TIMEOUT).build()?;
        tauri::async_runtime::block_on(async {
            let sums = client.get(format!("{release}/{SUMS}")).send().await?;
            let sums = sums.error_for_status()?.text().await?;
            let expected = sum_of(&sums, ASSET).context("no checksum published")?;
            let actual = self
                .fetch(&client, &format!("{release}/{ASSET}"), &zip, cancel)
                .await?;
            ensure!(actual.eq_ignore_ascii_case(expected), "wrong checksum");
            anyhow::Ok(())
        })?;

        let unpacked = temp.path().join("unpacked");
        let status = Command::new("/usr/bin/ditto")
            .args(["-x", "-k"])
            .args([&zip, &unpacked])
            .status()?;
        ensure!(status.success(), "could not unpack: {status}");
        // macOS also examines a new program on its first start, so the wait
        // for that is over before a link needs it.
        let says = link_import::version(&unpacked.join(PROGRAM), cancel)?;
        ensure!(says == version, "it calls itself {says:?}");

        let place = self.dir.join(version);
        if place.exists() {
            // Without its program, or it would be in use already.
            fs::remove_dir_all(&place)?;
        }
        fs::rename(unpacked, place)?;
        Ok(())
    }

    /// Downloads `url` into `to` and returns its SHA-256.
    async fn fetch(
        &self,
        client: &reqwest::Client,
        url: &str,
        to: &Path,
        cancel: &AtomicBool,
    ) -> Result<String> {
        let answer = client.get(url).send().await?.error_for_status()?;
        let total = answer.content_length().filter(|total| *total > 0);
        let mut chunks = answer.bytes_stream();
        let mut file = fs::File::create(to)?;
        let mut hash = Sha256::new();
        let mut done = 0;
        let mut shown = None;
        loop {
            if cancel.load(Ordering::Relaxed) {
                bail!("cancelled");
            }
            let percent = total.map_or(0, |total| (done * 100 / total).min(100) as u8);
            if shown != Some(percent) {
                shown = Some(percent);
                (self.progress)(shown);
            }
            let Ok(chunk) = tokio::time::timeout(POLL, chunks.next()).await else {
                continue;
            };
            let Some(chunk) = chunk else { break };
            let chunk = chunk?;
            file.write_all(&chunk)?;
            hash.update(&chunk);
            done += chunk.len() as u64;
        }
        Ok(format!("{:x}", hash.finalize()))
    }

    fn client(&self) -> reqwest::ClientBuilder {
        reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            // Also holds for every redirect. Tests serve plain http.
            .https_only(self.releases.starts_with("https:"))
    }

    /// Removes other versions and unfinished downloads, and nothing else.
    fn remove_all_but(&self, versions: &[&str]) {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let ours = is_version(&name) || name.starts_with("link-");
            // `file_type` does not follow links.
            let folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
            if ours && folder && !versions.contains(&&*name) {
                if let Err(e) = fs::remove_dir_all(entry.path()) {
                    warn!("Could not remove {}: {e}", entry.path().display());
                }
            }
        }
    }
}

/// `2026.12.12`, sometimes with a further number.
fn is_version(text: &str) -> bool {
    text.split('.').count() >= 3
        && text
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
}

/// The checksum of `file` in a list of `<sum>  <file>` lines.
fn sum_of<'a>(sums: &'a str, file: &str) -> Option<&'a str> {
    sums.lines().find_map(|line| {
        let (sum, name) = line.split_once(char::is_whitespace)?;
        (name.trim_start().trim_start_matches('*') == file).then_some(sum)
    })
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_versions_become_folders() {
        for good in ["2026.12.12", "2026.01.02.123456"] {
            assert!(is_version(good), "{good}");
        }
        for bad in ["", "..", "...", "2026.12", "2026.12.1a", "../2026.12.12"] {
            assert!(!is_version(bad), "{bad}");
        }
    }

    #[test]
    fn finds_the_sum_of_the_very_file() {
        let sums = "aa  yt-dlp\nbb  yt-dlp_macos\ncc *yt-dlp_macos.zip\n";
        assert_eq!(sum_of(sums, "yt-dlp_macos.zip"), Some("cc"));
        assert_eq!(sum_of(sums, "macos.zip"), None);
    }

    #[cfg(target_os = "macos")]
    mod served {
        use super::*;
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;
        use std::os::unix::fs::PermissionsExt;
        use std::sync::Arc;
        use std::thread;

        /// What the pretend release page offers, and what was asked of it.
        #[derive(Default)]
        struct Site {
            version: Mutex<String>,
            wrong_sum: AtomicBool,
            asked: Mutex<Vec<String>>,
        }

        impl Site {
            fn publish(&self, version: &str) {
                *self.version.lock().unwrap() = version.to_string();
            }

            /// The paths asked for since the last call.
            fn asked(&self) -> Vec<String> {
                std::mem::take(&mut self.asked.lock().unwrap())
            }

            fn answer(&self, path: &str) -> (String, Vec<u8>) {
                let version = self.version.lock().unwrap().clone();
                let zip = || zip(&version);
                match path.rsplit('/').next().unwrap() {
                    "latest" => (
                        format!("302 Found\r\nLocation: http://x/tag/{version}"),
                        Vec::new(),
                    ),
                    SUMS if self.wrong_sum.load(Ordering::Relaxed) => {
                        ("200 OK".into(), format!("00  {ASSET}\n").into_bytes())
                    }
                    SUMS => (
                        "200 OK".into(),
                        format!("{:x}  {ASSET}\n", Sha256::digest(zip())).into_bytes(),
                    ),
                    ASSET => ("200 OK".into(), zip()),
                    _ => ("404 Not Found".into(), Vec::new()),
                }
            }
        }

        /// A release whose program only tells its version.
        fn zip(version: &str) -> Vec<u8> {
            static MADE: Mutex<Vec<(String, Vec<u8>)>> = Mutex::new(Vec::new());
            let mut made = MADE.lock().unwrap();
            if let Some((_, zip)) = made.iter().find(|(known, _)| known == version) {
                return zip.clone();
            }
            let root = tempfile::tempdir().unwrap();
            let folder = root.path().join("in");
            fs::create_dir(&folder).unwrap();
            let program = folder.join(PROGRAM);
            fs::write(&program, format!("#!/bin/sh\necho {version}\n")).unwrap();
            fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
            let file = root.path().join("out.zip");
            assert!(Command::new("/usr/bin/ditto")
                .args(["-c", "-k"])
                .args([&folder, &file])
                .status()
                .unwrap()
                .success());
            let zip = fs::read(file).unwrap();
            made.push((version.to_string(), zip.clone()));
            zip
        }

        fn serve() -> (Arc<Site>, String) {
            let site = Arc::new(Site::default());
            site.publish("2026.01.01");
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = format!("http://{}", listener.local_addr().unwrap());
            let served = Arc::clone(&site);
            thread::spawn(move || {
                for stream in listener.incoming() {
                    let mut stream = stream.unwrap();
                    let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                    let Some(Ok(first)) = lines.next() else {
                        continue;
                    };
                    for line in lines.by_ref() {
                        if line.unwrap().is_empty() {
                            break;
                        }
                    }
                    let path = first.split(' ').nth(1).unwrap().to_string();
                    let (head, body) = served.answer(&path);
                    served.asked.lock().unwrap().push(path);
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(&body);
                }
            });
            (site, address)
        }

        fn copy(dir: &Path, address: &str) -> YtDlp {
            YtDlp::with_releases(dir.to_path_buf(), address.to_string(), |_| {})
        }

        /// As if the last check were long ago and the app started again.
        fn next_day(dir: &Path, address: &str) -> YtDlp {
            let version = copy(dir, address).state().version;
            let state = State {
                version,
                checked: now() - CHECK_EVERY.as_secs(),
            };
            fs::write(dir.join(STATE), serde_json::to_vec(&state).unwrap()).unwrap();
            copy(dir, address)
        }

        fn says(program: &Path) -> String {
            link_import::version(program, &AtomicBool::new(false)).unwrap()
        }

        fn names(dir: &Path) -> Vec<String> {
            let mut names: Vec<_> = fs::read_dir(dir)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        }

        static GO: AtomicBool = AtomicBool::new(false);

        #[test]
        fn the_first_link_fetches_it_and_the_next_ones_do_not_ask() {
            let (site, address) = serve();
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().join("yt-dlp");
            let seen = Arc::new(Mutex::new(Vec::new()));
            let own = YtDlp::with_releases(dir.clone(), address.clone(), {
                let seen = Arc::clone(&seen);
                move |percent| seen.lock().unwrap().push(percent)
            });
            assert_eq!(own.version(), None);
            assert!(site.asked().is_empty());

            let program = own.program(false, &GO).unwrap();
            assert_eq!(says(&program), "2026.01.01");
            assert_eq!(own.version().as_deref(), Some("2026.01.01"));
            assert_eq!(names(&dir), ["2026.01.01", STATE]);
            let seen = seen.lock().unwrap();
            assert_eq!(seen.first(), Some(&Some(0)));
            assert_eq!(seen[seen.len() - 2..], [Some(100), None]);

            site.asked();
            assert_eq!(own.program(false, &GO), Some(program.clone()));
            // Just looked, so a failing link has nothing newer to hope for.
            assert_eq!(own.program(true, &GO), Some(program.clone()));
            assert_eq!(copy(&dir, &address).program(false, &GO), Some(program));
            assert!(site.asked().is_empty());
        }

        #[test]
        fn a_newer_version_replaces_the_old_one() {
            let (site, address) = serve();
            let root = tempfile::tempdir().unwrap();
            let dir = root.path();
            copy(dir, &address).program(false, &GO).unwrap();
            fs::create_dir(dir.join("not ours")).unwrap();

            // Nothing new: one question, no download.
            let own = next_day(dir, &address);
            site.asked();
            own.program(false, &GO).unwrap();
            assert_eq!(site.asked(), ["/latest"]);
            assert!(now() - own.state().checked < 60);

            site.publish("2026.02.02");
            let own = next_day(dir, &address);
            assert_eq!(says(&own.program(false, &GO).unwrap()), "2026.02.02");
            // The old one may still be at work until the next start.
            assert_eq!(names(dir), ["2026.01.01", "2026.02.02", "not ours", STATE]);
            copy(dir, &address);
            assert_eq!(names(dir), ["2026.02.02", "not ours", STATE]);
        }

        #[test]
        fn a_failed_link_looks_before_the_day_is_over() {
            let (site, address) = serve();
            let root = tempfile::tempdir().unwrap();
            copy(root.path(), &address).program(false, &GO).unwrap();
            site.publish("2026.02.02");
            let own = copy(root.path(), &address);
            assert_eq!(says(&own.program(false, &GO).unwrap()), "2026.01.01");
            assert_eq!(says(&own.program(true, &GO).unwrap()), "2026.02.02");
        }

        #[test]
        fn a_bad_download_is_thrown_away() {
            let (site, address) = serve();
            let root = tempfile::tempdir().unwrap();
            let dir = root.path();
            site.wrong_sum.store(true, Ordering::Relaxed);
            let own = copy(dir, &address);
            assert_eq!(own.program(false, &GO), None);
            assert!(names(dir).is_empty());

            // With nothing at hand the next link tries again at once.
            site.wrong_sum.store(false, Ordering::Relaxed);
            let first = own.program(false, &GO).unwrap();

            site.publish("2026.02.02");
            site.wrong_sum.store(true, Ordering::Relaxed);
            assert_eq!(next_day(dir, &address).program(false, &GO), Some(first));
            assert_eq!(names(dir), ["2026.01.01", STATE]);
        }

        #[test]
        fn offline_the_old_version_has_to_do() {
            let (_, address) = serve();
            let root = tempfile::tempdir().unwrap();
            let dir = root.path();
            let first = copy(dir, &address).program(false, &GO).unwrap();
            // Nobody listens on this port any more.
            let gone = TcpListener::bind("127.0.0.1:0").unwrap();
            let gone = format!("http://{}", gone.local_addr().unwrap());
            assert_eq!(next_day(dir, &gone).program(false, &GO), Some(first));
        }

        #[test]
        fn a_cancelled_download_leaves_nothing() {
            let (_, address) = serve();
            let root = tempfile::tempdir().unwrap();
            let own = copy(root.path(), &address);
            assert_eq!(own.program(false, &AtomicBool::new(true)), None);
            assert!(names(root.path()).is_empty());
        }

        /// The real thing: `cargo test --lib real_release -- --ignored --nocapture`
        #[test]
        #[ignore = "downloads 56 MB and a short clip"]
        fn real_release() {
            let root = tempfile::tempdir().unwrap();
            let own = YtDlp::new(root.path().join("yt-dlp"), |_| {});
            let started = Instant::now();
            let program = own.program(false, &GO).unwrap();
            println!("{:?} in {:?}", own.version(), started.elapsed());
            let link = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
            let link = link_import::parse_link(link).unwrap();
            let started = Instant::now();
            let items = link_import::resolve(&program, &link, &GO).unwrap();
            println!("{items:?} in {:?}", started.elapsed());
            let started = Instant::now();
            let file =
                link_import::download(&program, &items[0], root.path(), &GO, &mut |_| {}).unwrap();
            println!(
                "{} bytes in {:?}",
                file.metadata().unwrap().len(),
                started.elapsed()
            );
        }
    }
}
