//! The timings of a transcript: which text was spoken when. Stored as JSON
//! with a history entry, read by the exporters and the reading view.

use serde::{Deserialize, Serialize};
use specta::Type;

/// How fine a model's timings are.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum CueKind {
    /// One cue per word.
    Word,
    /// One cue per segment, usually a sentence.
    Segment,
}

/// Why the smoothed text leaves a word out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum CueMark {
    /// A hesitation: "äh", "ähm".
    Filler,
    /// Said again right after: the first "wo du" in "wo du wo du".
    Repeat,
    /// Broken off: "Sor-".
    Broken,
}

/// A piece of text and when it was spoken, in milliseconds from the start of
/// the recording.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Cue {
    pub start_ms: u32,
    pub end_ms: u32,
    /// Trimmed. The model's words, or the transcript's after [`align_to_text`].
    pub text: String,
    /// Who said it, counted from 0 by first appearance; `None` if the voices
    /// were not separated.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker: Option<u8>,
    /// Set if only the verbatim text keeps it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<CueMark>,
}

/// A silence, in milliseconds from the start of the recording.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Pause {
    pub start_ms: u32,
    pub end_ms: u32,
}

/// Something heard that is no word, written in by hand: "lacht".
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Note {
    pub at_ms: u32,
    /// Without its brackets.
    pub text: String,
}

/// Every cue of a transcript, in order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Cues {
    pub kind: CueKind,
    pub items: Vec<Cue>,
    /// Measured in the sound; `None` if that was never done.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pauses: Option<Vec<Pause>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<Note>,
}

/// A timed piece of one chunk, in milliseconds from the chunk's start.
pub struct Span {
    pub t0_ms: i64,
    pub t1_ms: i64,
    pub text: String,
}

/// What the model returned for one chunk of a recording.
pub struct ChunkTimings {
    /// The chunk's length in samples at 16 kHz.
    pub samples: usize,
    /// Whether the chunk was transcribed to any text.
    pub has_text: bool,
    pub words: Vec<Span>,
    pub segments: Vec<Span>,
}

const SAMPLES_PER_MS: usize = 16;

/// The cues of a whole recording from its gapless chunks, in order. Words if
/// every chunk with text has them, else segments, else `None`: never cues for
/// only part of the text.
pub fn collect_cues(chunks: &[ChunkTimings]) -> Option<Cues> {
    let covered = |pick: fn(&ChunkTimings) -> &[Span]| {
        chunks
            .iter()
            .all(|chunk| !chunk.has_text || pick(chunk).iter().any(|s| !s.text.trim().is_empty()))
    };
    let (kind, pick): (CueKind, fn(&ChunkTimings) -> &[Span]) = if covered(|c| &c.words) {
        (CueKind::Word, |c| &c.words)
    } else if covered(|c| &c.segments) {
        (CueKind::Segment, |c| &c.segments)
    } else {
        return None;
    };

    let to_ms = |samples: usize| u32::try_from(samples / SAMPLES_PER_MS).unwrap_or(u32::MAX);
    let mut items: Vec<Cue> = Vec::new();
    let mut before = 0;
    for chunk in chunks {
        // From the running sample total, so rounding errors do not add up.
        let offset = to_ms(before);
        before += chunk.samples;
        let end = to_ms(before);
        let at = |ms: i64| offset + ms.clamp(0, i64::from(end - offset)) as u32;
        for span in pick(chunk) {
            let text = span.text.trim();
            if text.is_empty() {
                continue;
            }
            let start_ms = at(span.t0_ms).max(items.last().map_or(0, |cue| cue.start_ms));
            items.push(Cue {
                start_ms,
                end_ms: at(span.t1_ms).max(start_ms),
                text: text.to_string(),
                speaker: None,
                mark: None,
            });
        }
    }
    (!items.is_empty()).then_some(Cues {
        kind,
        items,
        pauses: None,
        notes: Vec::new(),
    })
}

/// How far ahead, in words of either side, the two texts are searched for the
/// next place where they agree again.
const RESYNC_REACH: usize = 60;
/// Up to this distance a single agreeing word is enough.
const NEAR: usize = 4;

/// A word of the cues: its time, and which cue it came from.
struct Timed {
    start_ms: u32,
    end_ms: u32,
    cue: usize,
    key: String,
    chars: u64,
}

/// A word of the final text on its way into a cue.
struct Placed {
    start_ms: u32,
    end_ms: u32,
    cue: usize,
    text: String,
}

/// What two words are compared by: no case, no surrounding punctuation.
fn word_key(word: &str) -> String {
    let bare = word.trim_matches(|c: char| !c.is_alphanumeric());
    if bare.is_empty() { word } else { bare }.to_lowercase()
}

fn timed_words(cues: &[Cue]) -> Vec<Timed> {
    let mut words = Vec::new();
    for (index, cue) in cues.iter().enumerate() {
        for word in cue.text.split_whitespace() {
            words.push(Timed {
                start_ms: cue.start_ms,
                end_ms: cue.end_ms,
                cue: index,
                key: word_key(word),
                chars: word.chars().count() as u64,
            });
        }
    }
    words
}

/// How many words to skip on each side to where both agree again.
fn resync(raw: &[Timed], keys: &[String]) -> Option<(usize, usize)> {
    // `length` words in a row, or fewer (but one) if both sides end there.
    let agrees = |i: usize, j: usize, length: usize| {
        (0..length).all(|k| match (raw.get(i + k), keys.get(j + k)) {
            (Some(word), Some(key)) => word.key == *key,
            (None, None) => k > 0,
            _ => false,
        })
    };
    let search = |from: usize, to: usize, length: usize| {
        (from..=to).find_map(|distance| {
            // Balanced first: a replaced word is likelier than a moved one.
            (0..=distance)
                .filter(|&i| {
                    i <= raw.len().min(RESYNC_REACH) && distance - i <= keys.len().min(RESYNC_REACH)
                })
                .filter(|&i| agrees(i, distance - i, length))
                .min_by_key(|&i| i.abs_diff(distance - i))
                .map(|i| (i, distance - i))
        })
    };
    search(1, NEAR, 2)
        .or_else(|| search(1, NEAR, 1))
        .or_else(|| search(NEAR + 1, 2 * RESYNC_REACH, 2))
        // Both texts end within reach: the rest is one replaced run.
        .or_else(|| {
            let ends = raw.len() <= RESYNC_REACH && keys.len() <= RESYNC_REACH;
            ends.then_some((raw.len(), keys.len()))
        })
}

/// Puts the final words `words` in the place of the cue words `run`.
fn place_run(run: &[Timed], words: &[&str], out: &mut Vec<Placed>) {
    if run.len() == words.len() {
        out.extend(run.iter().zip(words).map(|(old, word)| Placed {
            start_ms: old.start_ms,
            end_ms: old.end_ms,
            cue: old.cue,
            text: word.to_string(),
        }));
        return;
    }
    let (Some(first), false) = (run.first(), words.is_empty()) else {
        return;
    };
    let start = u64::from(first.start_ms);
    let span = run
        .iter()
        .map(|w| u64::from(w.end_ms))
        .fold(start, u64::max)
        - start;
    let total: u64 = words.iter().map(|w| w.chars().count() as u64).sum();
    let old_total: u64 = run.iter().map(|w| w.chars).sum();
    let at = |chars: u64| (start + span * chars / total) as u32;
    let mut before = 0;
    for word in words {
        let chars = word.chars().count() as u64;
        // The cue word at the same relative place as this word's start.
        let place = before * old_total / total;
        let mut seen = 0;
        let old = run.iter().find(|old| {
            seen += old.chars;
            seen > place
        });
        out.push(Placed {
            start_ms: at(before),
            end_ms: at(before + chars),
            cue: old.unwrap_or(first).cue,
            text: word.to_string(),
        });
        before += chars;
    }
}

/// Words the cues lack join the cue before them, or wait in `lead` for the
/// first one.
fn attach(words: &[&str], out: &mut [Placed], lead: &mut Vec<String>) {
    match out.last_mut() {
        Some(last) => {
            for word in words {
                last.text.push(' ');
                last.text.push_str(word);
            }
        }
        None => lead.extend(words.iter().map(|w| w.to_string())),
    }
}

/// Carries the words of the final `text` onto the times of the raw `cues`.
/// Returns the cues unchanged if the two cannot be matched, as with text that
/// puts no spaces between words, or has little in common with them.
pub fn align_to_text(cues: Cues, text: &str) -> Cues {
    let raw = timed_words(&cues.items);
    let words: Vec<&str> = text.split_whitespace().collect();
    let keys: Vec<String> = words.iter().map(|w| word_key(w)).collect();

    let mut out: Vec<Placed> = Vec::with_capacity(words.len());
    let mut lead: Vec<String> = Vec::new();
    let mut matched = 0;
    let (mut i, mut j) = (0, 0);
    while i < raw.len() || j < words.len() {
        if i < raw.len() && j < words.len() && raw[i].key == keys[j] {
            place_run(&raw[i..=i], &words[j..=j], &mut out);
            matched += 1;
            i += 1;
            j += 1;
            continue;
        }
        let Some((skip_raw, skip_words)) = resync(&raw[i..], &keys[j..]) else {
            return cues;
        };
        let new_words = &words[j..j + skip_words];
        if skip_raw == 0 {
            attach(new_words, &mut out, &mut lead);
        } else {
            place_run(&raw[i..i + skip_raw], new_words, &mut out);
        }
        i += skip_raw;
        j += skip_words;
    }
    if matched == 0 || matched * 2 < words.len() {
        return cues;
    }
    if let Some(first) = out.first_mut() {
        if !lead.is_empty() {
            lead.push(std::mem::take(&mut first.text));
            first.text = lead.join(" ");
        }
    }

    let items = match cues.kind {
        CueKind::Word => out
            .into_iter()
            .map(|word| Cue {
                start_ms: word.start_ms,
                end_ms: word.end_ms,
                text: word.text,
                speaker: None,
                mark: None,
            })
            .collect(),
        CueKind::Segment => out
            .chunk_by(|a, b| a.cue == b.cue)
            .map(|segment| Cue {
                start_ms: cues.items[segment[0].cue].start_ms,
                end_ms: cues.items[segment[0].cue].end_ms,
                text: segment
                    .iter()
                    .map(|word| word.text.as_str())
                    .collect::<Vec<_>>()
                    .join(" "),
                speaker: None,
                mark: None,
            })
            .collect(),
    };
    Cues {
        kind: cues.kind,
        items,
        pauses: cues.pauses,
        notes: cues.notes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(t0_ms: i64, t1_ms: i64, text: &str) -> Span {
        Span {
            t0_ms,
            t1_ms,
            text: text.to_string(),
        }
    }

    fn chunk(samples: usize, words: Vec<Span>, segments: Vec<Span>) -> ChunkTimings {
        ChunkTimings {
            samples,
            has_text: !words.is_empty() || !segments.is_empty(),
            words,
            segments,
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

    #[test]
    fn offsets_come_from_the_running_sample_total() {
        // 1000.5 ms each: offsets 0, 1000, 2001.
        let chunks: Vec<_> = ["a", "b", "c"]
            .into_iter()
            .map(|text| chunk(16_008, vec![span(10, 20, text)], vec![]))
            .collect();
        let cues = collect_cues(&chunks).unwrap();
        assert_eq!(cues.kind, CueKind::Word);
        assert_eq!(
            cues.items,
            [cue(10, 20, "a"), cue(1010, 1020, "b"), cue(2011, 2021, "c")]
        );
    }

    #[test]
    fn mixed_granularity_falls_back_to_segments_or_nothing() {
        let both = chunk(16_000, vec![span(0, 10, "w")], vec![span(0, 20, "s one")]);
        let segments_only = chunk(16_000, vec![], vec![span(0, 30, "s two")]);
        let cues = collect_cues(&[both, segments_only]).unwrap();
        assert_eq!(cues.kind, CueKind::Segment);
        assert_eq!(cues.items, [cue(0, 20, "s one"), cue(1000, 1030, "s two")]);

        let words_only = chunk(16_000, vec![span(0, 10, "w")], vec![]);
        let segments_only = chunk(16_000, vec![], vec![span(0, 30, "s")]);
        assert_eq!(collect_cues(&[words_only, segments_only]), None);
    }

    #[test]
    fn cues_are_trimmed_clamped_and_ordered() {
        let cues = collect_cues(&[
            chunk(16_000, vec![span(0, 10, "a")], vec![]),
            chunk(
                16_000,
                vec![
                    span(-50, 100, " b "),
                    span(200, 150, "c"),
                    span(100, 300, "d"),
                    span(400, 500, "  "),
                    span(900, 4000, "e"),
                ],
                vec![],
            ),
        ])
        .unwrap();
        assert_eq!(
            cues.items,
            [
                cue(0, 10, "a"),
                cue(1000, 1100, "b"),
                cue(1200, 1200, "c"),
                cue(1200, 1300, "d"),
                cue(1900, 2000, "e"),
            ]
        );
    }

    #[test]
    fn an_empty_chunk_only_moves_the_offset() {
        let cues = collect_cues(&[
            chunk(16_000, vec![], vec![]),
            chunk(16_000, vec![span(0, 10, "a")], vec![]),
        ])
        .unwrap();
        assert_eq!(cues.kind, CueKind::Word);
        assert_eq!(cues.items, [cue(1000, 1010, "a")]);
        assert_eq!(collect_cues(&[chunk(16_000, vec![], vec![])]), None);
        assert_eq!(collect_cues(&[]), None);
    }

    /// One word cue per word of `text`, a second each.
    fn spoken(text: &str) -> Cues {
        Cues {
            kind: CueKind::Word,
            items: text
                .split_whitespace()
                .zip(0..)
                .map(|(word, n)| cue(n * 1000, n * 1000 + 900, word))
                .collect(),
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn aligned(raw: &str, text: &str) -> Vec<Cue> {
        align_to_text(spoken(raw), text).items
    }

    fn joined(cues: &[Cue]) -> String {
        let texts: Vec<_> = cues.iter().map(|c| c.text.as_str()).collect();
        texts.join(" ")
    }

    #[test]
    fn corrected_names_keep_their_times() {
        assert_eq!(
            aligned("hello jon smyth, welcome", "Hello John Smith, welcome."),
            [
                cue(0, 900, "Hello"),
                cue(1000, 1900, "John"),
                cue(2000, 2900, "Smith,"),
                cue(3000, 3900, "welcome."),
            ]
        );
    }

    #[test]
    fn removed_fillers_lose_their_cue() {
        let text = "I think this works";
        let cues = aligned("um I uh think um this uh works um", text);
        assert_eq!(joined(&cues), text);
        assert_eq!(cues[0], cue(1000, 1900, "I"));
        assert_eq!(cues[3], cue(7000, 7900, "works"));
    }

    #[test]
    fn a_word_split_in_two_and_two_joined_share_the_run() {
        assert_eq!(
            aligned("go to newyork now", "go to New York now")[2..4],
            [cue(2000, 2385, "New"), cue(2385, 2900, "York")]
        );
        assert_eq!(
            aligned("the data base is up", "the database is up")[1],
            cue(1000, 2900, "database")
        );
    }

    #[test]
    fn changed_and_added_words_at_the_ends() {
        assert_eq!(
            aligned("jon went home erly", "John went home early"),
            [
                cue(0, 900, "John"),
                cue(1000, 1900, "went"),
                cue(2000, 2900, "home"),
                cue(3000, 3900, "early"),
            ]
        );
        assert_eq!(
            aligned("he went home", "Then he went home today"),
            [
                cue(0, 900, "Then he"),
                cue(1000, 1900, "went"),
                cue(2000, 2900, "home today"),
            ]
        );
    }

    #[test]
    fn unrelated_or_unspaced_text_stays_raw() {
        for (raw, text) in [
            ("one two three four", "completely different words here"),
            (
                "\u{4f60} \u{597d} \u{4e16} \u{754c}",
                "\u{4f60}\u{597d}\u{4e16}\u{754c}",
            ),
            ("some words", ""),
        ] {
            assert_eq!(align_to_text(spoken(raw), text), spoken(raw));
        }
        let long: String = (0..200).map(|n| format!("w{n} ")).collect();
        let lost = format!("w0 w1 {}", "x ".repeat(100));
        assert_eq!(align_to_text(spoken(&long), &lost), spoken(&long));
    }

    #[test]
    fn twenty_thousand_words_take_under_a_second() {
        let raw: String = (0..20_000)
            .map(|n| {
                if n % 7 == 0 {
                    "um ".into()
                } else {
                    format!("w{n} ")
                }
            })
            .collect();
        let text: String = (0..20_000)
            .filter(|n| n % 7 != 0)
            .map(|n| {
                if n % 11 == 0 {
                    format!("name{n} ")
                } else {
                    format!("w{n} ")
                }
            })
            .collect();
        let cues = spoken(&raw);
        let started = std::time::Instant::now();
        let result = align_to_text(cues, &text);
        assert!(started.elapsed().as_secs_f64() < 1.0);
        assert_eq!(joined(&result.items), text.trim());
    }

    #[test]
    fn segments_are_rebuilt_and_empty_ones_dropped() {
        let segments = |items: Vec<Cue>| Cues {
            kind: CueKind::Segment,
            items,
            pauses: None,
            notes: Vec::new(),
        };
        let raw = segments(vec![
            cue(0, 1000, "hello jon"),
            cue(1000, 2000, "um uh"),
            cue(2000, 3000, "how are you"),
        ]);
        assert_eq!(
            align_to_text(raw, "Hello John\n\nhow are you?"),
            segments(vec![
                cue(0, 1000, "Hello John"),
                cue(2000, 3000, "how are you?"),
            ])
        );
    }
}
