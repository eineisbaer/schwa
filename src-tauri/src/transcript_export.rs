//! Writes a transcript as txt, rtf, srt, vtt or json.

use crate::settings::TranscriptStyle;
use crate::transcript_cues::{Cue, CueKind, Cues};
use crate::transcript_style::{self, STRESS};
use serde::{Deserialize, Serialize};
use serde_json::json;
use specta::Type;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Longer lines no longer fit on a video in one glance.
const LINE_CHARS: usize = 42;
const MAX_LINES: usize = 2;
const MAX_DURATION_MS: u32 = 6000;
/// A silence this long is heard as a break, so the subtitle ends there.
const PAUSE_MS: u32 = 700;
const STEM_CHARS: usize = 120;
/// File systems limit names in bytes; this leaves room for " (n).json".
const STEM_BYTES: usize = 240;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Txt,
    Rtf,
    Srt,
    Vtt,
    Json,
}

impl ExportFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Txt => "txt",
            Self::Rtf => "rtf",
            Self::Srt => "srt",
            Self::Vtt => "vtt",
            Self::Json => "json",
        }
    }
}

/// What gets exported. With `cues` the transcript is written from their words;
/// `text`, which may be post-processed, is for entries without times.
pub struct ExportSource<'a> {
    pub title: &'a str,
    pub source_name: Option<&'a str>,
    pub language: Option<&'a str>,
    pub text: &'a str,
    pub cues: Option<&'a Cues>,
    /// Display names by speaker number (see [`display_names`]); empty if the
    /// voices were not separated.
    pub speakers: &'a [String],
    /// The head of the "Uni" document; `None` leaves all of it to be filled
    /// in by hand.
    pub head: Option<&'a DocumentHead>,
    /// The app's language, which the head is written in.
    pub app_language: &'a str,
}

/// What stands on top of a "Uni" document, as someone typed it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct DocumentHead {
    pub interviewer: String,
    pub date: String,
    pub place: String,
    pub time: String,
    pub duration: String,
    /// The person asked: their name, or a code such as "B1".
    pub person: String,
    pub age: String,
    pub gender: String,
}

/// The names to export: "Speaker 1" and so on for voices without one.
pub fn display_names(names: &[String], app_language: &str) -> Vec<String> {
    let word = if app_language.starts_with("de") {
        "Sprecher"
    } else {
        "Speaker"
    };
    names
        .iter()
        .zip(1..)
        .map(|(name, number)| match name.trim() {
            "" => format!("{word} {number}"),
            name => name.to_string(),
        })
        .collect()
}

/// Speakers of the same name are one: that is how the user joins a voice the
/// model split in two.
fn merge_speakers(cues: Option<&Cues>, names: &[String]) -> (Option<Cues>, Vec<String>) {
    let mut unique: Vec<String> = Vec::new();
    let numbers: Vec<Option<u8>> = names
        .iter()
        .map(|name| {
            let number = unique.iter().position(|n| n == name).unwrap_or_else(|| {
                unique.push(name.clone());
                unique.len() - 1
            });
            u8::try_from(number).ok()
        })
        .collect();
    let mut cues = cues.cloned();
    if !names.is_empty() {
        for cue in cues.iter_mut().flat_map(|c| c.items.iter_mut()) {
            cue.speaker = cue
                .speaker
                .and_then(|s| numbers.get(usize::from(s)).copied().flatten());
        }
    }
    (cues, unique)
}

fn name_of(cue: &Cue, names: &[String]) -> Option<usize> {
    cue.speaker
        .map(usize::from)
        .filter(|&speaker| speaker < names.len())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ExportError {
    /// The model gave no times, so there is nothing to put subtitles on.
    NoTimestamps,
}

impl fmt::Display for ExportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoTimestamps => f.write_str("this transcript has no timestamps"),
        }
    }
}

impl std::error::Error for ExportError {}

/// [`render_as`] word for word, naming no model.
pub fn render(source: &ExportSource, format: ExportFormat) -> Result<String, ExportError> {
    render_as(source, format, TranscriptStyle::default(), None)
}

/// `style` shapes txt and rtf, and "Uni" the names of the speakers everywhere;
/// only json names the `model`.
pub fn render_as(
    source: &ExportSource,
    format: ExportFormat,
    style: TranscriptStyle,
    model: Option<&str>,
) -> Result<String, ExportError> {
    let (cues, names) = merge_speakers(source.cues, source.speakers);
    let cues = cues.as_ref();
    // "Uni" is for anonymous transcripts: no given name appears in it.
    let names = match style {
        TranscriptStyle::Uni => cues
            .map(|cues| transcript_style::uni_codes(&cues.items, &names))
            .unwrap_or_default(),
        _ => names,
    };
    let blocks = || blocks(source.text, cues, &names, style);
    match format {
        ExportFormat::Txt => {
            let txt = render_txt(&blocks());
            Ok(match style {
                TranscriptStyle::Uni => STRESS.replace_all(&txt, "${1}").into_owned(),
                _ => txt,
            })
        }
        ExportFormat::Rtf => Ok(match style {
            TranscriptStyle::Uni => render_uni_rtf(source.head, source.app_language, &blocks()),
            _ => render_rtf(source.title, &blocks()),
        }),
        ExportFormat::Json => Ok(render_json(source, cues, &names, model)),
        ExportFormat::Srt | ExportFormat::Vtt => {
            let vtt = format == ExportFormat::Vtt;
            // VTT names the voice in a tag, SRT has to write it out.
            let written = if vtt { &[][..] } else { &names[..] };
            let subs = cues.map(|c| timed(c, written)).unwrap_or_default();
            if subs.is_empty() {
                return Err(ExportError::NoTimestamps);
            }
            Ok(render_timed(&subs, vtt, &names))
        }
    }
}

/// One paragraph as txt and rtf write it.
struct Block {
    /// The speaker, where someone else spoke before; a code for "Uni".
    name: Option<String>,
    text: String,
    time_mark: Option<String>,
}

fn blocks(text: &str, cues: Option<&Cues>, names: &[String], style: TranscriptStyle) -> Vec<Block> {
    let Some(cues) = cues.filter(|c| !c.items.is_empty()) else {
        return text
            .split("\n\n")
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(|text| Block {
                name: None,
                text: text.to_string(),
                time_mark: None,
            })
            .collect();
    };
    let mut previous = None;
    transcript_style::paragraphs(cues, style)
        .into_iter()
        .map(|paragraph| {
            let speaker = paragraph
                .speaker
                .map(usize::from)
                .filter(|&speaker| speaker < names.len());
            let changed = std::mem::replace(&mut previous, speaker) != speaker;
            Block {
                name: speaker.filter(|_| changed).map(|s| names[s].clone()),
                text: paragraph.text,
                time_mark: Some(transcript_style::time_mark(paragraph.end_ms, style)),
            }
        })
        .collect()
}

fn render_txt(blocks: &[Block]) -> String {
    let paragraphs: Vec<String> = blocks
        .iter()
        .map(|block| match &block.name {
            Some(name) => format!("{name}: {}", block.text),
            None => block.text.clone(),
        })
        .collect();
    format!("{}\n", paragraphs.join("\n\n"))
}

fn render_rtf(title: &str, blocks: &[Block]) -> String {
    let mut out = format!(
        "{{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{{\\fonttbl{{\\f0\\fswiss Helvetica;}}}}\n\
         \\f0\\fs24\n{{\\b {}}}\\par\n",
        escape_rtf(title)
    );
    for block in blocks {
        out.push_str("\\par\n");
        if let Some(name) = &block.name {
            out.push_str(&format!("{{\\b {}:}} ", escape_rtf(name)));
        }
        out.push_str(&escape_rtf(&block.text));
        if let Some(mark) = &block.time_mark {
            out.push(' ');
            out.push_str(mark);
        }
        out.push_str("\\par\n");
    }
    out.push_str("}\n");
    out
}

/// What a field of the head shows that nobody filled in: a line to write on.
const BLANK: &str = "______________";

/// The document as the university course wants it: Calibri 11, line spacing
/// 1.5, 8 pt after each paragraph, page numbers, and lines numbered anew on
/// every page. The head on top is not numbered, and there is no title, which
/// could give a name away.
fn render_uni_rtf(head: Option<&DocumentHead>, app_language: &str, blocks: &[Block]) -> String {
    let labels = if app_language.starts_with("de") {
        [
            "Interviewer*in",
            "Datum",
            "Ort",
            "Uhrzeit",
            "Dauer",
            "Befragte Person (Name oder Kürzel)",
            "Alter",
            "Geschlecht",
        ]
    } else {
        [
            "Interviewer",
            "Date",
            "Place",
            "Time",
            "Length",
            "Person asked (name or code)",
            "Age",
            "Gender",
        ]
    };
    let head = head.cloned().unwrap_or_default();
    let values = [
        head.interviewer,
        head.date,
        head.place,
        head.time,
        head.duration,
        head.person,
        head.age,
        head.gender,
    ];
    let mut out = String::from(
        "{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0\\fswiss Calibri;}}\n\
         \\sectd\\linemod1\\lineppage\n\
         {\\footer\\pard\\plain\\qc\\f0\\fs22 \\chpgn\\par}\n",
    );
    for (label, value) in labels.iter().zip(&values) {
        let value = match value.trim() {
            "" => BLANK,
            value => value,
        };
        out.push_str(&format!(
            "\\pard\\noline\\f0\\fs22 {}: {}\\par\n",
            escape_rtf(label),
            escape_rtf(value)
        ));
    }
    out.push_str("\\pard\\noline\\f0\\fs22\\par\n");
    for block in blocks {
        out.push_str("\\pard\\sl360\\slmult1\\sa160\\f0\\fs22 ");
        if let Some(code) = &block.name {
            out.push_str(&format!("{{\\b {}:}} ", escape_rtf(code)));
        }
        out.push_str(&underlined(&block.text));
        if let Some(mark) = &block.time_mark {
            out.push(' ');
            out.push_str(mark);
        }
        out.push_str("\\par\n");
    }
    out.push_str("}\n");
    out
}

/// Escaped, with the stressed syllables underlined.
fn underlined(text: &str) -> String {
    let mut out = String::new();
    let mut from = 0;
    for found in STRESS.captures_iter(text) {
        let all = found.get(0).expect("a match has a whole");
        out.push_str(&escape_rtf(&text[from..all.start()]));
        out.push_str(&format!("{{\\ul {}}}", escape_rtf(&found[1])));
        from = all.end();
    }
    out.push_str(&escape_rtf(&text[from..]));
    out
}

/// Everything beyond ASCII becomes `\uN?`, one signed number per UTF-16 unit.
fn escape_rtf(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' | '{' | '}' => out.extend(['\\', c]),
            '\n' => out.push_str("\\line "),
            '\t' => out.push_str("\\tab "),
            ' '..='~' => out.push(c),
            c if c.is_control() => {}
            c => {
                for unit in c.encode_utf16(&mut [0; 2]) {
                    out.push_str(&format!("\\u{}?", *unit as i16));
                }
            }
        }
    }
    out
}

fn render_json(
    source: &ExportSource,
    cues: Option<&Cues>,
    names: &[String],
    model: Option<&str>,
) -> String {
    let cues = cues.filter(|c| !c.items.is_empty());
    let mut value = json!({
        "title": source.title,
        "source": source.source_name,
        "language": source.language,
        "model": model,
        "text": source.text,
        "cues": cues.map_or(&[][..], |c| &c.items[..]),
        "pauses": cues.and_then(|c| c.pauses.as_ref()),
        "notes": cues.map_or(&[][..], |c| &c.notes[..]),
        "timestamps": cues.map(|c| c.kind),
    });
    if !names.is_empty() {
        value["speakers"] = json!(names);
    }
    format!("{value:#}\n")
}

fn escape_vtt(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn render_timed(subs: &[Cue], vtt: bool, names: &[String]) -> String {
    let mut out = String::from(if vtt { "WEBVTT\n\n" } else { "" });
    let separator = if vtt { '.' } else { ',' };
    for (index, sub) in subs.iter().enumerate() {
        if !vtt {
            out.push_str(&format!("{}\n", index + 1));
        }
        let text = if vtt {
            let voice = name_of(sub, names)
                .map(|speaker| format!("<v {}>", escape_vtt(&names[speaker])))
                .unwrap_or_default();
            voice + &escape_vtt(&sub.text)
        } else {
            sub.text.clone()
        };
        out.push_str(&format!(
            "{} --> {}\n{text}\n\n",
            timestamp(sub.start_ms, separator),
            timestamp(sub.end_ms, separator),
        ));
    }
    out
}

fn timestamp(ms: u32, separator: char) -> String {
    format!(
        "{:02}:{:02}:{:02}{separator}{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

#[cfg(test)]
fn subtitles(cues: &Cues) -> Vec<Cue> {
    timed(cues, &[])
}

/// Turns the model's cues into subtitles that players accept, without the
/// marked words. "Name: " goes before the first words after a change of
/// speaker, for each speaker in `written`.
fn timed(cues: &Cues, written: &[String]) -> Vec<Cue> {
    let items = transcript_style::unmarked(cues);
    let mut previous = None;
    let mut label = |cue: &Cue| {
        let speaker = name_of(cue, written)?;
        (previous.replace(speaker) != Some(speaker)).then(|| prefix(&written[speaker]))
    };
    let mut subs = match cues.kind {
        CueKind::Segment => items
            .iter()
            .filter(|c| !c.text.trim().is_empty())
            .map(|c| {
                let text = match label(c) {
                    Some(label) => format!("{label} {}", c.text),
                    None => c.text.clone(),
                };
                Cue {
                    text: wrap(&text).join("\n"),
                    ..c.clone()
                }
            })
            .collect(),
        CueKind::Word => group_words(&items, &mut label),
    };
    repair_times(&mut subs);
    subs
}

/// "Name:", with words cut so that no line gets too long from the name alone.
fn prefix(name: &str) -> String {
    let words: Vec<String> = name
        .split_whitespace()
        .map(|word| word.chars().take(LINE_CHARS - 1).collect())
        .collect();
    format!("{}:", words.join(" "))
}

/// Greedy line filling; a word longer than a line stays whole on its own line.
/// Two lines are evened out, so that no word is left alone on the second.
fn wrap(text: &str) -> Vec<String> {
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut lines: Vec<String> = Vec::new();
    for word in &words {
        match lines.last_mut() {
            Some(line) if line.chars().count() + 1 + word.chars().count() <= LINE_CHARS => {
                line.push(' ');
                line.push_str(word);
            }
            _ => lines.push(word.to_string()),
        }
    }
    if lines.len() != 2 {
        return lines;
    }
    (1..words.len())
        .map(|at| vec![words[..at].join(" "), words[at..].join(" ")])
        .filter(|pair| pair.iter().all(|line| line.chars().count() <= LINE_CHARS))
        .min_by_key(|pair| pair[0].chars().count().abs_diff(pair[1].chars().count()))
        .unwrap_or(lines)
}

/// Only marks that close or separate; opening quotes and dashes keep their space.
fn is_trailing_punctuation(text: &str) -> bool {
    text.chars().all(|c| ".,;:!?…)]}\"'”“’»".contains(c))
}

pub(crate) fn ends_sentence(text: &str) -> bool {
    text.trim_end_matches(|c| ")]}\"'”“’»«".contains(c))
        .ends_with(['.', '!', '?', '…'])
        && !is_abbreviation(text)
}

/// Dots that do not end a sentence: "z. B.", "3. März", "Dr. Albers".
fn is_abbreviation(word: &str) -> bool {
    let bare = word.trim_start_matches(|c| "\"'„“(".contains(c));
    let Some(bare) = bare.strip_suffix('.') else {
        return false;
    };
    let mut chars = bare.chars();
    matches!((chars.next(), chars.next()), (Some(only), None) if only.is_alphabetic())
        || (!bare.is_empty() && bare.chars().all(|c| c.is_ascii_digit()))
        || [
            "dr", "prof", "nr", "hr", "fr", "st", "ca", "bzw", "usw", "vgl", "mr", "mrs", "ms",
        ]
        .contains(&bare.to_lowercase().as_str())
}

/// `words` as one subtitle, or `None` if they need more than one. A single word
/// always gets one.
fn joined(words: &[Cue]) -> Option<Cue> {
    let first = words.first()?;
    let end_ms = words.iter().map(|word| word.end_ms).max()?;
    let texts: Vec<&str> = words.iter().map(|word| word.text.as_str()).collect();
    let lines = wrap(&texts.join(" "));
    let duration = end_ms.saturating_sub(first.start_ms);
    let fits = lines.len() <= MAX_LINES && duration <= MAX_DURATION_MS;
    (fits || words.len() == 1).then(|| Cue {
        start_ms: first.start_ms,
        // A single drawn-out word must not stay on screen forever.
        end_ms: end_ms.min(first.start_ms.saturating_add(MAX_DURATION_MS)),
        text: lines.join("\n"),
        speaker: first.speaker,
        mark: None,
    })
}

/// A sentence as few subtitles as possible. The last two share their words
/// evenly, so that a sentence does not end in a subtitle of one word.
fn split_sentence(words: &[Cue], out: &mut Vec<Cue>) {
    let mut rest = words;
    while !rest.is_empty() {
        let fill = |words: &[Cue]| {
            (1..=words.len())
                .take_while(|&n| joined(&words[..n]).is_some())
                .last()
                .unwrap_or(1)
        };
        let mut take = fill(rest);
        if take < rest.len() && take + fill(&rest[take..]) == rest.len() {
            let chars = |words: &[Cue]| -> usize {
                words.iter().map(|word| word.text.chars().count() + 1).sum()
            };
            take = (1..=take)
                .filter(|&n| joined(&rest[n..]).is_some())
                .min_by_key(|&n| {
                    // A comma near the middle is a better place than the middle.
                    let bonus = if rest[n - 1].text.ends_with([',', ';', ':']) {
                        LINE_CHARS / 2
                    } else {
                        0
                    };
                    chars(&rest[..n])
                        .abs_diff(chars(&rest[n..]))
                        .saturating_sub(bonus)
                })
                .unwrap_or(take);
        }
        out.extend(joined(&rest[..take]));
        rest = &rest[take..];
    }
}

fn group_words(items: &[Cue], label: &mut dyn FnMut(&Cue) -> Option<String>) -> Vec<Cue> {
    // Join punctuation first, so it can never start a subtitle.
    let mut words: Vec<Cue> = Vec::new();
    for item in items {
        let text = item.text.trim();
        if text.is_empty() {
            continue;
        }
        match words.last_mut() {
            Some(word) if is_trailing_punctuation(text) => {
                word.text.push_str(text);
                word.end_ms = word.end_ms.max(item.end_ms);
            }
            _ => words.push(Cue {
                text: text.to_string(),
                ..item.clone()
            }),
        }
    }

    let mut subs = Vec::new();
    for sentence in words.chunk_by(|word, next| {
        next.start_ms.saturating_sub(word.end_ms) < PAUSE_MS
            && !ends_sentence(&word.text)
            && word.speaker == next.speaker
    }) {
        // Named only now, so the name cannot change where sentences end.
        match label(&sentence[0]) {
            Some(label) => {
                let mut named = sentence.to_vec();
                named[0].text = format!("{label} {}", named[0].text);
                split_sentence(&named, &mut subs);
            }
            None => split_sentence(sentence, &mut subs),
        }
    }
    subs
}

/// Models overlap neighbours slightly. The earlier subtitle gives way so the
/// later one appears on time; text order is never changed.
fn repair_times(subs: &mut [Cue]) {
    for i in 0..subs.len() {
        subs[i].end_ms = subs[i].end_ms.max(subs[i].start_ms);
        if i == 0 {
            continue;
        }
        let (before, after) = subs.split_at_mut(i);
        let (previous, current) = (&mut before[i - 1], &mut after[0]);
        if current.start_ms < previous.end_ms {
            previous.end_ms = current.start_ms.max(previous.start_ms);
            current.start_ms = previous.end_ms;
            current.end_ms = current.end_ms.max(current.start_ms);
        }
    }
}

/// Titles come from file names and web pages, so they must not steer the path.
fn clean_stem(stem: &str) -> String {
    let safe: String = stem
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| {
            if matches!(c, '/' | '\\' | ':') {
                '-'
            } else {
                c
            }
        })
        .collect();
    let mut out = String::new();
    for c in safe
        .trim_start_matches(|c: char| c == '.' || c.is_whitespace())
        .chars()
        .take(STEM_CHARS)
    {
        if out.len() + c.len_utf8() > STEM_BYTES {
            break;
        }
        out.push(c);
    }
    let out = out.trim_end();
    if out.is_empty() {
        "Transkript".to_string()
    } else {
        out.to_string()
    }
}

/// Never overwrites: the user may have edited an earlier export.
pub fn save(dir: &Path, stem: &str, format: ExportFormat, content: &str) -> io::Result<PathBuf> {
    let (path, mut file) = create_unused(dir, stem, format.extension())?;
    file.write_all(content.as_bytes())?;
    Ok(path)
}

/// The same for a file that is copied as it is. A copy that stops halfway is
/// removed.
pub fn save_copy(dir: &Path, stem: &str, extension: &str, source: &Path) -> io::Result<PathBuf> {
    let mut from = fs::File::open(source)?;
    let (path, mut file) = create_unused(dir, stem, extension)?;
    if let Err(e) = io::copy(&mut from, &mut file) {
        let _ = fs::remove_file(&path);
        return Err(e);
    }
    Ok(path)
}

/// A new, empty file named after `stem`, numbered if the name is taken.
fn create_unused(dir: &Path, stem: &str, extension: &str) -> io::Result<(PathBuf, fs::File)> {
    fs::create_dir_all(dir)?;
    let stem = clean_stem(stem);
    let mut number = 1u32;
    loop {
        let name = if number == 1 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem} ({number}).{extension}")
        };
        let path = dir.join(name);
        // create_new checks and creates in one step, so no race can overwrite.
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => {
                crate::private_files::open_as_usual(&file);
                return Ok((path, file));
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => number += 1,
            Err(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript_cues::{CueMark, Note, Pause};

    fn cue(start_ms: u32, end_ms: u32, text: &str) -> Cue {
        Cue {
            start_ms,
            end_ms,
            text: text.to_string(),
            speaker: None,
            mark: None,
        }
    }

    fn words(items: Vec<Cue>) -> Cues {
        Cues {
            kind: CueKind::Word,
            items,
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn segments(items: Vec<Cue>) -> Cues {
        Cues {
            kind: CueKind::Segment,
            items,
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn source<'a>(text: &'a str, cues: Option<&'a Cues>) -> ExportSource<'a> {
        ExportSource {
            title: "Titel",
            source_name: Some("a.mp3"),
            language: None,
            text,
            cues,
            speakers: &[],
            head: None,
            app_language: "de",
        }
    }

    /// A question and an answer with every mark of the "Uni" style.
    fn marked() -> Cues {
        talk(&[
            (0, "Kennen Sie @@ Jürgen Müller ##?"),
            (1, r"Ja, _Ü_ber_haupt_ {a\b} nicht."),
            (1, "Mhm."),
        ])
    }

    fn uni(head: Option<&DocumentHead>, format: ExportFormat) -> String {
        let cues = marked();
        let names = ["Frau Albers".to_string(), "Tom".to_string()];
        let source = ExportSource {
            speakers: &names,
            head,
            ..source("", Some(&cues))
        };
        render_as(&source, format, TranscriptStyle::Uni, None).unwrap()
    }

    #[test]
    fn uni_txt_has_codes_instead_of_names_and_no_underscores() {
        assert_eq!(
            uni(None, ExportFormat::Txt),
            "I: Kennen Sie @@ Jürgen Müller ##?\n\nB: Ja, Überhaupt {a\\b} nicht. //Mhm//.\n"
        );
    }

    #[test]
    fn uni_subtitles_and_json_have_codes_instead_of_names() {
        let srt = uni(None, ExportFormat::Srt);
        assert!(srt.contains("\nI: Kennen Sie Jürgen Müller?"), "{srt}");
        assert!(srt.contains("\nB: Ja, "), "{srt}");
        let vtt = uni(None, ExportFormat::Vtt);
        assert!(vtt.contains("<v I>Kennen"), "{vtt}");
        assert!(vtt.contains("<v B>Ja, "), "{vtt}");
        let json = uni(None, ExportFormat::Json);
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["speakers"], json!(["I", "B"]));
        for out in [srt, vtt, json] {
            for name in ["Albers", "Tom"] {
                assert!(!out.contains(name), "{name} is in\n{out}");
            }
        }
    }

    #[test]
    fn the_uni_document_is_laid_out_as_the_course_wants_it() {
        let rtf = uni(None, ExportFormat::Rtf);
        assert!(rtf.is_ascii());
        for part in [
            r"Calibri;",
            r"\sectd\linemod1\lineppage",
            r"{\footer\pard\plain\qc\f0\fs22 \chpgn\par}",
            r"\pard\sl360\slmult1\sa160\f0\fs22 {\b I:} Kennen Sie @@ J\u252?rgen M\u252?ller ##? #00:00:02#\par",
            r"{\b B:} Ja, {\ul \u220?}ber{\ul haupt} \{a\\b\} nicht. //Mhm//. #00:00:05#\par",
            r"\pard\noline\f0\fs22 Interviewer*in: ______________\par",
            r"Befragte Person (Name oder K\u252?rzel): ______________\par",
            r"Geschlecht: ______________\par",
        ] {
            assert!(rtf.contains(part), "{part} is not in\n{rtf}");
        }
        for part in ["Titel", "Albers", "Tom", "_wirk", "-2#"] {
            assert!(!rtf.contains(part), "{part} is in\n{rtf}");
        }
    }

    #[test]
    fn the_uni_document_says_what_was_filled_in() {
        let head = DocumentHead {
            interviewer: " Kim Muster ".to_string(),
            place: "Köln {Süd}".to_string(),
            person: "B1".to_string(),
            ..DocumentHead::default()
        };
        let rtf = uni(Some(&head), ExportFormat::Rtf);
        assert!(rtf.contains(r"Interviewer*in: Kim Muster\par"));
        assert!(rtf.contains(r"Ort: K\u246?ln \{S\u252?d\}\par"));
        assert!(rtf.contains(r"K\u252?rzel): B1\par"));
        assert!(rtf.contains(r"Alter: ______________\par"));
    }

    #[test]
    fn the_other_styles_and_subtitles_show_a_name_plain() {
        let cues = marked();
        let source = source("", Some(&cues));
        for format in [
            ExportFormat::Txt,
            ExportFormat::Rtf,
            ExportFormat::Srt,
            ExportFormat::Vtt,
        ] {
            for style in [TranscriptStyle::Verbatim, TranscriptStyle::Smooth] {
                let out = render_as(&source, format, style, None).unwrap();
                assert!(out.contains("Ja, "), "{out}");
                for mark in ["@@", "##?", "_", "{\\ul"] {
                    assert!(!out.contains(mark), "{mark} is in {out}");
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn textutil_reads_the_uni_document_back() {
        let head = DocumentHead {
            place: "Köln".to_string(),
            ..DocumentHead::default()
        };
        let tmp = tempfile::tempdir().unwrap();
        let rtf = uni(Some(&head), ExportFormat::Rtf);
        let path = save(tmp.path(), "uni", ExportFormat::Rtf, &rtf).unwrap();
        let output = std::process::Command::new("textutil")
            .args(["-convert", "txt", "-stdout"])
            .arg(&path)
            .output()
            .unwrap();
        assert!(output.status.success());
        let read = String::from_utf8(output.stdout).unwrap();
        assert!(
            read.starts_with("Interviewer*in: ______________\n"),
            "{read}"
        );
        assert!(read.contains("Ort: Köln\n"), "{read}");
        assert!(
            read.ends_with(concat!(
                "I: Kennen Sie @@ Jürgen Müller ##? #00:00:02#\n",
                r"B: Ja, Überhaupt {a\b} nicht. //Mhm//. #00:00:05#",
                "\n"
            )),
            "{read}"
        );
    }

    fn texts(cues: &Cues) -> Vec<String> {
        subtitles(cues).into_iter().map(|c| c.text).collect()
    }

    #[test]
    fn extensions_and_serde_names_match() {
        use ExportFormat::*;
        for format in [Txt, Rtf, Srt, Vtt, Json] {
            assert_eq!(json!(format), json!(format.extension()));
        }
    }

    #[test]
    fn segments_wrap_at_42_characters_counting_umlauts_once() {
        let fits = format!("{} {}", "ä".repeat(20), "ö".repeat(21));
        let over = format!("{} {}", "ä".repeat(21), "ö".repeat(21));
        assert_eq!(wrap(&fits), vec![fits.clone()]);
        assert_eq!(wrap(&over).len(), 2);
        let long = "wort ".repeat(60);
        let subs = subtitles(&segments(vec![cue(0, 20_000, &long)]));
        assert_eq!(subs.len(), 1);
        assert_eq!(subs[0].end_ms, 20_000);
        assert!(subs[0].text.lines().all(|l| l.chars().count() <= 42));
        assert_eq!(subs[0].text.split_whitespace().count(), 60);
    }

    #[test]
    fn words_break_at_sentence_ends_and_pauses() {
        let cues = words(vec![
            cue(0, 100, "Ja."),
            cue(100, 200, "Und"),
            cue(200, 300, "dann"),
            cue(999, 1100, "weiter"),
            cue(1800, 1900, "nun"),
        ]);
        assert_eq!(texts(&cues), ["Ja.", "Und dann weiter", "nun"]);
    }

    #[test]
    fn words_respect_two_lines_and_six_seconds() {
        let many = words(
            (0..40)
                .map(|i| cue(i * 10, i * 10 + 10, "Wörter"))
                .collect(),
        );
        let subs = subtitles(&many);
        assert!(subs.len() > 1);
        assert!(subs.iter().all(|s| s.text.lines().count() <= 2));
        assert!(subs
            .iter()
            .all(|s| s.text.lines().all(|l| l.chars().count() <= 42)));
        let slow = words((0..8).map(|i| cue(i * 1000, i * 1000 + 900, "a")).collect());
        assert_eq!(texts(&slow), ["a a a a", "a a a a"]);
        let drawn = words(vec![cue(0, 9000, "Hmm")]);
        assert_eq!(subtitles(&drawn)[0].end_ms, 6000);
    }

    /// One word after the other, a tenth of a second each.
    fn spoken(text: &str) -> Vec<Cue> {
        text.split_whitespace()
            .zip(0..)
            .map(|(word, n)| cue(n * 100, n * 100 + 100, word))
            .collect()
    }

    #[test]
    fn dates_titles_and_initials_do_not_end_a_sentence() {
        for text in [
            "Am 3. März kam Holz.",
            "Dr. Albers, z. B. gestern.",
            "(vgl. Seite 4.)",
        ] {
            assert_eq!(texts(&words(spoken(text))), [text]);
        }
        assert_eq!(texts(&words(spoken("Er kam. Sie ging."))).len(), 2);
    }

    #[test]
    fn a_long_sentence_does_not_end_in_a_lone_word() {
        let text = "Guten Tag, Frau Albers, wie lange liegt das Holz bei Ihnen, bevor Sie es \
                    trocken anfassen?";
        let subs = texts(&words(spoken(text)));
        assert_eq!(
            subs,
            [
                "Guten Tag, Frau Albers,\nwie lange liegt das",
                "Holz bei Ihnen, bevor\nSie es trocken anfassen?",
            ]
        );
    }

    fn export_plain(text: &str, format: ExportFormat) -> String {
        render(&source(text, None), format).unwrap()
    }

    #[test]
    fn txt_is_written_from_the_words_in_the_chosen_style() {
        let cues = words(vec![
            cue(0, 300, "Guten"),
            cue(350, 600, "Tag."),
            Cue {
                mark: Some(CueMark::Filler),
                ..cue(3000, 3300, "Ähm,")
            },
            cue(3350, 3600, "ja."),
        ]);
        let source = source("Guten Tag. Ähm, ja.", Some(&cues));
        let txt = |style| render_as(&source, ExportFormat::Txt, style, None).unwrap();
        assert_eq!(
            txt(TranscriptStyle::Verbatim),
            "Guten Tag. (..)\n\nÄhm, ja.\n"
        );
        assert_eq!(txt(TranscriptStyle::Smooth), "Guten Tag.\n\nJa.\n");
    }

    #[test]
    fn without_times_the_plain_text_is_written() {
        let out = export_plain("  Eins.\nZwei.\n\n\nDrei.\n\n", ExportFormat::Txt);
        assert_eq!(out, "Eins.\nZwei.\n\nDrei.\n");
        let rtf = export_plain("Eins.\nZwei.\n\nDrei.", ExportFormat::Rtf);
        assert!(rtf.contains(concat!(
            r"{\b Titel}\par",
            "\n",
            r"\par",
            "\n",
            r"Eins.\line Zwei.\par",
            "\n",
            r"\par",
            "\n",
            r"Drei.\par",
        )));
        assert!(!rtf.contains('#'));
    }

    #[test]
    fn rtf_has_a_bold_title_bold_names_and_time_marks() {
        let cues = talk(&[(0, "Wie geht's?"), (1, "Gut."), (1, r"{Und} \ du?")]);
        let rtf = export("", &cues, &["Jürgen", "Ben"], ExportFormat::Rtf);
        assert!(rtf.starts_with(r"{\rtf1\ansi"));
        assert!(rtf.ends_with("}\n"));
        assert!(rtf.is_ascii());
        assert!(rtf.contains(r"{\b Titel}\par"));
        assert!(rtf.contains(r"{\b J\u252?rgen:} Wie geht's? #00:00:00-9#\par"));
        assert!(rtf.contains(r"{\b Ben:} Gut. \{Und\} \\ du? #00:00:02-9#\par"));
    }

    #[test]
    fn a_name_is_only_written_where_the_speaker_changes() {
        let long = "Das ist ein Satz. ".repeat(30);
        let cues = talk(&[(0, &long), (1, "Ja.")]);
        let txt = export("", &cues, &["A", "B"], ExportFormat::Txt);
        assert!(txt.split("\n\n").count() > 2);
        assert_eq!(txt.matches("A: ").count(), 1);
        assert_eq!(txt.matches("B: ").count(), 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn textutil_reads_the_rtf_back() {
        let cues = talk(&[
            (0, r"Grüße, Öl & Straße 😀👍🏽 {a\b}"),
            (1, "مرحبا שלום 中文."),
        ]);
        let source = ExportSource {
            title: "Müller – „Gespräch“ 🎙",
            speakers: &["Zoë".to_string(), "نور".to_string()],
            ..source("", Some(&cues))
        };
        let tmp = tempfile::tempdir().unwrap();
        let rtf = render(&source, ExportFormat::Rtf).unwrap();
        let path = save(tmp.path(), "t", ExportFormat::Rtf, &rtf).unwrap();
        let output = std::process::Command::new("textutil")
            .args(["-convert", "txt", "-stdout"])
            .arg(&path)
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(
            String::from_utf8(output.stdout).unwrap(),
            concat!(
                "Müller – „Gespräch“ 🎙\n\n",
                r"Zoë: Grüße, Öl & Straße 😀👍🏽 {a\b} #00:00:02-9#",
                "\n\n",
                "نور: مرحبا שלום 中文. #00:00:04-4#\n",
            )
        );
    }

    #[test]
    fn a_talk_without_pauses_still_gets_paragraphs() {
        let text = "Das ist ein Satz. ".repeat(60);
        let cues = words(spoken(&text));
        let txt = render(&source(&text, Some(&cues)), ExportFormat::Txt).unwrap();
        let lengths: Vec<_> = txt.trim().split("\n\n").map(str::len).collect();
        assert!(lengths.len() > 1 && lengths.iter().all(|&l| l < 450));
        assert_eq!(txt.split_whitespace().count(), 240);
    }

    #[test]
    fn overlong_word_gets_its_own_line() {
        let long = "x".repeat(50);
        let cues = words(vec![cue(0, 1, "a"), cue(1, 2, &long), cue(2, 3, "b")]);
        let joined = texts(&cues).join("\n");
        assert_eq!(joined.lines().collect::<Vec<_>>(), ["a", &long, "b"]);
    }

    #[test]
    fn punctuation_attaches_without_space() {
        let cues = words(vec![
            cue(0, 100, "Hallo"),
            cue(100, 110, ","),
            cue(120, 200, "Welt"),
            cue(200, 210, "!"),
        ]);
        assert_eq!(texts(&cues), ["Hallo, Welt!"]);
    }

    #[test]
    fn overlaps_and_reversed_times_are_repaired() {
        let cues = segments(vec![
            cue(1000, 3000, "a"),
            cue(2000, 1500, "b"),
            cue(500, 4000, "c"),
            cue(3900, 5000, "d"),
        ]);
        let subs = subtitles(&cues);
        assert_eq!(subs.len(), 4);
        assert!(subs.iter().all(|s| s.start_ms <= s.end_ms));
        assert!(subs.windows(2).all(|w| w[0].end_ms <= w[1].start_ms));
    }

    #[test]
    fn subtitles_need_timestamps() {
        let empty = words(vec![]);
        let blank = segments(vec![cue(0, 1, "  ")]);
        for cues in [None, Some(&empty), Some(&blank)] {
            for format in [ExportFormat::Srt, ExportFormat::Vtt] {
                assert_eq!(
                    render(&source("t", cues), format),
                    Err(ExportError::NoTimestamps)
                );
            }
        }
        assert!(!ExportError::NoTimestamps.to_string().is_empty());
    }

    #[test]
    fn srt_and_vtt_format_hours_and_escape() {
        let cues = segments(vec![
            cue(3_723_004, 3_724_000, "a <b> & c"),
            cue(3_725_000, 3_726_000, "d"),
        ]);
        assert_eq!(
            render(&source("", Some(&cues)), ExportFormat::Srt).unwrap(),
            "1\n01:02:03,004 --> 01:02:04,000\na <b> & c\n\n2\n01:02:05,000 --> 01:02:06,000\nd\n\n"
        );
        let vtt = render(&source("", Some(&cues)), ExportFormat::Vtt).unwrap();
        assert!(vtt.starts_with("WEBVTT\n\n01:02:03.004 --> 01:02:04.000\na &lt;b&gt; &amp; c\n\n"));
    }

    #[test]
    fn json_holds_everything() {
        let filler = Cue {
            mark: Some(CueMark::Filler),
            ..cue(1, 2, "äh")
        };
        let cues = Cues {
            pauses: Some(vec![Pause {
                start_ms: 2,
                end_ms: 900,
            }]),
            notes: vec![Note {
                at_ms: 3,
                text: "lacht".to_string(),
            }],
            ..words(vec![filler])
        };
        let source = source("äh", Some(&cues));
        let style = TranscriptStyle::Smooth;
        let out = render_as(&source, ExportFormat::Json, style, Some("small")).unwrap();
        assert!(out.contains("\n  "));
        let value: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(
            value,
            json!({"title": "Titel", "source": "a.mp3", "language": null, "text": "äh",
                   "model": "small", "timestamps": "word",
                   "cues": [{"start_ms": 1, "end_ms": 2, "text": "äh", "mark": "filler"}],
                   "pauses": [{"start_ms": 2, "end_ms": 900}],
                   "notes": [{"at_ms": 3, "text": "lacht"}]})
        );
        let out = export_plain("x", ExportFormat::Json);
        let value: serde_json::Value = serde_json::from_str(&out).unwrap();
        for key in ["timestamps", "model", "pauses"] {
            assert_eq!(value[key], json!(null), "{key}");
        }
        assert_eq!(value["cues"], json!([]));
        assert_eq!(value["notes"], json!([]));
    }

    #[test]
    fn subtitles_leave_out_marked_words_pauses_and_notes() {
        let (filler, repeat, broken) = (
            Some(CueMark::Filler),
            Some(CueMark::Repeat),
            Some(CueMark::Broken),
        );
        let items = [
            ("Ähm,", filler),
            ("nein.", None),
            ("Wir", repeat),
            ("wir", None),
            ("Sor-", broken),
            ("gehen,", None),
            ("äh.", filler),
            ("Gut.", None),
        ];
        let cues = Cues {
            notes: vec![Note {
                at_ms: 100,
                text: "lacht".to_string(),
            }],
            pauses: Some(Vec::new()),
            ..words(
                items
                    .into_iter()
                    .zip(0..)
                    .map(|((text, mark), n)| Cue {
                        mark,
                        ..cue(n * 100, n * 100 + 100, text)
                    })
                    .collect(),
            )
        };
        assert_eq!(texts(&cues), ["Nein.", "Wir gehen.", "Gut."]);
        let only = words(vec![Cue {
            mark: filler,
            ..cue(0, 100, "Ähm.")
        }]);
        assert_eq!(
            render(&source("Ähm.", Some(&only)), ExportFormat::Srt),
            Err(ExportError::NoTimestamps)
        );
    }

    #[test]
    fn save_never_overwrites() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("neu/tief");
        let save_one = |text| save(&dir, "name", ExportFormat::Txt, text).unwrap();
        let paths = [save_one("1"), save_one("2"), save_one("3")];
        let names = ["name.txt", "name (2).txt", "name (3).txt"];
        for ((path, name), text) in paths.iter().zip(names).zip(["1", "2", "3"]) {
            assert_eq!(path, &dir.join(name));
            assert_eq!(fs::read_to_string(path).unwrap(), text);
        }
    }

    #[test]
    fn evil_stems_stay_inside_the_directory() {
        let tmp = tempfile::tempdir().unwrap();
        for stem in ["../../x", "/etc/passwd", "..\\x", "a:\0\nb", "..", ""] {
            let path = save(tmp.path(), stem, ExportFormat::Srt, "c").unwrap();
            assert_eq!(path.parent(), Some(tmp.path()));
            let name = path.file_name().unwrap().to_str().unwrap();
            assert!(!name.starts_with('.') && !name.contains([':', '\\', '\n']));
        }
        assert_eq!(clean_stem(" .. "), "Transkript");
        assert_eq!(clean_stem(&"ü".repeat(200)).chars().count(), 120);
        let wide = "😀".repeat(200);
        assert!(save(tmp.path(), &wide, ExportFormat::Json, "c").is_ok());
    }

    /// One word cue a second per word, with the speaker before each word.
    fn talk(words_by: &[(u8, &str)]) -> Cues {
        words(
            words_by
                .iter()
                .flat_map(|&(speaker, text)| text.split_whitespace().map(move |w| (speaker, w)))
                .zip(0..)
                .map(|((speaker, word), n)| Cue {
                    speaker: Some(speaker),
                    ..cue(n * 500, n * 500 + 400, word)
                })
                .collect(),
        )
    }

    fn export(text: &str, cues: &Cues, names: &[&str], format: ExportFormat) -> String {
        let names: Vec<String> = names.iter().map(|n| n.to_string()).collect();
        let source = ExportSource {
            speakers: &names,
            ..source(text, Some(cues))
        };
        render(&source, format).unwrap()
    }

    #[test]
    fn unnamed_speakers_get_numbers_in_the_app_language() {
        let names = ["".to_string(), "Eva".to_string()];
        assert_eq!(display_names(&names, "de"), ["Sprecher 1", "Eva"]);
        assert_eq!(display_names(&names, "fr"), ["Speaker 1", "Eva"]);
        assert!(display_names(&[], "de").is_empty());
    }

    #[test]
    fn txt_names_each_change_of_speaker() {
        let cues = talk(&[(0, "Wie geht's?"), (1, "Gut. Und dir?"), (0, "Auch.")]);
        let txt = |names: &[&str]| export("", &cues, names, ExportFormat::Txt);
        assert_eq!(
            txt(&["A", "B"]),
            "A: Wie geht's?\n\nB: Gut. Und dir?\n\nA: Auch.\n"
        );
        // One name for two voices makes them one.
        assert_eq!(txt(&["A", "A"]), "A: Wie geht's? Gut. Und dir? Auch.\n");
    }

    #[test]
    fn subtitles_never_mix_speakers() {
        let cues = talk(&[(0, "und dann"), (1, "ja genau so"), (0, "eben")]);
        let srt = export("", &cues, &["Anna", "Ben"], ExportFormat::Srt);
        let lines: Vec<_> = srt.lines().skip(2).step_by(4).collect();
        assert_eq!(lines, ["Anna: und dann", "Ben: ja genau so", "Anna: eben"]);
        let vtt = export("", &cues, &["A<1>", "Ben"], ExportFormat::Vtt);
        assert!(vtt.contains("\n<v A&lt;1&gt;>und dann\n"));
        assert!(vtt.contains("\n<v Ben>ja genau so\n"));
        let joined = export("", &cues, &["A", "A"], ExportFormat::Srt);
        assert!(joined.contains("\nA: und dann ja genau so eben\n"));
    }

    #[test]
    fn a_long_name_keeps_srt_lines_short_and_is_written_once() {
        let name = format!("{} Freiherr von und zu Langenhausen", "x".repeat(50));
        let long = "Das ist ein ziemlich langer Satz ".repeat(8);
        let word_cues = talk(&[(0, &long), (1, "ja")]);
        let segment_cues = segments(vec![Cue {
            speaker: Some(0),
            ..cue(0, 1000, &long)
        }]);
        for cues in [word_cues, segment_cues] {
            let srt = export("", &cues, &[&name, "B"], ExportFormat::Srt);
            assert!(srt.lines().all(|line| line.chars().count() <= LINE_CHARS));
            assert_eq!(srt.matches("Freiherr").count(), 1);
        }
    }

    #[test]
    fn json_lists_the_speakers() {
        let cues = talk(&[(0, "a"), (1, "b"), (2, "c")]);
        let out = export("a b c", &cues, &["Eva", "Tom", "Eva"], ExportFormat::Json);
        let value: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(value["speakers"], json!(["Eva", "Tom"]));
        let speakers: Vec<_> = (0..3)
            .map(|i| value["cues"][i]["speaker"].clone())
            .collect();
        assert_eq!(speakers, [json!(0), json!(1), json!(0)]);
    }
}
