//! Imports links one at a time: download, then the same path as a file.

use crate::managers::link_import::{
    self, find_yt_dlp, parse_link, Link, LinkError, LinkItem, TempDownload,
};
use crate::managers::original_sound::Source;
use crate::managers::transcription::panic_payload_message;
use crate::managers::transcription_jobs::{JobOptions, TranscriptionJobManager};
use crate::managers::yt_dlp::YtDlp;
use log::warn;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

/// How long quitting waits for children to end.
const SHUTDOWN_WAIT: Duration = Duration::from_secs(3);
/// Titles come from web pages; nothing longer is a title.
const TITLE_CHARS: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum LinkImportStatus {
    Waiting,
    /// `percent` of the audio is downloaded.
    Downloading {
        percent: u8,
    },
    /// Downloaded, and being read into a recording.
    Reading,
    /// Kept until it is retried or removed.
    Failed {
        error: String,
    },
}

/// One video behind a pasted link, on its way into History.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct LinkImport {
    pub id: u32,
    pub url: String,
    pub title: String,
    pub duration_secs: Option<u32>,
    pub status: LinkImportStatus,
}

/// All imports that are not done yet, oldest first.
#[derive(Clone, Debug, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct LinkImportsChanged {
    pub imports: Vec<LinkImport>,
}

/// `yt-dlp` itself is being fetched: `percent` of it, then nothing once done.
#[derive(Clone, Debug, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct YtDlpProgress {
    pub percent: Option<u8>,
}

/// The app's own `yt-dlp`, in its data folder.
pub fn own_yt_dlp(app: &AppHandle) -> Result<YtDlp, tauri::Error> {
    let dir = crate::portable::app_data_dir(app)?.join("yt-dlp");
    let events = app.clone();
    Ok(YtDlp::new(dir, move |percent| {
        if let Err(e) = (YtDlpProgress { percent }).emit(&events) {
            warn!("Failed to emit yt-dlp-progress: {e}");
        }
    }))
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct LinkPreview {
    pub items: Vec<LinkItem>,
    /// So many that the person should confirm first.
    pub confirm: bool,
}

/// The errors the frontend translates have fixed names.
fn error_code(error: LinkError) -> String {
    match error {
        LinkError::NotInstalled => "yt-dlp-missing".to_string(),
        LinkError::InvalidLink => "invalid-link".to_string(),
        other => other.to_string(),
    }
}

/// A title is untrusted text from a web page: no control or direction
/// characters, bounded, never empty.
fn clean_title(title: &str, url: &str) -> String {
    let clean: String = title
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .filter(|c| !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .take(TITLE_CHARS)
        .collect();
    match clean.trim() {
        "" => url.to_string(),
        title => title.to_string(),
    }
}

/// Where downloads and conversions keep their temporary folders.
pub fn imports_dir(app: &AppHandle) -> Result<PathBuf, tauri::Error> {
    Ok(crate::portable::app_data_dir(app)?.join("imports"))
}

/// Removes the temporary folders in `base`, and nothing else.
fn sweep(base: &Path) {
    let Ok(entries) = fs::read_dir(base) else {
        return;
    };
    for entry in entries.flatten() {
        let ours = entry.file_name().to_string_lossy().starts_with("link-");
        // `file_type` does not follow links.
        if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            if let Err(e) = fs::remove_dir_all(entry.path()) {
                if e.kind() != io::ErrorKind::NotFound {
                    warn!("Could not remove {}: {e}", entry.path().display());
                }
            }
        }
    }
}

/// Takes the item out of the list for good; `false` if it was cancelled. Only
/// after a `true` may it enter History.
type Claim<'a> = dyn Fn() -> bool + 'a;

/// Turns a downloaded file into a History entry.
type Read = dyn Fn(&Path, &LinkImport, &JobOptions, &AtomicBool, &Claim<'_>) -> Result<(), String>
    + Send
    + Sync;

/// The `yt-dlp` to run; after a failure (`true`) it looks for a newer one.
type Program = dyn Fn(bool, &AtomicBool) -> Option<PathBuf> + Send + Sync;

/// What the queue needs from outside, so it runs without Tauri in tests.
struct Hooks {
    base: PathBuf,
    yt_dlp: Box<Program>,
    changed: Box<dyn Fn(Vec<LinkImport>) + Send + Sync>,
    read: Box<Read>,
}

#[derive(Default)]
struct Queue {
    imports: Vec<LinkImport>,
    /// What each import is transcribed with, by id.
    options: HashMap<u32, JobOptions>,
    /// The id the worker is on, and its cancel flag.
    running: Option<(u32, Arc<AtomicBool>)>,
    downloading: bool,
    last_id: u32,
}

pub struct LinkImportManager {
    hooks: Hooks,
    queue: Mutex<Queue>,
    wake: Condvar,
    quitting: AtomicBool,
    /// Link checks with a child that may still be running.
    checking: AtomicUsize,
}

impl LinkImportManager {
    pub fn new(app: &AppHandle) -> Arc<Self> {
        let base = imports_dir(app).expect("Failed to find the app data folder");
        let events = app.clone();
        let reader = app.clone();
        let own = Arc::clone(&app.state::<Arc<YtDlp>>());
        Self::start(Hooks {
            base,
            // One installed by hand is better than none.
            yt_dlp: Box::new(move |failed, cancel| {
                own.program(failed, cancel).or_else(find_yt_dlp)
            }),
            changed: Box::new(move |imports| {
                if let Err(e) = (LinkImportsChanged { imports }).emit(&events) {
                    warn!("Failed to emit link-imports-changed: {e}");
                }
            }),
            read: Box::new(move |file, import, options, cancel, claim| {
                let jobs = reader.state::<Arc<TranscriptionJobManager>>();
                let recording = jobs
                    .record_file(file, Source::Download, cancel)
                    .map_err(|e| e.to_string())?;
                if claim() {
                    jobs.add_recording(
                        recording,
                        import.title.clone(),
                        Some(import.url.clone()),
                        options.clone(),
                    )
                    .map_err(|e| e.to_string())?;
                }
                Ok(())
            }),
        })
    }

    /// Clears out earlier runs' leftovers and starts the worker thread.
    fn start(hooks: Hooks) -> Arc<Self> {
        sweep(&hooks.base);
        let manager = Arc::new(Self {
            hooks,
            queue: Mutex::default(),
            wake: Condvar::new(),
            quitting: AtomicBool::new(false),
            checking: AtomicUsize::new(0),
        });
        let worker = Arc::clone(&manager);
        thread::Builder::new()
            .name("link-imports".into())
            .spawn(move || worker.work())
            .expect("Failed to start the link import thread");
        manager
    }

    fn lock(&self) -> MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Sent under the lock, so the last event always matches the queue.
    fn publish(&self, queue: &Queue) {
        if !self.quitting.load(Ordering::Acquire) {
            (self.hooks.changed)(queue.imports.clone());
        }
    }

    /// Runs `task`. If it fails and there is a newer `yt-dlp`, the failure may
    /// have been the old one's fault, so it runs once more.
    fn with_yt_dlp<T>(
        &self,
        cancel: &AtomicBool,
        mut task: impl FnMut(&Path) -> Result<T, LinkError>,
    ) -> Result<T, LinkError> {
        let yt_dlp = (self.hooks.yt_dlp)(false, cancel).ok_or(LinkError::NotInstalled)?;
        let result = task(&yt_dlp);
        if !matches!(result, Err(LinkError::Failed(_) | LinkError::Refused)) {
            return result;
        }
        match (self.hooks.yt_dlp)(true, cancel) {
            Some(newer) if newer != yt_dlp => task(&newer),
            _ => result,
        }
    }

    /// Reads what is behind a link. Blocks until `yt-dlp` answers.
    pub fn check(&self, url: &str) -> Result<LinkPreview, String> {
        let link = parse_link(url).map_err(error_code)?;
        self.checking.fetch_add(1, Ordering::AcqRel);
        let items = self.with_yt_dlp(&self.quitting, |yt_dlp| {
            link_import::resolve(yt_dlp, &link, &self.quitting)
        });
        self.checking.fetch_sub(1, Ordering::AcqRel);
        let mut items = items.map_err(error_code)?;
        for item in &mut items {
            item.title = clean_title(&item.title, &item.url);
        }
        let confirm = items.len() >= link_import::PLAYLIST_CONFIRM_FROM;
        Ok(LinkPreview { items, confirm })
    }

    pub fn import(&self, items: Vec<LinkItem>, options: JobOptions) -> Result<(), String> {
        // They come back from the frontend, so every address is checked
        // again, all of them before the first is queued.
        let links: Vec<Link> = items
            .iter()
            .map(|item| parse_link(&item.url))
            .collect::<Result<_, _>>()
            .map_err(error_code)?;
        let mut queue = self.lock();
        for (item, link) in items.into_iter().zip(links) {
            queue.last_id += 1;
            let import = LinkImport {
                id: queue.last_id,
                url: link.as_str().to_string(),
                title: clean_title(&item.title, link.as_str()),
                duration_secs: item.duration_secs,
                status: LinkImportStatus::Waiting,
            };
            queue.options.insert(import.id, options.clone());
            queue.imports.push(import);
        }
        self.publish(&queue);
        self.wake.notify_one();
        Ok(())
    }

    pub fn imports(&self) -> Vec<LinkImport> {
        self.lock().imports.clone()
    }

    /// Stops a waiting or running import, or removes a failed one.
    pub fn cancel(&self, id: u32) {
        let mut queue = self.lock();
        if let Some((_, cancel)) = queue.running.as_ref().filter(|(running, _)| *running == id) {
            cancel.store(true, Ordering::Release);
        }
        let before = queue.imports.len();
        queue.imports.retain(|import| import.id != id);
        queue.options.remove(&id);
        if queue.imports.len() != before {
            self.publish(&queue);
        }
    }

    /// Queues a failed import again.
    pub fn retry(&self, id: u32) {
        let mut queue = self.lock();
        let Some(import) = queue.imports.iter_mut().find(|import| {
            import.id == id && matches!(import.status, LinkImportStatus::Failed { .. })
        }) else {
            return;
        };
        import.status = LinkImportStatus::Waiting;
        self.publish(&queue);
        self.wake.notify_one();
    }

    /// Ends every child and removes the temporary folders, before the process
    /// goes away.
    pub fn shutdown(&self) {
        self.quitting.store(true, Ordering::Release);
        if let Some((_, cancel)) = &self.lock().running {
            cancel.store(true, Ordering::Release);
        }
        let deadline = Instant::now() + SHUTDOWN_WAIT;
        while (self.lock().downloading || self.checking.load(Ordering::Acquire) > 0)
            && Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(10));
        }
        sweep(&self.hooks.base);
    }

    fn set_status(&self, id: u32, status: LinkImportStatus) {
        let mut queue = self.lock();
        if let Some(import) = queue.imports.iter_mut().find(|import| import.id == id) {
            import.status = status;
            self.publish(&queue);
        }
    }

    fn work(&self) {
        loop {
            let (import, options, cancel) = {
                let mut queue = self.lock();
                let import = loop {
                    let next = queue
                        .imports
                        .iter()
                        .find(|import| import.status == LinkImportStatus::Waiting);
                    if let Some(import) = next {
                        if !self.quitting.load(Ordering::Acquire) {
                            break import.clone();
                        }
                    }
                    queue = self
                        .wake
                        .wait(queue)
                        .unwrap_or_else(PoisonError::into_inner);
                };
                let cancel = Arc::new(AtomicBool::new(false));
                queue.running = Some((import.id, Arc::clone(&cancel)));
                queue.downloading = true;
                let options = queue.options.get(&import.id).cloned().unwrap_or_default();
                (import, options, cancel)
            };
            self.set_status(import.id, LinkImportStatus::Downloading { percent: 0 });

            // A panic fails this import, not the queue behind it.
            let result = catch_unwind(AssertUnwindSafe(|| self.run(&import, &options, &cancel)))
                .unwrap_or_else(|payload| Err(panic_payload_message(payload.as_ref())));

            let mut queue = self.lock();
            queue.running = None;
            queue.downloading = false;
            if cancel.load(Ordering::Acquire) {
                continue;
            }
            match result {
                Ok(()) => {
                    queue.imports.retain(|other| other.id != import.id);
                    queue.options.remove(&import.id);
                }
                Err(error) => {
                    warn!("Import of link {} failed: {error}", import.id);
                    let status = LinkImportStatus::Failed { error };
                    match queue.imports.iter_mut().find(|other| other.id == import.id) {
                        Some(other) => other.status = status,
                        // Claimed, then History refused it: show it again.
                        None => {
                            let at = queue.imports.partition_point(|other| other.id < import.id);
                            queue.imports.insert(at, LinkImport { status, ..import });
                        }
                    }
                }
            }
            self.publish(&queue);
        }
    }

    fn run(
        &self,
        import: &LinkImport,
        options: &JobOptions,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        let folder = TempDownload::new(&self.hooks.base).map_err(|e| e.to_string())?;
        let item = LinkItem {
            url: import.url.clone(),
            title: import.title.clone(),
            duration_secs: import.duration_secs,
        };
        let file = self.with_yt_dlp(cancel, |yt_dlp| {
            link_import::download(yt_dlp, &item, folder.path(), cancel, &mut |percent| {
                self.set_status(import.id, LinkImportStatus::Downloading { percent });
            })
        });
        self.lock().downloading = false;
        let file = file.map_err(error_code)?;
        self.set_status(import.id, LinkImportStatus::Reading);
        let claim = || {
            let mut queue = self.lock();
            let wanted = !cancel.load(Ordering::Acquire);
            if wanted {
                queue.imports.retain(|other| other.id != import.id);
            }
            wanted
        };
        (self.hooks.read)(&file, import, options, cancel, &claim)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::mpsc;

    const URL: &str = "https://example.com/a";

    /// Downloads a file, unless the address says to fail or to hang.
    const SCRIPT: &str = r#"#!/bin/sh
dir=
while [ $# -gt 0 ]; do
[ "$1" = -P ] && dir=$2
[ "$1" = -- ] && url=$2
shift
done
case $url in
*fail*) echo 'ERROR: Private video' >&2; exit 1 ;;
*hang*) echo part > "$dir/x.part"; sleep 30; exit 1 ;;
esac
echo "handy-progress:50/100/NA"
echo data > "$dir/x.m4a"
echo "handy-path:$dir/x.m4a"
"#;

    struct Setup {
        root: tempfile::TempDir,
        manager: Arc<LinkImportManager>,
        lists: mpsc::Receiver<Vec<LinkImport>>,
        read: Arc<Mutex<Vec<String>>>,
        options: Arc<Mutex<Vec<JobOptions>>>,
    }

    fn setup(installed: bool) -> Setup {
        let root = tempfile::tempdir().unwrap();
        let script = root.path().join("yt-dlp");
        fs::write(&script, SCRIPT).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        let base = root.path().join("imports");
        fs::create_dir_all(base.join("link-old")).unwrap();
        fs::create_dir_all(base.join("other")).unwrap();
        let (sender, lists) = mpsc::channel();
        let sender = Mutex::new(sender);
        let read = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&read);
        let options = Arc::new(Mutex::new(Vec::new()));
        let given = Arc::clone(&options);
        let manager = LinkImportManager::start(Hooks {
            base,
            yt_dlp: Box::new(move |failed, _| {
                let newer = script.with_file_name("newer");
                if failed && newer.is_file() {
                    return Some(newer);
                }
                installed.then(|| script.clone())
            }),
            changed: Box::new(move |imports| {
                let _ = sender.lock().unwrap().send(imports);
            }),
            read: Box::new(move |file, import, options, _, claim| {
                assert!(file.is_file());
                if claim() {
                    given.lock().unwrap().push(options.clone());
                    seen.lock().unwrap().push(import.title.clone());
                }
                Ok(())
            }),
        });
        Setup {
            root,
            manager,
            lists,
            read,
            options,
        }
    }

    fn item(url: &str, title: &str) -> LinkItem {
        LinkItem {
            url: url.to_string(),
            title: title.to_string(),
            duration_secs: None,
        }
    }

    /// Every list up to and including the first that passes `done`.
    fn until(setup: &Setup, done: impl Fn(&[LinkImport]) -> bool) -> Vec<Vec<LinkImport>> {
        let mut lists = Vec::new();
        loop {
            let list = setup
                .lists
                .recv_timeout(Duration::from_secs(10))
                .expect("another change");
            let last = done(&list);
            lists.push(list);
            if last {
                return lists;
            }
        }
    }

    fn folders(setup: &Setup) -> Vec<String> {
        fs::read_dir(setup.root.path().join("imports"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    }

    fn failed(imports: &[LinkImport]) -> bool {
        matches!(
            imports.first().map(|i| &i.status),
            Some(LinkImportStatus::Failed { .. })
        )
    }

    #[test]
    fn a_finished_import_goes_through_its_states_and_leaves() {
        let setup = setup(true);
        // Leftovers go at start; other folders stay.
        assert_eq!(folders(&setup), ["other"]);
        import(&setup, vec![item(URL, "One")]).unwrap();
        let states: Vec<_> = until(&setup, <[LinkImport]>::is_empty)
            .into_iter()
            .filter_map(|list| list.into_iter().next().map(|i| i.status))
            .collect();
        use LinkImportStatus::*;
        assert_eq!(
            states,
            [
                Waiting,
                Downloading { percent: 0 },
                Downloading { percent: 50 },
                Reading
            ]
        );
        assert_eq!(*setup.read.lock().unwrap(), ["One"]);
        assert_eq!(folders(&setup), ["other"]);
    }

    #[test]
    fn a_failed_import_stays_until_retried_or_removed() {
        let setup = setup(true);
        import(&setup, vec![item("https://example.com/fail", "Bad")]).unwrap();
        let list = until(&setup, failed).pop().unwrap();
        assert_eq!(
            list[0].status,
            LinkImportStatus::Failed {
                error: "Private video".to_string()
            }
        );
        let id = list[0].id;
        setup.manager.retry(id);
        until(&setup, |l| l[0].status == LinkImportStatus::Waiting);
        until(&setup, failed);
        setup.manager.cancel(id);
        until(&setup, <[LinkImport]>::is_empty);
        assert!(setup.manager.imports().is_empty());
    }

    #[test]
    fn a_newer_yt_dlp_gets_a_second_try() {
        let setup = setup(true);
        let newer = setup.root.path().join("newer");
        fs::write(&newer, SCRIPT.replace("*fail*", "*never*")).unwrap();
        fs::set_permissions(&newer, fs::Permissions::from_mode(0o755)).unwrap();
        import(&setup, vec![item("https://example.com/fail", "Second")]).unwrap();
        let lists = until(&setup, <[LinkImport]>::is_empty);
        assert!(!lists.iter().any(|list| failed(list)));
        assert_eq!(*setup.read.lock().unwrap(), ["Second"]);
        assert_eq!(folders(&setup), ["other"]);
    }

    #[test]
    fn cancel_stops_the_running_one_at_once_and_the_next_one_runs() {
        let setup = setup(true);
        import(
            &setup,
            vec![
                item("https://example.com/hang", "Slow"),
                item(URL, "Next"),
                item(URL, "Dropped"),
            ],
        )
        .unwrap();
        until(&setup, |l| {
            matches!(l[0].status, LinkImportStatus::Downloading { .. })
        });
        let ids: Vec<_> = setup.manager.imports().iter().map(|i| i.id).collect();
        setup.manager.cancel(ids[2]);
        let started = Instant::now();
        setup.manager.cancel(ids[0]);
        until(&setup, <[LinkImport]>::is_empty);
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(*setup.read.lock().unwrap(), ["Next"]);
        assert_eq!(folders(&setup), ["other"]);
    }

    #[test]
    fn shutdown_ends_the_download_and_removes_its_folder() {
        let setup = setup(true);
        import(&setup, vec![item("https://example.com/hang", "Slow")]).unwrap();
        until(&setup, |l| {
            matches!(l[0].status, LinkImportStatus::Downloading { .. })
        });
        let started = Instant::now();
        setup.manager.shutdown();
        assert!(started.elapsed() < SHUTDOWN_WAIT);
        assert!(!setup.manager.lock().downloading);
        assert_eq!(folders(&setup), ["other"]);
    }

    #[test]
    fn errors_have_the_names_the_frontend_translates() {
        let setup = setup(false);
        let check = |url| setup.manager.check(url).map(|_| ());
        assert_eq!(check("file:///x"), Err("invalid-link".to_string()));
        assert_eq!(check(URL), Err("yt-dlp-missing".to_string()));
        assert_eq!(
            import(&setup, vec![item(URL, "a"), item("-x", "b")]),
            Err("invalid-link".to_string())
        );
        assert!(setup.manager.imports().is_empty());
        import(&setup, vec![item(URL, "a")]).unwrap();
        let list = until(&setup, failed).pop().unwrap();
        assert_eq!(
            list[0].status,
            LinkImportStatus::Failed {
                error: "yt-dlp-missing".to_string()
            }
        );
    }

    fn import(setup: &Setup, items: Vec<LinkItem>) -> Result<(), String> {
        setup.manager.import(items, JobOptions::default())
    }

    #[test]
    fn every_link_keeps_its_options_through_the_download_and_a_retry() {
        let setup = setup(true);
        let options = |model: &str, speakers| JobOptions {
            model: Some(model.to_string()),
            speakers,
        };
        let (first, second) = (options("a", true), options("b", false));
        let failing = item("https://example.com/fail", "Bad");
        setup.manager.import(vec![failing], first.clone()).unwrap();
        setup
            .manager
            .import(vec![item(URL, "Good")], second.clone())
            .unwrap();
        let list = until(&setup, |l| l.len() == 1 && failed(l)).pop().unwrap();
        // Now it downloads.
        let newer = setup.root.path().join("newer");
        fs::write(&newer, SCRIPT.replace("*fail*", "*never*")).unwrap();
        fs::set_permissions(&newer, fs::Permissions::from_mode(0o755)).unwrap();
        setup.manager.retry(list[0].id);
        until(&setup, <[LinkImport]>::is_empty);
        assert_eq!(*setup.options.lock().unwrap(), [second, first]);
    }

    #[test]
    fn titles_from_the_web_are_cleaned() {
        assert_eq!(clean_title(" a\nb\u{202e}c\u{0} ", URL), "a bc");
        assert_eq!(clean_title("\n", URL), URL);
        assert_eq!(clean_title(&"ä".repeat(500), URL).chars().count(), 200);
    }
}
