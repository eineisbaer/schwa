//! Background transcriptions (a file, or an entry transcribed again), one at
//! a time in chunks that yield to dictation. Progress is kept in memory.

use anyhow::{anyhow, Result};
use log::{error, info, warn};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::cell::Cell;
use std::collections::VecDeque;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;
use transcribe_cpp::CancelToken;

use crate::actions::process_transcription_output;
use crate::audio_toolkit::{read_wav_samples, save_wav_file};
use crate::managers::ffmpeg;
use crate::managers::history::{HistoryEntry, HistoryManager};
use crate::managers::model::ModelManager;
use crate::managers::original_sound;
use crate::managers::transcription::{
    panic_payload_message, ChunkControl, Transcription, TranscriptionManager,
};
use crate::notices::{self, Notice, NoticeCode, NoticeSource};

/// How often a waiting chunk checks whether dictation has finished.
const DICTATION_POLL: Duration = Duration::from_millis(200);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum TranscriptionJobStatus {
    /// Waiting behind another job.
    Queued,
    /// `percent` of the audio is transcribed.
    Running {
        percent: u8,
    },
    /// The entry has its new text, or the job was cancelled.
    Finished,
    Failed {
        error: String,
    },
}

/// A background transcription of one History entry.
#[derive(Clone, Debug, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct TranscriptionJob {
    pub entry_id: i64,
    pub status: TranscriptionJobStatus,
}

/// What one transcription runs with, apart from the settings for dictation.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct JobOptions {
    /// `None` is the model selected for dictation.
    pub model: Option<String>,
    pub speakers: bool,
}

/// The error the frontend knows for a model that is not downloaded.
const MODEL_MISSING: &str = "model-missing";

/// The model a job with `options` runs on, if it is there.
fn model_for(
    options: &JobOptions,
    selected: &str,
    downloaded: impl FnOnce(&str) -> bool,
) -> Result<String> {
    let model = options.model.as_deref().unwrap_or(selected);
    if !downloaded(model) {
        return Err(anyhow!(MODEL_MISSING));
    }
    Ok(model.to_string())
}

struct Running {
    entry_id: i64,
    cancelled: Arc<AtomicBool>,
    /// Stops a separation of speakers that is under way.
    separation: CancelToken,
}

#[derive(Default)]
struct Jobs {
    /// Entries waiting to be transcribed again. They go before files:
    /// someone is waiting on them.
    retries: VecDeque<(i64, JobOptions)>,
    /// New recordings waiting to be transcribed.
    files: VecDeque<(i64, JobOptions)>,
    running: Option<Running>,
}

impl Jobs {
    fn has(&self, entry_id: i64) -> bool {
        self.running
            .as_ref()
            .is_some_and(|r| r.entry_id == entry_id)
            || self
                .retries
                .iter()
                .chain(&self.files)
                .any(|(id, _)| *id == entry_id)
    }

    /// Queues the entry unless it already has a job; whether it did.
    fn push(&mut self, entry_id: i64, options: JobOptions, retry: bool) -> bool {
        if self.has(entry_id) {
            return false;
        }
        let queue = if retry {
            &mut self.retries
        } else {
            &mut self.files
        };
        queue.push_back((entry_id, options));
        true
    }

    /// The next entry, its options, and whether it is transcribed again.
    fn pop(&mut self) -> Option<(i64, JobOptions, bool)> {
        if let Some((entry_id, options)) = self.retries.pop_front() {
            return Some((entry_id, options, true));
        }
        let (entry_id, options) = self.files.pop_front()?;
        Some((entry_id, options, false))
    }

    fn is_idle(&self) -> bool {
        self.running.is_none() && self.retries.is_empty() && self.files.is_empty()
    }

    /// Drops the entry from the queues; whether it was in one.
    fn unqueue(&mut self, entry_id: i64) -> bool {
        let before = self.retries.len() + self.files.len();
        self.retries.retain(|(id, _)| *id != entry_id);
        self.files.retain(|(id, _)| *id != entry_id);
        self.retries.len() + self.files.len() != before
    }
}

/// A recording made from a file, removed again unless History takes it.
pub struct Recording {
    file_name: String,
    path: PathBuf,
    /// The sound as it came, beside the recording.
    original: Option<PathBuf>,
    kept: bool,
}

impl Recording {
    fn original_name(&self) -> Option<String> {
        let name = self.original.as_ref()?.file_name()?;
        Some(name.to_string_lossy().into_owned())
    }
}

impl Drop for Recording {
    fn drop(&mut self) {
        if !self.kept {
            remove_recording(&self.path);
            if let Some(original) = &self.original {
                remove_recording(original);
            }
        }
    }
}

pub struct TranscriptionJobManager {
    app: AppHandle,
    jobs: Mutex<Jobs>,
    wake: Condvar,
}

impl TranscriptionJobManager {
    /// Starts the thread that runs the jobs.
    pub fn new(app: &AppHandle) -> Arc<Self> {
        let manager = Arc::new(Self {
            app: app.clone(),
            jobs: Mutex::new(Jobs::default()),
            wake: Condvar::new(),
        });
        let runner = Arc::clone(&manager);
        thread::Builder::new()
            .name("transcription-jobs".into())
            .spawn(move || runner.run_jobs())
            .expect("Failed to start the transcription job thread");
        manager
    }

    /// Whether the entry is queued or being transcribed.
    pub fn has_job(&self, entry_id: i64) -> bool {
        self.lock().has(entry_id)
    }

    fn lock(&self) -> MutexGuard<'_, Jobs> {
        self.jobs
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Decodes `path` into a recording, then adds it to History and queues
    /// it. The recording exists first, so no entry is ever without audio.
    pub fn transcribe_file(&self, path: PathBuf, options: JobOptions) -> Result<HistoryEntry> {
        self.model(&options)?;
        let cancel = AtomicBool::new(false);
        let recording = self.record_file(&path, original_sound::Source::Theirs, &cancel)?;
        let source_name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.display().to_string());
        self.add_recording(recording, source_name, None, options)
    }

    /// Adds sound recorded for an entry, which has no source name, to History
    /// and queues its transcription.
    pub fn transcribe_samples(&self, samples: &[f32], options: JobOptions) -> Result<HistoryEntry> {
        self.model(&options)?;
        let mut recording = self.keep_samples(samples)?;
        let hm = self.app.state::<Arc<HistoryManager>>();
        let entry = hm.save_recording_entry(recording.file_name.clone())?;
        recording.kept = true;
        info!("Queued the recording of history entry {}", entry.id);
        self.queue(entry.id, options, false);
        Ok(entry)
    }

    /// The model a job with `options` runs on.
    fn model(&self, options: &JobOptions) -> Result<String> {
        let selected = crate::settings::get_settings(&self.app).selected_model;
        let models = self.app.state::<Arc<ModelManager>>();
        model_for(options, &selected, |id| {
            models
                .get_model_info(id)
                .is_some_and(|model| model.is_downloaded)
        })
    }

    /// Decodes `path` into a recording that is not in History yet, and keeps
    /// its sound as it came beside it. `cancel` stops a conversion.
    pub fn record_file(
        &self,
        path: &Path,
        whose: original_sound::Source,
        cancel: &AtomicBool,
    ) -> Result<Recording> {
        let temp = crate::managers::link_queue::imports_dir(&self.app)?;
        let ffmpeg = ffmpeg::find_ffmpeg();
        let ffmpeg = ffmpeg.as_deref();
        let mut recording = self.new_recording();
        let hm = self.app.state::<Arc<HistoryManager>>();
        let dir = hm.recordings_dir();
        let stem = recording.file_name.trim_end_matches(".wav");
        // Without the original the transcription goes on as ever.
        recording.original = original_sound::keep(path, whose, dir, stem, ffmpeg, cancel)
            .unwrap_or_else(|e| {
                warn!("Could not keep the sound of {}: {e}", path.display());
                None
            })
            .map(|name| dir.join(name));
        let original = recording.original.as_deref();
        let (samples, plays) = original_sound::sound_of(path, original, ffmpeg, &temp, cancel)?;
        if samples.is_empty() {
            return Err(anyhow!("The file has no audio"));
        }
        if !plays {
            warn!("The sound of {} would play only in part", path.display());
            if let Some(original) = recording.original.take() {
                remove_recording(&original);
            }
        }
        write_recording(&recording.path, &samples)?;
        Ok(recording)
    }

    /// A name for a recording that is still to be written.
    fn new_recording(&self) -> Recording {
        let hm = self.app.state::<Arc<HistoryManager>>();
        let file_name = format!("handy-file-{}.wav", chrono::Utc::now().timestamp_millis());
        Recording {
            path: hm.get_audio_file_path(&file_name),
            file_name,
            original: None,
            kept: false,
        }
    }

    /// Writes `samples` (16 kHz mono) as a recording.
    fn keep_samples(&self, samples: &[f32]) -> Result<Recording> {
        let recording = self.new_recording();
        write_recording(&recording.path, samples)?;
        Ok(recording)
    }

    /// Adds a recording to History and queues its transcription.
    pub fn add_recording(
        &self,
        mut recording: Recording,
        source_name: String,
        source_url: Option<String>,
        options: JobOptions,
    ) -> Result<HistoryEntry> {
        let hm = self.app.state::<Arc<HistoryManager>>();
        let entry = hm.save_file_entry(
            recording.file_name.clone(),
            source_name,
            source_url,
            recording.original_name(),
        )?;
        recording.kept = true;
        info!("Queued file transcription for history entry {}", entry.id);
        self.queue(entry.id, options, false);
        Ok(entry)
    }

    /// Queues the entry to be transcribed again from its recording, ahead
    /// of any file.
    pub fn retry(&self, entry_id: i64, options: JobOptions) {
        self.queue(entry_id, options, true);
    }

    /// Queues the entry to be transcribed from its recording, unless it
    /// already is.
    fn queue(&self, entry_id: i64, options: JobOptions, retry: bool) {
        {
            let mut jobs = self.lock();
            if !jobs.push(entry_id, options, retry) {
                return;
            }
            self.sync_job_active(&jobs);
        }
        self.emit(entry_id, TranscriptionJobStatus::Queued);
        crate::tray::update_tray_menu(&self.app);
        self.wake.notify_one();
    }

    /// Stops the entry's job: a queued one is dropped, a running one stops
    /// before its next chunk.
    pub fn cancel(&self, entry_id: i64) {
        let (was_queued, idle) = {
            let mut jobs = self.lock();
            let was_queued = jobs.unqueue(entry_id);
            if let Some(running) = jobs.running.as_ref().filter(|r| r.entry_id == entry_id) {
                running.cancelled.store(true, Ordering::Release);
                running.separation.cancel();
            }
            self.sync_job_active(&jobs);
            (was_queued, jobs.is_idle())
        };
        // A running job reports its own end from the job loop; a queued one
        // never reaches it, so it is reported here.
        if was_queued {
            if idle && !crate::tray::dictation_in_progress(&self.app) {
                self.app
                    .state::<Arc<TranscriptionManager>>()
                    .release_job_model();
            }
            crate::tray::update_tray_menu(&self.app);
            self.emit(entry_id, TranscriptionJobStatus::Finished);
        }
    }

    /// Keeps the model held for as long as any job is queued or running.
    fn sync_job_active(&self, jobs: &Jobs) {
        self.app
            .state::<Arc<TranscriptionManager>>()
            .set_job_active(!jobs.is_idle());
    }

    fn emit(&self, entry_id: i64, status: TranscriptionJobStatus) {
        if let Err(e) = (TranscriptionJob { entry_id, status }).emit(&self.app) {
            error!("Failed to emit transcription job event: {}", e);
        }
    }

    fn run_jobs(&self) {
        loop {
            let (entry_id, options, retry, cancelled, separation) = {
                let mut jobs = self.lock();
                let (entry_id, options, retry) = loop {
                    if let Some(next) = jobs.pop() {
                        break next;
                    }
                    jobs = self
                        .wake
                        .wait(jobs)
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                };
                let cancelled = Arc::new(AtomicBool::new(false));
                let separation = CancelToken::new();
                jobs.running = Some(Running {
                    entry_id,
                    cancelled: Arc::clone(&cancelled),
                    separation: separation.clone(),
                });
                (entry_id, options, retry, cancelled, separation)
            };
            self.emit(entry_id, TranscriptionJobStatus::Running { percent: 0 });

            // A panic fails only this job; the rest of the loop still has to
            // run, or the model would stay held and the queue stuck.
            let result = catch_unwind(AssertUnwindSafe(|| {
                self.run_job(entry_id, &options, retry, &cancelled, &separation)
            }))
            .unwrap_or_else(|payload| Err(crashed(payload.as_ref())));

            let idle = {
                let mut jobs = self.lock();
                jobs.running = None;
                self.sync_job_active(&jobs);
                jobs.is_idle()
            };
            let tm = self.app.state::<Arc<TranscriptionManager>>();
            if idle {
                // A dictation under way unloads the model itself when it ends.
                if !crate::tray::dictation_in_progress(&self.app) {
                    tm.release_job_model();
                }
                crate::tray::update_tray_menu(&self.app);
            }
            let status = match result {
                Err(e) if !cancelled.load(Ordering::Acquire) => {
                    warn!("Transcription of history entry {} failed: {}", entry_id, e);
                    let mut notice =
                        Notice::new(NoticeCode::FileTranscriptionFailed, NoticeSource::File);
                    // The code alone tells a reader nothing.
                    if e.to_string() != MODEL_MISSING {
                        notice = notice.with_detail(e.to_string());
                    }
                    notices::raise(&self.app, notice);
                    TranscriptionJobStatus::Failed {
                        error: e.to_string(),
                    }
                }
                Ok(JobEnd::Finished {
                    post_process_failed,
                    save_failed,
                }) => {
                    // Clear first, so the warning about this job survives it.
                    notices::clear(&self.app, NoticeSource::File);
                    if post_process_failed {
                        notices::raise(
                            &self.app,
                            Notice::new(NoticeCode::FilePostProcessFailed, NoticeSource::File),
                        );
                    }
                    // Last: an unsaved file matters more than unpolished text.
                    if let Some(notice) = save_failed {
                        notices::raise(&self.app, notice);
                    }
                    TranscriptionJobStatus::Finished
                }
                _ => TranscriptionJobStatus::Finished,
            };
            self.emit(entry_id, status);
        }
    }

    fn run_job(
        &self,
        entry_id: i64,
        options: &JobOptions,
        retry: bool,
        cancelled: &AtomicBool,
        separation: &CancelToken,
    ) -> Result<JobEnd> {
        let model = self.model(options)?;
        let hm = Arc::clone(&self.app.state::<Arc<HistoryManager>>());
        let tm = Arc::clone(&self.app.state::<Arc<TranscriptionManager>>());
        let entry = tauri::async_runtime::block_on(hm.get_entry_by_id(entry_id))?
            .ok_or_else(|| anyhow!("History entry {} not found", entry_id))?;
        let samples = read_wav_samples(hm.get_audio_file_path(&entry.file_name))
            .map_err(|e| anyhow!("Failed to load audio: {}", e))?;
        if samples.is_empty() {
            return Err(anyhow!("Recording has no audio samples"));
        }

        // Without the speaker model the text is kept as it is.
        let speaker_model = options
            .speakers
            .then(|| self.app.state::<Arc<ModelManager>>().speaker_model_path())
            .flatten();
        let voices = speaker_model.as_ref().map(|_| samples.clone());

        let control = Control {
            manager: self,
            entry_id: entry.id,
            cancelled,
            percent: Cell::new(0),
        };
        let Some(Transcription {
            text,
            language,
            cues,
        }) = tm.transcribe_in_chunks_with(&model, samples, &control)?
        else {
            return Ok(JobEnd::Cancelled);
        };
        if text.is_empty() {
            return Err(anyhow!("Recording contains no speech"));
        }
        if cancelled.load(Ordering::Acquire) {
            return Ok(JobEnd::Cancelled);
        }
        let cues = match (speaker_model, voices, cues) {
            (Some(model), Some(samples), Some(cues)) => Some(crate::speakers::with_speakers(
                &model, &samples, cues, separation,
            )),
            (_, _, cues) => cues,
        };
        if cancelled.load(Ordering::Acquire) {
            return Ok(JobEnd::Cancelled);
        }

        let processed = tauri::async_runtime::block_on(process_transcription_output(
            &self.app,
            &text,
            entry.post_process_requested,
        ));
        // Post-processing can take a while; a cancel during it still wins.
        if cancelled.load(Ordering::Acquire) {
            return Ok(JobEnd::Cancelled);
        }
        let post_process_failed = processed.post_process_failed;
        hm.update_transcription(
            entry.id,
            text,
            processed.post_processed_text,
            processed.post_process_prompt,
            language,
            cues,
            Some(model),
        )?;
        crate::review::look_later(&self.app, entry.id);
        // New recordings, files and links; a dictation is saved on request.
        let save_failed = (!retry || entry.source_name.is_some())
            .then(|| crate::auto_save::after_job(&self.app, entry.id))
            .flatten();
        Ok(JobEnd::Finished {
            post_process_failed,
            save_failed,
        })
    }
}

/// A cancelled job changes no notices.
enum JobEnd {
    Finished {
        post_process_failed: bool,
        save_failed: Option<Notice>,
    },
    Cancelled,
}

/// Writes `samples` (16 kHz mono) to `path`.
fn write_recording(path: &Path, samples: &[f32]) -> Result<()> {
    // Written aside and renamed, so a crash never leaves a partial one.
    let partial = path.with_extension("wav.partial");
    save_wav_file(&partial, samples)
        .and_then(|()| std::fs::rename(&partial, path).map_err(Into::into))
        .inspect_err(|_| remove_recording(&partial))
}

/// Best-effort cleanup; the caller is already reporting the failure.
fn remove_recording(path: &Path) {
    if let Err(e) = std::fs::remove_file(path) {
        if e.kind() != std::io::ErrorKind::NotFound {
            error!("Failed to remove {}: {}", path.display(), e);
        }
    }
}

fn crashed(payload: &(dyn std::any::Any + Send)) -> anyhow::Error {
    anyhow!("Transcription crashed: {}", panic_payload_message(payload))
}

struct Control<'a> {
    manager: &'a TranscriptionJobManager,
    entry_id: i64,
    cancelled: &'a AtomicBool,
    /// The last percent reported; the job starts at 0.
    percent: Cell<u8>,
}

impl ChunkControl for Control<'_> {
    fn proceed(&self) -> bool {
        // Dictation goes first: wait out a recording and its transcription.
        // A chunk started while a stream is open would end that stream.
        loop {
            if self.cancelled.load(Ordering::Acquire) {
                return false;
            }
            if !crate::tray::dictation_in_progress(&self.manager.app) {
                return true;
            }
            thread::sleep(DICTATION_POLL);
        }
    }

    fn dictating(&self) -> bool {
        crate::tray::dictation_in_progress(&self.manager.app)
    }

    fn progress(&self, done: usize, total: usize) {
        // The chunk a cancel caught still finishes; don't report it as running.
        if self.cancelled.load(Ordering::Acquire) {
            return;
        }
        let percent = (done * 100 / total.max(1)).min(100) as u8;
        if self.percent.replace(percent) == percent {
            return;
        }
        self.manager
            .emit(self.entry_id, TranscriptionJobStatus::Running { percent });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(model: &str, speakers: bool) -> JobOptions {
        JobOptions {
            model: Some(model.to_string()),
            speakers,
        }
    }

    #[test]
    fn jobs_keep_their_options_and_retries_go_first() {
        let mut jobs = Jobs::default();
        assert!(jobs.push(1, with("a", true), false));
        assert!(jobs.push(2, JobOptions::default(), false));
        assert!(jobs.push(3, with("b", false), true));
        // A second request for an entry that waits changes nothing.
        assert!(!jobs.push(1, with("c", false), true));
        let order: Vec<_> = std::iter::from_fn(|| jobs.pop()).collect();
        assert_eq!(
            order,
            [
                (3, with("b", false), true),
                (1, with("a", true), false),
                (2, JobOptions::default(), false),
            ]
        );
        assert!(jobs.is_idle());
    }

    #[test]
    fn a_cancelled_job_leaves_the_queue() {
        let mut jobs = Jobs::default();
        jobs.push(1, with("a", true), false);
        jobs.push(2, with("b", true), true);
        assert!(jobs.unqueue(2));
        assert!(!jobs.unqueue(2));
        assert_eq!(jobs.pop(), Some((1, with("a", true), false)));
    }

    #[test]
    fn a_job_runs_on_its_own_model_or_on_dictations() {
        let there = |id: &str| id != "gone";
        let model = |options: &JobOptions, selected| {
            model_for(options, selected, there).map_err(|e| e.to_string())
        };
        assert_eq!(model(&with("a", false), "mine"), Ok("a".to_string()));
        assert_eq!(
            model(&JobOptions::default(), "mine"),
            Ok("mine".to_string())
        );
        let missing = Err("model-missing".to_string());
        assert_eq!(model(&with("gone", false), "mine"), missing);
        assert_eq!(model(&JobOptions::default(), "gone"), missing);
    }
}
