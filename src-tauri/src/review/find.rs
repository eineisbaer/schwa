//! One pure function per kind of suggestion, over the cues, the sounds heard
//! and the voice activity. No model is needed to test them.

use super::{Suggestion, SuggestionKind};
use crate::transcript_cues::{Cue, CueKind, CueMark, Cues};
use serde::Deserialize;
use std::collections::HashMap;
use std::ops::Range;

/// What the sound classifier heard in one window.
#[derive(Clone, Debug, Deserialize)]
pub struct Heard {
    pub start_ms: u32,
    pub end_ms: u32,
    pub label: String,
    pub confidence: f32,
}

/// A word of the text as the tagger reads it.
struct Word {
    /// Without punctuation and the marks of stress.
    bare: String,
    /// Where it stands in the text, in bytes.
    from: usize,
    to: usize,
    start_ms: u32,
    end_ms: u32,
    /// Already marked as a name.
    marked: bool,
    /// A hesitation or a broken off word.
    soft: bool,
}

/// The text without its marks, and its words. Words that share a cue share
/// its time by their length.
fn words_of(cues: &Cues) -> (String, Vec<Word>) {
    let mut text = String::new();
    let mut words = Vec::new();
    let mut marked = false;
    for cue in &cues.items {
        let tokens: Vec<&str> = cue.text.split_whitespace().collect();
        let total: usize = tokens.iter().map(|t| t.chars().count()).sum();
        let span = u64::from(cue.end_ms - cue.start_ms.min(cue.end_ms));
        let at = |chars: usize| cue.start_ms + (span * chars as u64 / total.max(1) as u64) as u32;
        let mut before = 0;
        for token in tokens {
            let from_ms = at(before);
            before += token.chars().count();
            // Punctuation may stand beside a mark: "##,".
            marked |= token.contains("@@");
            let closes = token.contains("##");
            let shown = token.replace("@@", "").replace("##", "").replace('_', "");
            if !shown.is_empty() {
                if !text.is_empty() {
                    text.push(' ');
                }
                let from = text.len();
                text.push_str(&shown);
                words.push(Word {
                    bare: shown
                        .trim_matches(|c: char| !c.is_alphanumeric())
                        .to_string(),
                    from,
                    to: text.len(),
                    start_ms: from_ms,
                    end_ms: at(before),
                    marked,
                    soft: matches!(cue.mark, Some(CueMark::Filler | CueMark::Broken)),
                });
            }
            if closes {
                marked = false;
            }
        }
    }
    (text, words)
}

/// A word without its possessive: "Keiditz's" is "Keiditz".
fn stem(word: &str) -> &str {
    word.strip_suffix("'s")
        .or_else(|| word.strip_suffix("’s"))
        .unwrap_or(word)
}

/// Not part of the name itself.
const TITLES: [&str; 6] = ["Herr", "Herrn", "Frau", "Familie", "Dr", "Prof"];

/// Sounds of listening, which no dictionary and no pace knows.
fn listening(word: &str) -> bool {
    let lower = word.to_lowercase();
    matches!(lower.as_str(), "aha" | "ähm" | "äh" | "öh" | "öhm")
        || (lower.contains('m') && lower.chars().all(|c| c == 'm' || c == 'h'))
        || lower == "hm"
}

fn could_be_name(name: &[&str]) -> bool {
    let joined = name.join(" ");
    joined.chars().count() > 1
        && !joined.chars().any(|c| c.is_numeric())
        && !joined.starts_with(char::is_lowercase)
        && !listening(&joined)
}

/// Every place of every name `tag` finds in the text, also the places where it
/// did not notice it. `tag` answers with byte ranges.
pub fn names(cues: &Cues, tag: impl FnOnce(&str) -> Vec<Range<usize>>) -> Vec<Suggestion> {
    let (text, words) = words_of(cues);
    let mut known: Vec<Vec<&str>> = Vec::new();
    for range in tag(&text) {
        let name: Vec<&str> = words
            .iter()
            .filter(|w| w.from < range.end && w.to > range.start && !w.bare.is_empty())
            .map(|w| stem(&w.bare))
            .skip_while(|word| TITLES.contains(word))
            .collect();
        if could_be_name(&name) && !known.contains(&name) {
            known.push(name);
        }
    }
    // The longest first, so that "Lehmann" does not split "Karl Lehmann".
    known.sort_by_key(|name| std::cmp::Reverse(name.len()));

    let mut taken = vec![false; words.len()];
    let mut found = Vec::new();
    for name in known {
        for (at, run) in words.windows(name.len()).enumerate() {
            let last = name.len() - 1;
            let same = run.iter().zip(&name).enumerate().all(|(i, (word, part))| {
                let own = stem(&word.bare);
                // A genitive is the same name.
                own == *part || (i == last && own.strip_suffix('s') == Some(part))
            });
            let free = run
                .iter()
                .zip(&taken[at..])
                .all(|(word, taken)| !word.marked && !word.soft && !taken);
            if same && free {
                taken[at..at + name.len()].fill(true);
                let written: Vec<&str> = run.iter().map(|w| stem(&w.bare)).collect();
                found.push(Suggestion {
                    kind: SuggestionKind::Name,
                    start_ms: run[0].start_ms,
                    end_ms: run[last].end_ms,
                    text: written.join(" "),
                });
            }
        }
    }
    found.sort_by_key(|s| s.start_ms);
    found
}

/// A kind of sound: what it is called, the classifier's labels for it, and how
/// sure the classifier has to be.
const SOUNDS: [(&str, &[&str], f32); 9] = [
    (
        "laughter",
        &[
            "laughter",
            "baby_laughter",
            "giggling",
            "belly_laugh",
            "chuckle_chortle",
        ],
        0.6,
    ),
    ("sigh", &["sigh"], 0.75),
    ("cough", &["cough"], 0.7),
    ("sneeze", &["sneeze"], 0.75),
    ("crying", &["crying_sobbing", "baby_crying"], 0.8),
    ("door_bell", &["door_bell"], 0.7),
    ("knock", &["knock"], 0.75),
    (
        "telephone",
        &["telephone", "telephone_bell_ringing", "ringtone"],
        0.7,
    ),
    ("applause", &["applause", "clapping"], 0.7),
];
/// How much surer it has to be of a sound that lies under running speech.
const UNDER_SPEECH: f32 = 0.15;
/// Windows of one sound this close together are one.
const SAME_SOUND_MS: u32 = 1000;
/// A note this close to a place is taken to be about it.
const NOTE_NEAR_MS: u32 = 500;

/// Every label [`sounds`] looks at.
pub fn sound_labels() -> Vec<&'static str> {
    SOUNDS
        .iter()
        .flat_map(|(_, labels, _)| *labels)
        .copied()
        .collect()
}

fn noted(cues: &Cues, start_ms: u32, end_ms: u32) -> bool {
    let near = start_ms.saturating_sub(NOTE_NEAR_MS)..=end_ms.saturating_add(NOTE_NEAR_MS);
    cues.notes.iter().any(|note| near.contains(&note.at_ms))
}

fn overlap(a: (u32, u32), b: (u32, u32)) -> u32 {
    a.1.min(b.1).saturating_sub(a.0.max(b.0))
}

pub fn sounds(cues: &Cues, heard: &[Heard]) -> Vec<Suggestion> {
    // (confidence, place)
    let mut found: Vec<(f32, Suggestion)> = Vec::new();
    for (code, labels, threshold) in SOUNDS {
        let mut windows: Vec<&Heard> = heard
            .iter()
            .filter(|h| labels.contains(&h.label.as_str()))
            .collect();
        windows.sort_by_key(|h| h.start_ms);
        let mut merged: Vec<(u32, u32, f32)> = Vec::new();
        for window in windows {
            match merged.last_mut() {
                Some((_, end, sure)) if window.start_ms <= *end + SAME_SOUND_MS => {
                    *end = window.end_ms.max(*end);
                    *sure = window.confidence.max(*sure);
                }
                _ => merged.push((window.start_ms, window.end_ms, window.confidence)),
            }
        }
        for (start_ms, end_ms, sure) in merged {
            let spoken: u32 = cues
                .items
                .iter()
                .map(|cue| overlap((start_ms, end_ms), (cue.start_ms, cue.end_ms)))
                .sum();
            let under = spoken * 2 > end_ms - start_ms;
            let needed = threshold + if under { UNDER_SPEECH } else { 0.0 };
            if sure >= needed && !noted(cues, start_ms, end_ms) {
                let suggestion = Suggestion {
                    kind: SuggestionKind::Sound,
                    start_ms,
                    end_ms,
                    text: code.to_string(),
                };
                found.push((sure, suggestion));
            }
        }
    }
    // Of two kinds heard at once, the surer one.
    found.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut kept: Vec<Suggestion> = Vec::new();
    for (_, next) in found {
        let span = (next.start_ms, next.end_ms);
        if kept
            .iter()
            .all(|s| overlap(span, (s.start_ms, s.end_ms)) == 0)
        {
            kept.push(next);
        }
    }
    kept.sort_by_key(|s| s.start_ms);
    kept
}

/// The shortest stretch of speech without words worth asking about.
const UNCLEAR_MS: u32 = 700;
/// Word times are rough, so this much around each word is still the word.
const WORD_MARGIN_MS: u32 = 100;
/// A noise the classifier is this sure of is no speech.
const NOISE: f32 = 0.5;

/// Where somebody speaks and no word is written.
pub fn unclear(cues: &Cues, speech: &[(u32, u32)], heard: &[Heard]) -> Vec<Suggestion> {
    let mut found = Vec::new();
    let mut next = 0;
    for &(start, end) in speech {
        while cues
            .items
            .get(next)
            .is_some_and(|cue| cue.end_ms + WORD_MARGIN_MS <= start)
        {
            next += 1;
        }
        let mut from = start;
        let words = cues.items[next..].iter().map(|cue| {
            let begins = cue.start_ms.saturating_sub(WORD_MARGIN_MS);
            (begins, cue.end_ms + WORD_MARGIN_MS)
        });
        // The end of the speech closes the last gap.
        for (begins, ends) in words.chain([(end, end)]) {
            let until = begins.min(end);
            if until >= from + UNCLEAR_MS {
                let noise = heard.iter().any(|h| {
                    h.confidence >= NOISE
                        && overlap((from, until), (h.start_ms, h.end_ms)) * 2 >= until - from
                });
                if !noise && !noted(cues, from, until) {
                    found.push(Suggestion {
                        kind: SuggestionKind::Unclear,
                        start_ms: from,
                        end_ms: until,
                        text: String::new(),
                    });
                }
            }
            from = from.max(ends);
            if from >= end {
                break;
            }
        }
    }
    found
}

/// The shortest word that can be drawn out, and how far beyond what its
/// syllables take at the speaker's pace.
const DRAWN_MS: u32 = 700;
const DRAWN_TIMES: u32 = 3;
const DRAWN_MORE_MS: u32 = 500;
/// Fewer words tell nothing about a pace.
const PACE_WORDS: usize = 20;

fn syllables(word: &str) -> u32 {
    let mut before = false;
    let mut count = 0;
    for c in word.to_lowercase().chars() {
        let vowel = "aeiouyäöüáàâéèêíìîóòôúùû".contains(c);
        count += u32::from(vowel && !before);
        before = vowel;
    }
    count.max(1)
}

/// The word of a cue, if its length tells how it was spoken.
fn paced(cue: &Cue) -> Option<&str> {
    let bare = cue.text.trim_matches(|c: char| !c.is_alphanumeric());
    let abbreviation = bare.chars().count() > 1 && bare.chars().all(char::is_uppercase);
    let plain = cue.mark.is_none()
        && !bare.is_empty()
        && !bare.contains(char::is_whitespace)
        && !bare.chars().any(char::is_numeric)
        && !abbreviation
        && !listening(bare);
    plain.then_some(bare)
}

pub fn drawn_out(cues: &Cues, speech: &[(u32, u32)]) -> Vec<Suggestion> {
    if cues.kind != CueKind::Word {
        return Vec::new();
    }
    let pauses = cues.pauses.as_deref().unwrap_or_default();
    // Each word with the time it was really voiced.
    let voiced: Vec<(usize, &str, u32)> = cues
        .items
        .iter()
        .enumerate()
        .filter_map(|(i, cue)| {
            let word = paced(cue)?;
            let at = speech.partition_point(|&(_, end)| end <= cue.start_ms);
            let &(begins, ends) = speech.get(at)?;
            if begins >= cue.end_ms {
                return None;
            }
            // Silence behind a word often counts to its time.
            let end = pauses
                .iter()
                .map(|p| p.start_ms)
                .filter(|&start| start > cue.start_ms)
                .fold(cue.end_ms.min(ends), u32::min);
            Some((i, word, end.saturating_sub(cue.start_ms)))
        })
        .collect();

    let pace = |speaker: Option<Option<u8>>| {
        let mut rates: Vec<u32> = voiced
            .iter()
            .filter(|(i, ..)| speaker.is_none_or(|s| cues.items[*i].speaker == s))
            .map(|(_, word, ms)| ms / syllables(word))
            .collect();
        rates.sort_unstable();
        (rates.len() >= PACE_WORDS).then(|| rates[rates.len() / 2])
    };
    let everyone = pace(None);
    let mut voices: HashMap<Option<u8>, Option<u32>> = HashMap::new();

    voiced
        .iter()
        .filter_map(|&(i, word, ms)| {
            let cue = &cues.items[i];
            let speaker = cue.speaker;
            let pace = voices
                .entry(speaker)
                .or_insert_with(|| pace(Some(speaker)))
                .or(everyone)?;
            let usual = syllables(word) * pace;
            let drawn = ms >= DRAWN_MS && ms >= DRAWN_TIMES * usual && ms >= usual + DRAWN_MORE_MS;
            // A note behind it says something about it already.
            let next = cues.items.get(i + 1).map_or(u32::MAX, |c| c.start_ms);
            let noted = cues
                .notes
                .iter()
                .any(|n| n.at_ms > cue.start_ms && n.at_ms <= next);
            (drawn && !noted).then(|| Suggestion {
                kind: SuggestionKind::Drawn,
                start_ms: cue.start_ms,
                end_ms: cue.end_ms,
                text: word.to_string(),
            })
        })
        .collect()
}

/// Gaps in speech up to this long belong to it; sounds shorter than
/// [`SHORTEST_SPEECH_MS`] are none.
const SPEECH_GAP_MS: u32 = 200;
const SHORTEST_SPEECH_MS: u32 = 100;

/// Where somebody speaks, from the voice detector's score for every frame.
pub fn speech_spans(scores: &[f32], frame_ms: u32) -> Vec<(u32, u32)> {
    let mut spans: Vec<(u32, u32)> = Vec::new();
    for (score, frame) in scores.iter().zip(0..) {
        if *score <= 0.5 {
            continue;
        }
        let start = frame * frame_ms;
        match spans.last_mut() {
            Some(last) if start <= last.1 + SPEECH_GAP_MS => last.1 = start + frame_ms,
            _ => spans.push((start, start + frame_ms)),
        }
    }
    spans.retain(|&(start, end)| end - start >= SHORTEST_SPEECH_MS);
    spans
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript_cues::Note;

    fn cue(start_ms: u32, end_ms: u32, text: &str) -> Cue {
        Cue {
            start_ms,
            end_ms,
            text: text.to_string(),
            speaker: None,
            mark: None,
        }
    }

    /// Words of 400 ms, 100 ms apart.
    fn words(text: &str) -> Cues {
        cues(
            text.split_whitespace()
                .zip(0..)
                .map(|(word, n)| cue(n * 500, n * 500 + 400, word))
                .collect(),
        )
    }

    fn cues(items: Vec<Cue>) -> Cues {
        Cues {
            kind: CueKind::Word,
            items,
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn note(cues: &mut Cues, at_ms: u32, text: &str) {
        cues.notes.push(Note {
            at_ms,
            text: text.to_string(),
        });
    }

    /// A tagger that knows these words.
    fn tags(known: &'static [&'static str]) -> impl FnOnce(&str) -> Vec<Range<usize>> {
        move |text| {
            known
                .iter()
                .filter_map(|name| text.find(name).map(|at| at..at + name.len()))
                .collect()
        }
    }

    fn brief(found: &[Suggestion]) -> Vec<(&str, u32, u32)> {
        found
            .iter()
            .map(|s| (s.text.as_str(), s.start_ms, s.end_ms))
            .collect()
    }

    #[test]
    fn a_name_is_suggested_at_every_place_it_stands() {
        let cues = words("Wir zogen nach Keiditz. In Keiditz' Haus, bei Keiditz's Frau.");
        let found = names(&cues, tags(&["Keiditz."]));
        assert_eq!(
            brief(&found),
            [
                ("Keiditz", 1500, 1900),
                ("Keiditz", 2500, 2900),
                ("Keiditz", 4000, 4400),
            ]
        );
        assert!(found.iter().all(|s| s.kind == SuggestionKind::Name));
    }

    #[test]
    fn a_genitive_belongs_to_its_name_but_another_spelling_does_not() {
        let cues = words("Maria kam. Marias Hut. Marja ging.");
        let found = names(&cues, tags(&["Maria"]));
        assert_eq!(brief(&found), [("Maria", 0, 400), ("Marias", 1000, 1400)]);
    }

    #[test]
    fn a_name_of_several_words_is_one_without_its_title() {
        let cues = words("Und Herr Karl Lehmann sagte das.");
        let found = names(&cues, tags(&["Herr Karl Lehmann"]));
        assert_eq!(brief(&found), [("Karl Lehmann", 1000, 1900)]);
    }

    #[test]
    fn marked_names_fillers_numbers_and_initials_are_no_suggestions() {
        let mut cues = words("@@ Maria ## sagte Ähm A 1945 und @@ Bad Elster ##.");
        cues.items[2].mark = Some(CueMark::Filler);
        let found = names(&cues, tags(&["Maria", "Ähm", "A", "1945", "Elster"]));
        assert_eq!(brief(&found), []);
    }

    #[test]
    fn punctuation_behind_a_mark_ends_it_all_the_same() {
        let cues = words("@@ Maria ##, und Keiditz.");
        let found = names(&cues, tags(&["Maria", "Keiditz"]));
        assert_eq!(brief(&found), [("Keiditz", 2000, 2400)]);
    }

    #[test]
    fn a_name_inside_a_segment_gets_its_share_of_the_time() {
        let mut cues = cues(vec![cue(1000, 3000, "Das war in Leipzig.")]);
        cues.kind = CueKind::Segment;
        let found = names(&cues, tags(&["Leipzig"]));
        assert_eq!(found.len(), 1);
        // Half of the characters stand before it.
        assert_eq!((found[0].start_ms, found[0].end_ms), (2000, 3000));
    }

    fn heard(label: &str, start_ms: u32, confidence: f32) -> Heard {
        Heard {
            start_ms,
            end_ms: start_ms + 1500,
            label: label.to_string(),
            confidence,
        }
    }

    #[test]
    fn neighbouring_windows_of_a_sound_are_one_suggestion() {
        let cues = words("Ja.");
        let found = sounds(
            &cues,
            &[
                heard("laughter", 5000, 0.7),
                heard("giggling", 5750, 0.9),
                heard("laughter", 6500, 0.4),
                heard("laughter", 20_000, 0.8),
            ],
        );
        assert_eq!(
            brief(&found),
            [("laughter", 5000, 8000), ("laughter", 20_000, 21_500)]
        );
    }

    #[test]
    fn a_sound_needs_to_be_sure_and_more_so_under_speech() {
        let cues = words("eins zwei drei vier fünf sechs sieben acht");
        assert_eq!(sounds(&cues, &[heard("cough", 10_000, 0.5)]), []);
        assert_eq!(sounds(&cues, &[heard("cough", 500, 0.75)]), []);
        assert_eq!(sounds(&cues, &[heard("cough", 10_000, 0.75)]).len(), 1);
        assert_eq!(sounds(&cues, &[heard("cough", 500, 0.92)]).len(), 1);
        assert_eq!(sounds(&cues, &[heard("mosquito", 10_000, 0.99)]), []);
    }

    #[test]
    fn a_noted_sound_is_not_suggested() {
        let mut cues = words("Ja.");
        note(&mut cues, 5200, "lacht");
        assert_eq!(sounds(&cues, &[heard("laughter", 5000, 0.9)]), []);
    }

    #[test]
    fn speech_without_words_is_unintelligible() {
        let cues = cues(vec![cue(0, 1000, "Und"), cue(3000, 3500, "dann.")]);
        let found = unclear(&cues, &[(0, 2400), (2900, 3500)], &[]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].kind, SuggestionKind::Unclear);
        assert_eq!((found[0].start_ms, found[0].end_ms), (1100, 2400));
    }

    #[test]
    fn a_short_gap_a_noise_or_a_note_is_not_unintelligible() {
        let mut cues = cues(vec![cue(0, 1000, "Und"), cue(3000, 3500, "dann.")]);
        assert_eq!(unclear(&cues, &[(0, 1700)], &[]), []);
        assert_eq!(unclear(&cues, &[(0, 1000), (3000, 3500)], &[]), []);
        let laugh = [heard("laughter", 1100, 0.7)];
        assert_eq!(unclear(&cues, &[(0, 2400)], &laugh), []);
        note(&mut cues, 1100, "unverständlich");
        assert_eq!(unclear(&cues, &[(0, 2400)], &[]), []);
    }

    /// Thirty words of one syllable and 200 ms, then `last`.
    fn after_thirty(last: Cue) -> Cues {
        let mut items: Vec<Cue> = (0..30).map(|n| cue(n * 250, n * 250 + 200, "so")).collect();
        items.push(last);
        cues(items)
    }

    #[test]
    fn a_word_far_longer_than_the_pace_explains_is_drawn_out() {
        let cues = after_thirty(cue(8000, 9400, "schön."));
        let found = drawn_out(&cues, &[(0, 9400)]);
        assert_eq!(brief(&found), [("schön", 8000, 9400)]);
        assert_eq!(found[0].kind, SuggestionKind::Drawn);
    }

    #[test]
    fn silence_behind_a_word_does_not_draw_it_out() {
        let cues = after_thirty(cue(8000, 9400, "schön."));
        assert_eq!(drawn_out(&cues, &[(0, 8300)]), []);
        let mut paused = after_thirty(cue(8000, 9400, "schön."));
        paused.pauses = Some(vec![crate::transcript_cues::Pause {
            start_ms: 8300,
            end_ms: 9400,
        }]);
        assert_eq!(drawn_out(&paused, &[(0, 9400)]), []);
    }

    #[test]
    fn long_words_numbers_hesitations_and_noted_words_are_not_drawn_out() {
        let speech = [(0, 20_000)];
        for word in ["Gesellenprüfung", "1945", "LPG", "mhm"] {
            let cues = after_thirty(cue(8000, 9100, word));
            assert_eq!(drawn_out(&cues, &speech), [], "{word}");
        }
        let mut filler = after_thirty(cue(8000, 9400, "äh"));
        filler.items[30].mark = Some(CueMark::Filler);
        assert_eq!(drawn_out(&filler, &speech), []);
        let mut noted = after_thirty(cue(8000, 9400, "schön"));
        note(&mut noted, 9400, "gedehnt");
        assert_eq!(drawn_out(&noted, &speech), []);
        let mut segments = after_thirty(cue(8000, 9400, "schön"));
        segments.kind = CueKind::Segment;
        assert_eq!(drawn_out(&segments, &speech), []);
    }

    #[test]
    fn scores_become_spans_of_speech() {
        let mut scores = vec![0.0; 40];
        scores[5..15].fill(0.9);
        scores[17..20].fill(0.8);
        scores[30] = 0.9;
        // A gap of two frames is bridged, a lone frame dropped.
        assert_eq!(speech_spans(&scores, 32), [(160, 640)]);
    }
}
