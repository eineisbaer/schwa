//! Places in a transcript a careful transcriber would mark, for a person to
//! decide on. Everything is found on this computer.

mod apple;
mod find;

use crate::audio_toolkit::{read_wav_samples, SpeechScorer};
use crate::managers::audio::create_detector;
use crate::managers::history::{HistoryManager, StoredReview};
use crate::settings::VadBackend;
use crate::transcript_cues::Cues;
use anyhow::{anyhow, Result};
use log::warn;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// The sound is gone through in blocks, so that a dictation is not kept waiting.
const BLOCK: usize = 5 * 60 * 16_000;
const DICTATION_POLL: Duration = Duration::from_millis(500);
/// One recording at a time; a second asker then finds it done.
static LOOKING: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SuggestionKind {
    /// A person, place or organisation.
    Name,
    /// Laughter, a door bell and the like.
    Sound,
    /// Somebody speaks and no word is written.
    Unclear,
    /// A word spoken much longer than usual.
    Drawn,
}

/// One place, tied to its time so that editing the text does not move it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Suggestion {
    pub kind: SuggestionKind,
    pub start_ms: u32,
    pub end_ms: u32,
    /// The name or the drawn-out word as written, the kind of sound
    /// ("laughter"), or nothing.
    pub text: String,
}

/// What a person decided while going through, kept with the recording.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct Decisions {
    pub rejected: Vec<Suggestion>,
    /// Where going through stopped.
    pub at: Option<Suggestion>,
}

/// The suggestions for a recording and what was decided about them.
#[derive(Clone, Debug, Serialize, Type)]
pub struct Review {
    pub found: Vec<Suggestion>,
    #[serde(flatten)]
    pub decisions: Decisions,
}

/// Everything there is to suggest. `wait` returns once there is time for it.
fn find_all(
    cues: &Cues,
    language: &str,
    samples: &[f32],
    detector: Option<&mut dyn SpeechScorer>,
    wait: &dyn Fn(),
) -> Vec<Suggestion> {
    wait();
    let mut found = find::names(cues, |text| {
        apple::names(text, language).unwrap_or_else(|| {
            warn!("No names could be looked for");
            Vec::new()
        })
    });

    let labels = find::sound_labels();
    let mut heard = Vec::new();
    for (block, number) in samples.chunks(BLOCK).zip(0u32..) {
        wait();
        let offset = number * (BLOCK / 16) as u32;
        for mut window in apple::sounds(block, &labels).unwrap_or_default() {
            window.start_ms += offset;
            window.end_ms += offset;
            heard.push(window);
        }
    }

    if let Some(detector) = detector {
        let frame = detector.frame_samples();
        let mut scores = Vec::with_capacity(samples.len() / frame);
        for block in samples.chunks(BLOCK - BLOCK % frame) {
            wait();
            match detector.score(&block[..block.len() - block.len() % frame]) {
                Ok(more) => scores.extend(more),
                Err(e) => {
                    warn!("Could not tell where somebody speaks: {e}");
                    scores.clear();
                    break;
                }
            }
        }
        let speech = find::speech_spans(&scores, (frame / 16) as u32);
        found.extend(find::unclear(cues, &speech, &heard));
        found.extend(find::drawn_out(cues, &speech));
    }
    found.extend(find::sounds(cues, &heard));
    found.sort_by_key(|s| s.start_ms);
    found
}

/// The recording's language as the tagger knows it, or "" to have it recognised.
fn language_code(language: Option<&str>) -> &str {
    language
        .and_then(|l| l.split(['-', '_']).next())
        .filter(|l| l.len() == 2)
        .unwrap_or("")
}

/// The suggestions for entry `id` with what was decided about them, found now
/// if that was never done. Takes a while the first time, and waits out
/// dictation.
pub fn look(app: &AppHandle, id: i64) -> Result<Review> {
    let history = Arc::clone(&app.state::<Arc<HistoryManager>>());
    let wait = || {
        while crate::tray::dictation_in_progress(app) {
            std::thread::sleep(DICTATION_POLL);
        }
    };
    let read = || history.get_review(id);
    stored_or_searched(&LOOKING, read, |stored| {
        let entry = tauri::async_runtime::block_on(history.get_entry_by_id(id))?
            .ok_or_else(|| anyhow!("History entry {id} not found"))?;
        let Some(cues) = history.get_cues(id)? else {
            return Ok(Review {
                found: Vec::new(),
                decisions: stored.decisions,
            });
        };
        // Without the sound there are still names.
        let samples =
            read_wav_samples(history.get_audio_file_path(&entry.file_name)).unwrap_or_default();
        wait();
        let mut detector = (!samples.is_empty())
            .then(|| create_detector(VadBackend::Silero, app))
            .and_then(|made| made.inspect_err(|e| warn!("{e}")).ok());
        let found = find_all(
            &cues,
            language_code(entry.language.as_deref()),
            &samples,
            detector.as_deref_mut().map(|d| d as &mut dyn SpeechScorer),
            &wait,
        );
        history.save_suggestions(id, stored.written.as_deref(), &found)?;
        Ok(Review {
            found,
            decisions: stored.decisions,
        })
    })
}

/// What `read` finds stored, at once. Only for what was never looked through
/// is there a `search`, one recording at a `turn`.
fn stored_or_searched(
    turn: &Mutex<()>,
    read: impl Fn() -> Result<StoredReview>,
    search: impl FnOnce(StoredReview) -> Result<Review>,
) -> Result<Review> {
    let mut stored = read()?;
    let mut _one = None;
    if stored.found.is_none() {
        _one = Some(turn.lock().unwrap_or_else(PoisonError::into_inner));
        // Whoever had the turn may have searched this one.
        stored = read()?;
    }
    match stored.found {
        Some(found) => Ok(Review {
            found,
            decisions: stored.decisions,
        }),
        None => search(stored),
    }
}

/// Looks right after a text was written, so that nobody waits for it later.
pub fn look_later(app: &AppHandle, id: i64) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = look(&app, id) {
            warn!("Could not look for suggestions in entry {id}: {e}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript_cues::{Cue, CueKind};
    use std::path::Path;

    #[test]
    fn stored_suggestions_do_not_wait_for_another_search() {
        static TURN: Mutex<()> = Mutex::new(());
        let _searching = TURN.lock().unwrap();
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let read = || {
                Ok(StoredReview {
                    found: Some(Vec::new()),
                    decisions: Decisions::default(),
                    written: None,
                })
            };
            let review = stored_or_searched(&TURN, read, |_| unreachable!("it is stored"));
            send.send(review.map(|review| review.found.len())).unwrap();
        });
        let answered = receive.recv_timeout(Duration::from_secs(2));
        assert!(matches!(answered, Ok(Ok(0))), "{answered:?}");
    }

    /// Every object in `value` that has a word, a start and an end.
    fn collect(value: &serde_json::Value, words: &mut Vec<Cue>) {
        if let Some(object) = value.as_object() {
            let text = object.get("word").or_else(|| object.get("text"));
            // Milliseconds, or else seconds.
            let ms = |ms: &str, s: &str| {
                let number = |key| object.get(key).and_then(serde_json::Value::as_f64);
                number(ms).or_else(|| number(s).map(|s| s * 1000.0))
            };
            if let (Some(start), Some(end), Some(text)) = (
                ms("start_ms", "start"),
                ms("end_ms", "end"),
                text.and_then(|t| t.as_str()),
            ) {
                if !text.trim().contains(' ') {
                    words.push(Cue {
                        start_ms: start as u32,
                        end_ms: end as u32,
                        text: text.trim().to_string(),
                        speaker: None,
                        mark: None,
                    });
                    return;
                }
            }
            object.values().for_each(|v| collect(v, words));
        } else if let Some(array) = value.as_array() {
            array.iter().for_each(|v| collect(v, words));
        }
    }

    /// What is suggested for real recordings, with word times beside them as
    /// `<name>.json`:
    /// RECORDINGS=<folder> cargo test --locked --lib real_suggestions -- --ignored --nocapture
    #[test]
    #[ignore = "needs recordings"]
    fn real_suggestions() {
        let dir = std::env::var("RECORDINGS").expect("RECORDINGS names a folder");
        let model =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/models/silero-vad-v6.2-F32.gguf");
        for name in ["zeitzeuge", "schmied"] {
            let path = Path::new(&dir).join(format!("{name}.wav"));
            if !path.exists() {
                println!("{name}: no recording, skipped");
                continue;
            }
            let samples = crate::audio_toolkit::decode_audio_file(&path).unwrap();
            let mut items = Vec::new();
            match std::fs::read_to_string(path.with_extension("json")) {
                Ok(json) => collect(&serde_json::from_str(&json).unwrap(), &mut items),
                Err(_) => println!("{name}: no word times"),
            }
            let mut cues = Cues {
                kind: CueKind::Word,
                items,
                pauses: crate::pauses::measure(&samples),
                notes: Vec::new(),
            };
            crate::verbatim::mark(&mut cues, Some("de"));
            let mut detector = crate::audio_toolkit::SileroVad::new(&model, 0.5).unwrap();
            let started = std::time::Instant::now();
            let found = find_all(&cues, "de", &samples, Some(&mut detector), &|| ());
            println!(
                "== {name}: {:.0} s, {} words, looked for {:?}",
                samples.len() as f64 / 16_000.0,
                cues.items.len(),
                started.elapsed()
            );
            for s in &found {
                let around: Vec<&str> = cues
                    .items
                    .iter()
                    .filter(|c| c.end_ms + 2000 > s.start_ms && c.start_ms < s.end_ms + 2000)
                    .map(|c| c.text.as_str())
                    .collect();
                println!(
                    "{:?} {:.1}-{:.1} {} | {}",
                    s.kind,
                    f64::from(s.start_ms) / 1000.0,
                    f64::from(s.end_ms) / 1000.0,
                    s.text,
                    around.join(" ")
                );
            }
            for window in apple::sounds(&samples, &find::sound_labels()).unwrap_or_default() {
                println!(
                    "  heard {:.1} {} {:.2}",
                    f64::from(window.start_ms) / 1000.0,
                    window.label,
                    window.confidence
                );
            }
        }
    }
}
