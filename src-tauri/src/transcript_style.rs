//! Turns cues into the paragraphs someone reads: word for word, smoothed, or
//! as the university course wants it, "Uni". The first two follow Dresing and
//! Pehl, the third section 7a of the reading window spec. The reading window
//! applies the same rules (src/reader/transcript.ts), and both are tested
//! against one file.

use crate::settings::TranscriptStyle;
use crate::transcript_cues::{Cue, CueMark, Cues, Pause};
use crate::transcript_export::ends_sentence;
use crate::verbatim::{AFTER_DASH, DASHES};
use once_cell::sync::Lazy;
use regex::Regex;
use std::ops::Range;

/// A silence this long after a sentence starts a new paragraph.
const PARAGRAPH_PAUSE_MS: u32 = 2_000;
/// A silence this long does so even within a sentence.
const TORN_PAUSE_MS: u32 = 8_000;
const PARAGRAPH_CHARS: usize = 420;
/// Text without punctuation: a sentence this long ends at the next breath or
/// comma, at the latest after `LONGEST_SENTENCE`.
const LONG_SENTENCE: usize = 220;
const LONGEST_SENTENCE: usize = 320;
const BREATH_MS: u32 = 250;
/// The smoothed text only mentions silences from here on.
const LONG_PAUSE_MS: u32 = 2_500;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Paragraph {
    pub speaker: Option<u8>,
    pub start_ms: u32,
    pub end_ms: u32,
    pub text: String,
}

enum Heard<'a> {
    Pause(u32),
    Note(&'a str),
}

/// What is heard behind a cue and when, in order.
type After<'a> = Vec<(u32, Heard<'a>)>;

/// A stressed syllable. Only a pair of underscores around letters counts.
pub static STRESS: Lazy<Regex> = Lazy::new(|| Regex::new(r"_([\p{L}\p{M}]+)_").unwrap());
/// What surrounds a real name: "@@ Name ##".
static NAME_MARKS: Lazy<Regex> = Lazy::new(|| Regex::new(r"@@ ?| ?##").unwrap());

/// The text without the marks of stress and of names.
pub fn without_marks(text: &str) -> String {
    NAME_MARKS
        .replace_all(&STRESS.replace_all(text, "${1}"), "")
        .into_owned()
}

/// "mhm", "hm", "aha" and the like, but no "äh" or "ähm".
fn is_listening(word: &str) -> bool {
    static AHA: Lazy<Regex> = Lazy::new(|| Regex::new(r"^a+h+a+$").unwrap());
    let word = word.replace('-', "").to_lowercase();
    let humming = word.chars().all(|c| c == 'h' || c == 'm')
        && word.contains('m')
        && (word.contains('h') || word.len() >= 3);
    humming || AHA.is_match(&word)
}

/// Listening sounds as "Uni" writes them: "//mhm//", punctuation outside.
fn slashed(text: &str) -> String {
    let words: Vec<String> = text
        .split(' ')
        .map(|token| {
            let from = token.find(char::is_alphabetic).unwrap_or(token.len());
            let to = token
                .char_indices()
                .rfind(|(_, c)| c.is_alphabetic())
                .map_or(from, |(at, c)| at + c.len_utf8());
            let (lead, core, trail) = (&token[..from], &token[from..to], &token[to..]);
            if !lead.contains(['_', '/']) && is_listening(core) {
                format!("{lead}//{core}//{trail}")
            } else {
                token.to_string()
            }
        })
        .collect();
    words.join(" ")
}

/// A voice that already is called one of these keeps it.
static CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(I|B\d*)$").unwrap());

fn asks(word: &str) -> bool {
    word.trim_end_matches(|c| "\"'”“’»«)]}".contains(c))
        .ends_with('?')
}

/// "I" for who asks, "B" (or "B1", "B2") for who is asked, by voice as in
/// `names`; "" for a voice that says nothing, and nothing without names.
pub fn uni_codes(items: &[Cue], names: &[String]) -> Vec<String> {
    // Voices of one name are one.
    let voice = |speaker: usize| match names[speaker].as_str() {
        "" => speaker,
        name => names.iter().position(|n| n == name).unwrap_or(speaker),
    };
    // In the order they speak: each voice and how many questions it asks.
    let mut spoke: Vec<(usize, usize)> = Vec::new();
    for cue in items {
        let Some(speaker) = cue.speaker.map(usize::from).filter(|&s| s < names.len()) else {
            continue;
        };
        let speaker = voice(speaker);
        let asked = without_marks(&cue.text)
            .split_whitespace()
            .filter(|word| asks(word))
            .count();
        match spoke.iter_mut().find(|(other, _)| *other == speaker) {
            Some((_, questions)) => *questions += asked,
            None => spoke.push((speaker, asked)),
        }
    }
    let mut codes = vec![String::new(); names.len()];
    for &(speaker, _) in &spoke {
        let name = names[speaker].trim();
        if CODE.is_match(name) {
            codes[speaker] = name.to_string();
        }
    }
    if !codes.iter().any(|code| code == "I") {
        // `min_by_key` takes the first of equals: who spoke first.
        let most = spoke
            .iter()
            .filter(|(speaker, _)| codes[*speaker].is_empty())
            .min_by_key(|(_, questions)| std::cmp::Reverse(*questions));
        if let Some(&(speaker, _)) = most {
            codes[speaker] = "I".to_string();
        }
    }
    let several = spoke.iter().filter(|(s, _)| codes[*s] != "I").count() > 1;
    let mut number = 0;
    for &(speaker, _) in &spoke {
        if !codes[speaker].is_empty() {
            continue;
        }
        let mut code = "B".to_string();
        if several {
            loop {
                number += 1;
                code = format!("B{number}");
                if !codes.contains(&code) {
                    break;
                }
            }
        }
        codes[speaker] = code;
    }
    (0..names.len()).map(|s| codes[voice(s)].clone()).collect()
}

fn closes_sentence(text: &str) -> bool {
    without_marks(text)
        .split_whitespace()
        .last()
        .is_some_and(ends_sentence)
}

/// The measured silences, else the gaps between the cues.
fn silences(cues: &Cues) -> Vec<Pause> {
    cues.pauses.clone().unwrap_or_else(|| {
        cues.items
            .windows(2)
            .filter(|pair| pair[1].start_ms.saturating_sub(pair[0].end_ms) >= 300)
            .map(|pair| Pause {
                start_ms: pair[0].end_ms,
                end_ms: pair[1].start_ms,
            })
            .collect()
    })
}

fn heard_after(cues: &Cues) -> Vec<After<'_>> {
    let mut after: Vec<After> = cues.items.iter().map(|_| Vec::new()).collect();
    // How many cues start before `ms`.
    let started = |ms: u32| cues.items.partition_point(|cue| cue.start_ms < ms);
    for pause in silences(cues) {
        let length = pause.end_ms.saturating_sub(pause.start_ms);
        let before = started(pause.start_ms + length / 2);
        // Silence before the first word or after the last is no pause in the talk.
        if before > 0 && before < cues.items.len() {
            after[before - 1].push((pause.start_ms, Heard::Pause(length)));
        }
    }
    for note in &cues.notes {
        if let Some(heard) = after.get_mut(started(note.at_ms).saturating_sub(1)) {
            heard.push((note.at_ms, Heard::Note(&note.text)));
        }
    }
    for heard in &mut after {
        heard.sort_by_key(|(at, _)| *at);
    }
    after
}

/// The cues of each paragraph. The same for all styles, so switching between
/// them moves nothing.
fn divide(cues: &Cues, after: &[After]) -> Vec<Range<usize>> {
    let mut ranges = Vec::new();
    let (mut from, mut paragraph, mut sentence) = (0, 0, 0);
    for (i, cue) in cues.items.iter().enumerate() {
        // Marks do not count: they must not move where a paragraph ends.
        let text = without_marks(&cue.text);
        let length = text.chars().count() + 1;
        paragraph += length;
        sentence += length;
        let Some(next) = cues.items.get(i + 1) else {
            break;
        };
        let silence: u32 = after[i]
            .iter()
            .map(|(_, heard)| match heard {
                Heard::Pause(ms) => *ms,
                Heard::Note(_) => 0,
            })
            .sum();
        let closed = closes_sentence(&text)
            || sentence >= LONGEST_SENTENCE
            || (sentence >= LONG_SENTENCE && (silence >= BREATH_MS || text.ends_with(',')));
        if closed {
            sentence = 0;
        }
        let full = silence >= PARAGRAPH_PAUSE_MS || paragraph >= PARAGRAPH_CHARS;
        if next.speaker != cue.speaker || silence >= TORN_PAUSE_MS || (closed && full) {
            ranges.push(from..i + 1);
            (from, paragraph, sentence) = (i + 1, 0, 0);
        }
    }
    if from < cues.items.len() {
        ranges.push(from..cues.items.len());
    }
    ranges
}

/// "(.)", "(..)" and "(...)" for about one, two and three seconds, then the
/// number of seconds.
fn pause_mark(ms: u32) -> Option<String> {
    match ms {
        0..=499 => None,
        500..=1_499 => Some("(.)".to_string()),
        1_500..=2_499 => Some("(..)".to_string()),
        2_500..=3_499 => Some("(...)".to_string()),
        _ => Some(format!("({})", (ms + 500) / 1_000)),
    }
}

/// A broken-off word ends in "/", before whatever punctuation follows it.
fn broken_off(text: &str) -> String {
    let word = text.trim_end_matches(AFTER_DASH);
    let stem = word.trim_end_matches(|c| c == '/' || DASHES.contains(&c));
    format!("{stem}/{}", &text[word.len()..])
}

fn verbatim(items: &[Cue], after: &[After]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for (cue, heard) in items.iter().zip(after) {
        let text = without_marks(&cue.text);
        parts.push(match cue.mark {
            Some(CueMark::Broken) => broken_off(&text),
            _ => text,
        });
        for (_, heard) in heard {
            match heard {
                Heard::Pause(ms) => parts.extend(pause_mark(*ms)),
                Heard::Note(text) => parts.push(format!("({text})")),
            }
        }
    }
    parts.join(" ")
}

fn capitalized(text: &str) -> String {
    match text.char_indices().find(|(_, c)| c.is_alphabetic()) {
        Some((at, c)) => format!(
            "{}{}{}",
            &text[..at],
            c.to_uppercase(),
            &text[at + c.len_utf8()..]
        ),
        None => text.to_string(),
    }
}

/// The words of one paragraph that the smoothed text keeps, `None` for a marked
/// one. What that leaves behind, its capital or its full stop, goes to a
/// neighbour.
fn without_marked(items: &[Cue]) -> Vec<Option<Cue>> {
    let mut kept: Vec<Option<Cue>> = Vec::with_capacity(items.len());
    let mut last_word: Option<usize> = None;
    let (mut opens, mut capital) = (true, false);
    for cue in items {
        if cue.mark.is_some() {
            let dropped = without_marks(&cue.text);
            if opens {
                capital |= dropped.starts_with(char::is_uppercase);
            } else if closes_sentence(&dropped) {
                if let Some(word) = last_word.and_then(|at| kept[at].as_mut()) {
                    let end = dropped.trim_start_matches(|c: char| c.is_alphanumeric() || c == '-');
                    word.text = format!("{}{end}", word.text.trim_end_matches([',', ';', ':']));
                }
                opens = true;
            }
            kept.push(None);
        } else {
            let text = if capital {
                capitalized(&cue.text)
            } else {
                cue.text.clone()
            };
            capital = false;
            opens = closes_sentence(&cue.text);
            last_word = Some(kept.len());
            kept.push(Some(Cue {
                text,
                ..cue.clone()
            }));
        }
    }
    kept
}

/// The words of the smoothed text with their times, for subtitles.
pub(crate) fn unmarked(cues: &Cues) -> Vec<Cue> {
    divide(cues, &heard_after(cues))
        .into_iter()
        .flat_map(|range| without_marked(&cues.items[range]))
        .flatten()
        .map(|cue| Cue {
            text: without_marks(&cue.text),
            ..cue
        })
        .collect()
}

fn smooth(items: &[Cue], after: &[After]) -> String {
    let mut parts: Vec<String> = Vec::new();
    // Notes from before the first word that stays.
    let mut held: Vec<String> = Vec::new();
    let (mut spoke, mut silence) = (false, false);
    for (word, heard) in without_marked(items).into_iter().zip(after) {
        if let Some(word) = word {
            if silence && spoke {
                parts.push("(...)".to_string());
            }
            (spoke, silence) = (true, false);
            parts.push(without_marks(&word.text));
            parts.append(&mut held);
        }
        for (_, heard) in heard {
            match heard {
                Heard::Pause(ms) => silence |= *ms >= LONG_PAUSE_MS,
                Heard::Note(text) if spoke => parts.push(format!("({text})")),
                Heard::Note(text) => held.push(format!("({text})")),
            }
        }
    }
    parts.join(" ")
}

fn is_unclear(note: &str) -> bool {
    ["unverständlich", "inaudible"].contains(&note.trim().to_lowercase().as_str())
}

fn seconds(ms: u32) -> usize {
    (ms as usize + 500) / 1_000
}

/// Everything as it was said, with a dash for each second of silence. The
/// underscores of stress stay, for the exporter to underline.
fn uni(cues: &[Cue], range: Range<usize>, after: &[After]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for i in range {
        let cue = &cues[i];
        parts.push(slashed(&cue.text));
        // An unintelligible passage lasts from this word to the next, and no
        // pause is written in there.
        let unclear = after[i]
            .iter()
            .any(|(_, heard)| matches!(heard, Heard::Note(note) if is_unclear(note)));
        let next = cues.get(i + 1).map_or(cue.end_ms, |next| next.start_ms);
        for (_, heard) in &after[i] {
            match heard {
                Heard::Note(note) if is_unclear(note) => {
                    parts.push(".".repeat(seconds(next.saturating_sub(cue.end_ms)).max(1)));
                }
                Heard::Note(note) => parts.push(format!("({note})")),
                Heard::Pause(ms) if !unclear && *ms >= 500 => parts.push("-".repeat(seconds(*ms))),
                Heard::Pause(_) => {}
            }
        }
    }
    parts.join(" ")
}

pub fn paragraphs(cues: &Cues, style: TranscriptStyle) -> Vec<Paragraph> {
    let after = heard_after(cues);
    divide(cues, &after)
        .into_iter()
        .map(|range| {
            let items = &cues.items[range.clone()];
            Paragraph {
                speaker: items[0].speaker,
                start_ms: items[0].start_ms,
                end_ms: items[items.len() - 1].end_ms,
                text: match style {
                    TranscriptStyle::Verbatim => verbatim(items, &after[range]),
                    TranscriptStyle::Smooth => smooth(items, &after[range]),
                    TranscriptStyle::Uni => uni(&cues.items, range, &after),
                },
            }
        })
        .filter(|paragraph| !paragraph.text.is_empty())
        .collect()
}

/// The words alone, as the model wrote them, in the same paragraphs.
pub fn plain_text(cues: &Cues) -> String {
    divide(cues, &heard_after(cues))
        .into_iter()
        .map(|range| {
            let words: Vec<String> = cues.items[range]
                .iter()
                .map(|c| without_marks(&c.text))
                .collect();
            words.join(" ")
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// "#00:36:03-4#": a moment, to the tenth of a second; "Uni" leaves that off.
pub fn time_mark(ms: u32, style: TranscriptStyle) -> String {
    let seconds = ms / 1_000;
    let tenth = match style {
        TranscriptStyle::Uni => String::new(),
        _ => format!("-{}", ms % 1_000 / 100),
    };
    format!(
        "#{:02}:{:02}:{:02}{tenth}#",
        seconds / 3_600,
        seconds / 60 % 60,
        seconds % 60,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct Expected {
        speaker: Option<u8>,
        text: String,
        time_mark: String,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        cues: Cues,
        verbatim: Vec<Expected>,
        smooth: Vec<Expected>,
        uni: Vec<Expected>,
    }

    /// Who is called "I" and "B": the words said, each with its voice.
    #[derive(Deserialize)]
    struct Codes {
        name: String,
        names: Vec<String>,
        said: Vec<(Option<u8>, String)>,
        codes: Vec<String>,
    }

    #[derive(Deserialize)]
    struct Examples {
        cases: Vec<Case>,
        codes: Vec<Codes>,
    }

    fn examples() -> Examples {
        let file = include_str!("../../tests/fixtures/transcript-style.json");
        serde_json::from_str(file).unwrap()
    }

    #[test]
    fn speaker_codes_shared_with_the_reader() {
        for case in examples().codes {
            let items: Vec<Cue> = case
                .said
                .into_iter()
                .map(|(speaker, text)| Cue {
                    start_ms: 0,
                    end_ms: 0,
                    text,
                    speaker,
                    mark: None,
                })
                .collect();
            assert_eq!(uni_codes(&items, &case.names), case.codes, "{}", case.name);
        }
    }

    #[test]
    fn only_underscores_around_letters_and_name_marks_are_taken_out() {
        assert_eq!(without_marks("_wirk_lich"), "wirklich");
        assert_eq!(without_marks("@@ Hans"), "Hans");
        assert_eq!(without_marks("Brugger ##?"), "Brugger?");
        assert_eq!(without_marks("a_1 x_y __ _12_"), "a_1 x_y __ _12_");
    }

    #[test]
    fn examples_shared_with_the_reader() {
        let examples = examples();
        assert!(!examples.cases.is_empty());
        for case in &examples.cases {
            for (style, expected) in [
                (TranscriptStyle::Verbatim, &case.verbatim),
                (TranscriptStyle::Smooth, &case.smooth),
                (TranscriptStyle::Uni, &case.uni),
            ] {
                let got: Vec<_> = paragraphs(&case.cues, style)
                    .into_iter()
                    .map(|p| (p.speaker, p.text, time_mark(p.end_ms, style)))
                    .collect();
                let want: Vec<_> = expected
                    .iter()
                    .map(|e| (e.speaker, e.text.clone(), e.time_mark.clone()))
                    .collect();
                assert_eq!(got, want, "{}, {style:?}", case.name);
            }
        }
    }

    #[test]
    fn plain_text_has_every_word_and_nothing_else() {
        let examples = examples();
        assert_eq!(
            plain_text(&examples.cases[0].cues),
            "Also planen Sie Entlassungen?\n\nÄhm, nein. Wir wir haben uns aber Sor- Gedanken \
             gemacht.\n\nDas war alles."
        );
        let marked = &examples
            .cases
            .iter()
            .find(|case| case.name == "the marks of the Uni style")
            .unwrap()
            .cues;
        assert!(
            plain_text(marked).starts_with("Wie war das mit Hans Brugger?\n\nEr war wirklich gut,")
        );
        let subtitled: Vec<_> = unmarked(marked).into_iter().map(|c| c.text).collect();
        assert_eq!(
            subtitled[4..9],
            ["Hans", "Brugger?", "Er", "war", "wirklich"]
        );
    }
}
