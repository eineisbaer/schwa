//! Who spoke when, and which words are whose.

use anyhow::Result;
use log::warn;
use std::collections::HashSet;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::sync::Mutex;
use transcribe_cpp::{Backend, CancelToken, DiarizeOptions, Model, ModelOptions};

use crate::audio_toolkit::cpu_engine::init_cpu_backends;
use crate::audio_toolkit::read_wav_samples;
use crate::managers::history::HistoryManager;
use crate::managers::model::ModelManager;
use crate::managers::transcription_jobs::TranscriptionJobManager;
use crate::transcript_cues::{Cue, CueKind, Cues};
use crate::transcript_export::ends_sentence;

/// Longest name a speaker can be given, in characters.
const NAME_CHARS: usize = 60;
/// How many words a change of speaker may move to reach a sentence end, and
/// how long those words may last together.
const SNAP_WORDS: usize = 2;
const SNAP_MS: u32 = 900;
/// A voice heard for less than this is noise, not a speaker.
const VOICE_MS: u64 = 1000;

/// A stretch of one voice.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Turn {
    pub start_ms: u32,
    pub end_ms: u32,
    pub speaker: u8,
}

/// The voices in `samples` (16 kHz mono), in order of time.
pub fn separate(model: &Path, samples: &[f32], cancel: &CancelToken) -> Result<Vec<Turn>> {
    init_cpu_backends()?;
    let model = Model::load_with(
        model,
        &ModelOptions {
            backend: Backend::Cpu,
            device: None,
            ..Default::default()
        },
    )?;
    let mut session = model.diarize_session()?;
    session.set_cancel_token(cancel);
    let mut turns: Vec<Turn> = session
        .run(samples, &DiarizeOptions::default())?
        .iter()
        .map(|segment| Turn {
            start_ms: segment.t0_ms.max(0) as u32,
            end_ms: segment.t1_ms.max(0) as u32,
            speaker: segment.speaker_id.max(0) as u8,
        })
        .collect();
    turns.sort_by_key(|turn| (turn.start_ms, turn.end_ms));
    Ok(turns)
}

fn overlap(cue: &Cue, turn: &Turn) -> u32 {
    cue.end_ms
        .min(turn.end_ms)
        .saturating_sub(cue.start_ms.max(turn.start_ms))
}

/// The time between two stretches; 0 if they touch or overlap.
fn gap(a: (u32, u32), b: (u32, u32)) -> u32 {
    a.0.saturating_sub(b.1).max(b.0.saturating_sub(a.1))
}

/// The voice that overlaps `cue` most, else the nearest one in time.
fn voice_of(cue: &Cue, turns: &[Turn]) -> Option<u8> {
    let mut shared = [0u32; 256];
    for turn in turns {
        let total = &mut shared[usize::from(turn.speaker)];
        *total = total.saturating_add(overlap(cue, turn));
    }
    let best = turns
        .iter()
        .rev()
        .max_by_key(|turn| shared[usize::from(turn.speaker)])?;
    if shared[usize::from(best.speaker)] > 0 {
        return Some(best.speaker);
    }
    turns
        .iter()
        .min_by_key(|turn| gap((cue.start_ms, cue.end_ms), (turn.start_ms, turn.end_ms)))
        .map(|turn| turn.speaker)
}

fn closes_sentence(cue: &Cue) -> bool {
    cue.text
        .split_whitespace()
        .last()
        .is_some_and(ends_sentence)
}

/// Moves each change of speaker to a sentence end that is at most
/// `SNAP_WORDS` words and `SNAP_MS` away: the model hears the change a little
/// early or late.
fn snap_to_sentences(words: &[Cue], voices: &mut [u8]) {
    let mut i = 1;
    while i < words.len() {
        if voices[i - 1] == voices[i] || closes_sentence(&words[i - 1]) {
            i += 1;
            continue;
        }
        let target = (1..=SNAP_WORDS)
            .flat_map(|step| [i.checked_sub(step), Some(i + step)])
            .flatten()
            .filter(|&j| j > 0 && j < words.len() && closes_sentence(&words[j - 1]))
            .find(|&j| {
                let (from, to) = (i.min(j), i.max(j));
                // Never across another change of speaker.
                let own = voices[if j < i { i - 1 } else { i }];
                voices[from..to].iter().all(|&voice| voice == own)
                    && words[to - 1].end_ms.saturating_sub(words[from].start_ms) < SNAP_MS
            });
        match target {
            Some(j) if j < i => {
                let next = voices[i];
                voices[j..i].fill(next);
                i += 1;
            }
            Some(j) => {
                let previous = voices[i - 1];
                voices[i..j].fill(previous);
                i = j + 1;
            }
            None => i += 1,
        }
    }
}

/// A lone word of another voice inside a sentence is a mistake, unless it is
/// a sentence of its own, such as "Ja.".
fn absorb_lone_words(words: &[Cue], voices: &mut [u8]) {
    for i in 1..words.len().saturating_sub(1) {
        let around = voices[i - 1];
        let own_sentence = closes_sentence(&words[i - 1]) && closes_sentence(&words[i]);
        if around == voices[i + 1] && around != voices[i] && !own_sentence {
            voices[i] = around;
        }
    }
}

/// Gives each stretch of voices heard for under `VOICE_MS` to the nearest
/// other voice, whole, so a sentence is not torn. `false` if no voice is left.
fn drop_faint_voices(cues: &[Cue], voices: &mut [u8]) -> bool {
    let mut heard = [0u64; 256];
    for (cue, &voice) in cues.iter().zip(voices.iter()) {
        heard[usize::from(voice)] += u64::from(cue.end_ms.saturating_sub(cue.start_ms));
    }
    let faint = |voice: u8| heard[usize::from(voice)] < VOICE_MS;
    let mut from = 0;
    while from < voices.len() {
        if !faint(voices[from]) {
            from += 1;
            continue;
        }
        let to = (from..voices.len())
            .find(|&i| !faint(voices[i]))
            .unwrap_or(voices.len());
        let stretch = (cues[from].start_ms, cues[to - 1].end_ms);
        let Some(nearest) = [from.checked_sub(1), (to < voices.len()).then_some(to)]
            .into_iter()
            .flatten()
            .min_by_key(|&i| gap(stretch, (cues[i].start_ms, cues[i].end_ms)))
        else {
            return false;
        };
        let voice = voices[nearest];
        voices[from..to].fill(voice);
        from = to;
    }
    true
}

/// `cues` with their speakers, and how many there are; `None` for fewer than
/// two.
pub fn assign(mut cues: Cues, turns: &[Turn]) -> Option<(Cues, usize)> {
    let mut voices = cues
        .items
        .iter()
        .map(|cue| voice_of(cue, turns))
        .collect::<Option<Vec<u8>>>()?;
    if cues.kind == CueKind::Word {
        snap_to_sentences(&cues.items, &mut voices);
        absorb_lone_words(&cues.items, &mut voices);
    }
    if !drop_faint_voices(&cues.items, &mut voices) {
        return None;
    }
    let mut order: Vec<u8> = Vec::new();
    for (cue, voice) in cues.items.iter_mut().zip(voices) {
        let number = order.iter().position(|&v| v == voice).unwrap_or_else(|| {
            order.push(voice);
            order.len() - 1
        });
        cue.speaker = u8::try_from(number).ok();
    }
    (order.len() >= 2).then_some((cues, order.len()))
}

/// A typed name as it is stored: one line, no control characters, at most
/// `NAME_CHARS` characters.
pub fn clean_name(name: &str) -> String {
    let flat: String = name
        .chars()
        // Line breaks are whitespace or control characters; U+2028 is the former.
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !c.is_control())
        .collect();
    let cut: String = flat.trim().chars().take(NAME_CHARS).collect();
    cut.trim_end().to_string()
}

/// `cues` with speakers, or unchanged if they cannot be told apart. A failure
/// costs a transcript its speakers, never the transcript.
pub fn with_speakers(model: &Path, samples: &[f32], cues: Cues, cancel: &CancelToken) -> Cues {
    match catch_unwind(AssertUnwindSafe(|| separate(model, samples, cancel))) {
        Ok(Ok(turns)) => assign(cues.clone(), &turns).map_or(cues, |(cues, _)| cues),
        Ok(Err(e)) => {
            warn!("Could not separate the speakers: {e:#}");
            cues
        }
        Err(_) => {
            warn!("Separating the speakers crashed");
            cues
        }
    }
}

/// Marks an entry as being separated until dropped.
struct Separating(i64);

static SEPARATING: Mutex<Option<HashSet<i64>>> = Mutex::new(None);

impl Separating {
    fn claim(id: i64) -> Option<Self> {
        let mut running = SEPARATING.lock().unwrap_or_else(|e| e.into_inner());
        // Not `then_some`: a dropped guard would release the other claim.
        running.get_or_insert_default().insert(id).then(|| Self(id))
    }
}

impl Drop for Separating {
    fn drop(&mut self) {
        let mut running = SEPARATING.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(running) = running.as_mut() {
            running.remove(&self.0);
        }
    }
}

/// Separates the voices of a History entry from its recording. Blocks. The
/// errors the frontend translates have fixed names.
pub fn separate_entry(
    history: &HistoryManager,
    models: &ModelManager,
    jobs: &TranscriptionJobManager,
    id: i64,
) -> Result<(), String> {
    let _claim = Separating::claim(id).ok_or("busy")?;
    if jobs.has_job(id) {
        return Err("busy".to_string());
    }
    let model = models.speaker_model_path().ok_or("speaker-model-missing")?;
    let cues = history
        .get_cues(id)
        .map_err(|e| e.to_string())?
        .filter(|cues| !cues.items.is_empty())
        .ok_or("no-timestamps")?;
    let entry = tauri::async_runtime::block_on(history.get_entry_by_id(id))
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("History entry {id} not found"))?;
    let samples = read_wav_samples(history.get_audio_file_path(&entry.file_name))
        .map_err(|e| format!("Failed to load audio: {e}"))?;
    let turns = separate(&model, &samples, &CancelToken::new()).map_err(|e| e.to_string())?;
    let (separated, _) = assign(cues.clone(), &turns).ok_or("one-speaker")?;
    // A job queued meanwhile replaces the text these cues belong to.
    if jobs.has_job(id)
        || !history
            .save_speakers(id, &cues, &separated)
            .map_err(|e| e.to_string())?
    {
        return Err("busy".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// SPEAKER_MODEL=x.gguf SPEAKER_WAV=x.wav cargo test real_talk -- --ignored --nocapture
    #[test]
    #[ignore = "needs a model and a recording"]
    fn real_talk() {
        let model = std::env::var("SPEAKER_MODEL").unwrap();
        let wav = std::env::var("SPEAKER_WAV").unwrap();
        let samples = crate::audio_toolkit::read_wav_samples(&wav).unwrap();
        let started = std::time::Instant::now();
        let turns = separate(Path::new(&model), &samples, &CancelToken::new()).unwrap();
        println!("{} turns in {:?}", turns.len(), started.elapsed());
        for turn in turns {
            println!("{} {} {}", turn.speaker, turn.start_ms, turn.end_ms);
        }
    }

    fn turn(start_ms: u32, end_ms: u32, speaker: u8) -> Turn {
        Turn {
            start_ms,
            end_ms,
            speaker,
        }
    }

    fn cue(start_ms: u32, end_ms: u32, text: &str) -> Cue {
        Cue {
            start_ms,
            end_ms,
            text: text.to_string(),
            speaker: None,
            mark: None,
        }
    }

    /// One word every 400 ms.
    fn spoken(text: &str) -> Cues {
        Cues {
            kind: CueKind::Word,
            items: text
                .split_whitespace()
                .zip(0..)
                .map(|(word, n)| cue(n * 400, n * 400 + 400, word))
                .collect(),
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn voices(text: &str, turns: &[Turn]) -> Option<(Vec<u8>, usize)> {
        assign(spoken(text), turns).map(|(cues, count)| {
            let voices = cues.items.iter().map(|c| c.speaker.unwrap()).collect();
            (voices, count)
        })
    }

    const TEXT: &str = "aa bb cc dd ee ff gg hh";

    #[test]
    fn words_go_to_the_most_overlapping_or_nearest_turn() {
        // Voices 7 and 3 are numbered by first appearance; the gap word and
        // the words after the last turn go to the nearest one.
        let turns = [turn(0, 1300, 7), turn(1700, 2400, 3)];
        assert_eq!(
            voices(TEXT, &turns),
            Some((vec![0, 0, 0, 0, 1, 1, 1, 1], 2))
        );
    }

    #[test]
    fn a_change_moves_to_a_nearby_sentence_end() {
        let turns = [turn(0, 1600, 0), turn(1600, 3200, 1)];
        // One word early and one word late.
        assert_eq!(
            voices("aa bb cc. dd ee ff gg hh", &turns).unwrap().0,
            [0, 0, 0, 1, 1, 1, 1, 1]
        );
        assert_eq!(
            voices("aa bb cc dd ee. ff gg hh", &turns).unwrap().0,
            [0, 0, 0, 0, 0, 1, 1, 1]
        );
        // Two words are 800 ms, three are too many; a date is no sentence end.
        let later = [turn(0, 2400, 0), turn(2400, 4000, 1)];
        assert_eq!(
            voices("aa bb cc dd. ee ff gg hh ii jj", &later).unwrap().0,
            [0, 0, 0, 0, 1, 1, 1, 1, 1, 1]
        );
        for text in ["aa. bb cc dd ee ff gg hh", "aa bb am 3. ee ff gg hh"] {
            assert_eq!(voices(text, &turns).unwrap().0, [0, 0, 0, 0, 1, 1, 1, 1]);
        }
    }

    #[test]
    fn a_lone_word_stays_only_as_a_sentence_of_its_own() {
        // Voice 1 also speaks at the end, long enough to count.
        let turns = [
            turn(0, 800, 0),
            turn(800, 1200, 1),
            turn(1200, 2400, 0),
            turn(2400, 4000, 1),
        ];
        assert_eq!(
            voices("aa bb cc dd ee ff. gg hh ii jj", &turns).unwrap().0,
            [0, 0, 0, 0, 0, 0, 1, 1, 1, 1]
        );
        assert_eq!(
            voices("aa bb. Ja. dd ee ff. gg hh ii jj", &turns)
                .unwrap()
                .0,
            [0, 0, 1, 0, 0, 0, 1, 1, 1, 1]
        );
    }

    #[test]
    fn faint_voices_go_and_one_voice_is_none() {
        let turns = [turn(0, 1600, 0), turn(1600, 2400, 2), turn(2400, 4000, 1)];
        // The dropped voice's sentence stays whole.
        assert_eq!(
            voices("aa bb cc dd. ee ff. gg hh ii jj", &turns),
            Some((vec![0, 0, 0, 0, 0, 0, 1, 1, 1, 1], 2))
        );
        assert_eq!(voices(TEXT, &[turn(0, 3200, 0)]), None);
        assert_eq!(voices(TEXT, &[turn(0, 2400, 0), turn(2400, 3200, 1)]), None);
        assert_eq!(voices(TEXT, &[]), None);
        assert_eq!(voices("aa", &[turn(0, 400, 0)]), None);
    }

    #[test]
    fn segments_go_by_overlap_alone() {
        let cues = Cues {
            kind: CueKind::Segment,
            items: vec![
                cue(0, 3000, "one two"),
                cue(3000, 4200, "Ja"),
                cue(4200, 6000, "three"),
            ],
            pauses: None,
            notes: Vec::new(),
        };
        let turns = [turn(0, 2900, 0), turn(2900, 4300, 1), turn(4300, 6000, 0)];
        let (cues, count) = assign(cues, &turns).unwrap();
        let voices: Vec<_> = cues.items.iter().map(|c| c.speaker).collect();
        assert_eq!((voices, count), (vec![Some(0), Some(1), Some(0)], 2));
    }

    #[test]
    fn names_are_one_clean_line() {
        assert_eq!(clean_name("  Anna\r\nMaria\u{7}\u{2028} "), "Anna  Maria");
        assert_eq!(clean_name(&"ä".repeat(70)).chars().count(), 60);
        assert_eq!(clean_name(" \n "), "");
    }

    #[test]
    fn one_separation_per_entry() {
        let first = Separating::claim(-5).unwrap();
        assert!(Separating::claim(-5).is_none());
        assert!(Separating::claim(-5).is_none());
        drop(first);
        assert!(Separating::claim(-5).is_some());
    }
}
