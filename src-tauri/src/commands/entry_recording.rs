//! Recording a new entry with the microphone: the sound stays in memory until
//! it is transcribed or thrown away.

use crate::managers::audio::{AudioRecordingManager, ALREADY_RECORDING};
use crate::managers::history::HistoryEntry;
use crate::managers::transcription_jobs::{JobOptions, TranscriptionJobManager};
use log::error;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use tauri::{AppHandle, Emitter, Manager, State};

/// The microphone as a new entry needs it.
pub trait Microphone {
    /// Records everything, silence included. `busy` while it is in use.
    fn start(&self) -> Result<(), String>;
    /// The sound since `start` (16 kHz mono); `None` if it was lost.
    fn stop(&self) -> Option<Vec<f32>>;
}

impl Microphone for AudioRecordingManager {
    fn start(&self) -> Result<(), String> {
        self.start_entry_recording().map_err(|e| {
            if e.to_string() == ALREADY_RECORDING {
                "busy".to_string()
            } else {
                format!("{e:#}")
            }
        })
    }

    fn stop(&self) -> Option<Vec<f32>> {
        self.stop_entry_recording()
    }
}

#[derive(Default)]
enum Take {
    #[default]
    Nothing,
    Running,
    Held(Vec<f32>),
}

#[derive(Default)]
pub struct EntryRecording(Mutex<Take>);

impl EntryRecording {
    fn lock(&self) -> MutexGuard<'_, Take> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether quitting now would throw a sound away. Never waits: while the
    /// lock is taken, the microphone or the disk is busy with one.
    fn would_lose_sound(&self) -> bool {
        match self.0.try_lock() {
            Ok(take) => !matches!(*take, Take::Nothing),
            Err(TryLockError::Poisoned(take)) => !matches!(*take.into_inner(), Take::Nothing),
            Err(TryLockError::WouldBlock) => true,
        }
    }

    /// A sound still held is replaced.
    fn start(&self, microphone: &impl Microphone) -> Result<(), String> {
        let mut take = self.lock();
        if matches!(*take, Take::Running) {
            return Err("busy".to_string());
        }
        microphone.start()?;
        *take = Take::Running;
        Ok(())
    }

    /// Keeps the sound and returns its length in milliseconds.
    fn stop(&self, microphone: &impl Microphone) -> Result<u32, String> {
        let mut take = self.lock();
        if !matches!(*take, Take::Running) {
            return Err("not-recording".to_string());
        }
        *take = Take::Nothing;
        let samples = microphone
            .stop()
            .filter(|samples| !samples.is_empty())
            .ok_or("no-audio")?;
        let ms = u32::try_from(samples.len() / 16).unwrap_or(u32::MAX);
        *take = Take::Held(samples);
        Ok(ms)
    }

    /// Lets go of the sound only once `transcribe` has taken it.
    fn transcribe<T>(
        &self,
        transcribe: impl FnOnce(&[f32]) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut take = self.lock();
        let Take::Held(samples) = &*take else {
            return Err("not-recording".to_string());
        };
        let done = transcribe(samples)?;
        *take = Take::Nothing;
        Ok(done)
    }

    fn discard(&self, microphone: &impl Microphone) {
        let mut take = self.lock();
        if matches!(*take, Take::Running) {
            microphone.stop();
        }
        *take = Take::Nothing;
    }
}

/// Quits the app, unless that would lose a new entry's sound: then the window
/// asks first, and ends the app itself.
pub fn quit(app: &AppHandle) {
    let recording = app.try_state::<Arc<EntryRecording>>();
    if recording.is_some_and(|recording| recording.would_lose_sound()) {
        crate::show_main_window(app);
        if let Err(e) = app.emit("quit-asked", ()) {
            error!("Failed to ask before quitting: {e}");
        }
    } else {
        app.exit(0);
    }
}

/// Opening the microphone and writing the sound take a while; the main thread
/// and the async runtime's stay free.
async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn start_entry_recording(
    recording: State<'_, Arc<EntryRecording>>,
    microphone: State<'_, Arc<AudioRecordingManager>>,
) -> Result<(), String> {
    let (recording, microphone) = (Arc::clone(&recording), Arc::clone(&microphone));
    blocking(move || recording.start(&*microphone)).await
}

/// Stops recording, keeps the sound and returns its length in milliseconds.
#[tauri::command]
#[specta::specta]
pub async fn stop_entry_recording(
    recording: State<'_, Arc<EntryRecording>>,
    microphone: State<'_, Arc<AudioRecordingManager>>,
) -> Result<u32, String> {
    let (recording, microphone) = (Arc::clone(&recording), Arc::clone(&microphone));
    blocking(move || recording.stop(&*microphone)).await
}

/// Adds the recorded sound to History and queues its transcription.
#[tauri::command]
#[specta::specta]
pub async fn transcribe_entry_recording(
    recording: State<'_, Arc<EntryRecording>>,
    jobs: State<'_, Arc<TranscriptionJobManager>>,
    options: JobOptions,
) -> Result<HistoryEntry, String> {
    let (recording, jobs) = (Arc::clone(&recording), Arc::clone(&jobs));
    blocking(move || {
        recording.transcribe(|samples| {
            jobs.transcribe_samples(samples, options)
                .map_err(|e| e.to_string())
        })
    })
    .await
}

/// Throws the sound away, also while it is being recorded.
#[tauri::command]
#[specta::specta]
pub async fn discard_entry_recording(
    recording: State<'_, Arc<EntryRecording>>,
    microphone: State<'_, Arc<AudioRecordingManager>>,
) -> Result<(), String> {
    let (recording, microphone) = (Arc::clone(&recording), Arc::clone(&microphone));
    blocking(move || {
        recording.discard(&*microphone);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    #[derive(Default)]
    struct Fake {
        taken: Cell<bool>,
        running: Cell<bool>,
        sound: RefCell<Vec<f32>>,
    }

    impl Microphone for Fake {
        fn start(&self) -> Result<(), String> {
            if self.taken.get() {
                return Err("busy".to_string());
            }
            self.running.set(true);
            Ok(())
        }

        fn stop(&self) -> Option<Vec<f32>> {
            assert!(self.running.replace(false), "stopped without a start");
            Some(self.sound.borrow().clone())
        }
    }

    fn fake(samples: usize) -> Fake {
        let fake = Fake::default();
        *fake.sound.borrow_mut() = vec![0.0; samples];
        fake
    }

    fn keep(recording: &EntryRecording) -> Result<usize, String> {
        recording.transcribe(|samples| Ok(samples.len()))
    }

    fn error(text: &str) -> String {
        text.to_string()
    }

    #[test]
    fn a_recording_is_held_until_it_is_transcribed() {
        let (recording, mic) = (EntryRecording::default(), fake(32_000));
        recording.start(&mic).unwrap();
        assert_eq!(keep(&recording), Err(error("not-recording")));
        assert_eq!(recording.stop(&mic), Ok(2000));
        // A missing model leaves the sound for another try.
        let failed: Result<(), _> = recording.transcribe(|_| Err(error("model-missing")));
        assert_eq!(failed, Err(error("model-missing")));
        assert_eq!(keep(&recording), Ok(32_000));
        assert_eq!(keep(&recording), Err(error("not-recording")));
    }

    #[test]
    fn a_taken_microphone_is_busy() {
        let (recording, mic) = (EntryRecording::default(), fake(16));
        mic.taken.set(true);
        assert_eq!(recording.start(&mic), Err(error("busy")));
        assert_eq!(recording.stop(&mic), Err(error("not-recording")));
        mic.taken.set(false);
        recording.start(&mic).unwrap();
        assert_eq!(recording.start(&mic), Err(error("busy")));
    }

    #[test]
    fn discarding_throws_the_sound_away_also_while_recording() {
        let (recording, mic) = (EntryRecording::default(), fake(16));
        recording.start(&mic).unwrap();
        recording.discard(&mic);
        assert!(!mic.running.get());
        assert_eq!(keep(&recording), Err(error("not-recording")));

        recording.start(&mic).unwrap();
        recording.stop(&mic).unwrap();
        recording.discard(&mic);
        assert_eq!(keep(&recording), Err(error("not-recording")));
        recording.discard(&mic);
    }

    #[test]
    fn only_a_running_or_held_recording_would_be_lost_by_quitting() {
        let (recording, mic) = (EntryRecording::default(), fake(16));
        assert!(!recording.would_lose_sound());
        recording.start(&mic).unwrap();
        assert!(recording.would_lose_sound());
        recording.stop(&mic).unwrap();
        assert!(recording.would_lose_sound());
        keep(&recording).unwrap();
        assert!(!recording.would_lose_sound());
        // While the microphone or the disk holds it, ask rather than wait.
        let _busy = recording.lock();
        assert!(recording.would_lose_sound());
    }

    #[test]
    fn a_recording_without_sound_is_an_error() {
        let (recording, mic) = (EntryRecording::default(), fake(0));
        recording.start(&mic).unwrap();
        assert_eq!(recording.stop(&mic), Err(error("no-audio")));
        assert_eq!(keep(&recording), Err(error("not-recording")));
    }
}
