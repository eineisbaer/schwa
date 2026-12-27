//! Marks the words that only the verbatim text keeps.

use crate::audio_toolkit::text::{gated_filler_words_for_language, UNIVERSAL_FILLER_WORDS};
use crate::transcript_cues::{Cue, CueMark, Cues, Pause};

/// Sounds that are an answer when nothing else is said with them.
const ANSWERS: &[&str] = &["hm", "hmm", "mhm"];

/// What joins the halves of "Vor- und Nachteile".
const CONJUNCTIONS: &[&str] = &[
    "und",
    "oder",
    "sowie",
    "wie",
    "bis",
    "als",
    "bzw",
    "beziehungsweise",
    "noch",
    "aber",
    "sondern",
    "and",
    "or",
    "nor",
    "to",
    "et",
    "ou",
    "y",
    "o",
    "u",
    "e",
    "of",
    "en",
    "i",
    "oraz",
    "lub",
    "albo",
];

/// Words that are correct or meant twice in a row, in some language.
#[rustfmt::skip]
const PAIRS: &[&str] = &[
    "die", "der", "das", "den", "dem", "des", "sie", "ist", "war", "hat", "sein",
    "that", "had", "is", "was", "her", "nous", "vous", "dat", "ze", "zijn",
    "sehr", "ganz", "so", "very", "really", "muy", "très", "molto", "muito", "heel", "bardzo",
    "ja", "nein", "no", "bye", "ha",
];
/// A silence this long makes even such a pair a repeat.
const PAIR_PAUSE_MS: u32 = 150;

/// Hesitations that are a word in no language, so they count even if the model
/// does not say which one it heard, as Cohere's never do.
const FILLERS_ANYWHERE: &[&str] = &[
    "mhm", "äh", "ähh", "ähm", "äähm", "öh", "öhm", "euh", "euhm",
];

/// Hesitations beyond those that are removed from dictation.
fn more_fillers(language: &str) -> &'static [&'static str] {
    match language {
        "en" => &["er", "erm"],
        "fr" => &["heu"],
        "es" => &["eh", "em"],
        "it" => &["em"],
        "pt" => &["hã", "ãh", "ahn", "hum"],
        "nl" => &["eh"],
        "pl" => &["yy", "yyy", "eee", "ym"],
        _ => &[],
    }
}

/// Marks hesitations, repeated and broken-off words. What counts as a
/// hesitation depends on the language; an unknown one marks only what is a
/// hesitation everywhere.
pub fn mark(cues: &mut Cues, language: Option<&str>) {
    let items = &mut cues.items;
    items.iter_mut().for_each(|cue| cue.mark = None);
    mark_broken(items);
    mark_fillers(items, language.unwrap_or_default());
    mark_repeats(items, cues.pauses.as_deref().unwrap_or_default());
}

/// What a word is compared by; empty if the cue is not a single word.
fn key(cue: &Cue) -> String {
    let text = cue.text.trim();
    if text.contains(char::is_whitespace) {
        return String::new();
    }
    text.trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase()
}

/// What a broken-off word ends in.
pub(crate) const DASHES: [char; 5] = ['-', '‐', '‑', '–', '—'];
/// The punctuation that may follow it.
pub(crate) const AFTER_DASH: [char; 11] = [',', '.', ';', ':', '!', '?', '…', '"', '\'', '”', '»'];

/// The word up to its dash, if it ends in one, punctuation aside.
fn dashed(cue: &Cue) -> Option<&str> {
    let text = cue.text.trim();
    let word = text.trim_end_matches(AFTER_DASH);
    (word.ends_with(DASHES) && !key(cue).is_empty() && word.contains(char::is_alphabetic))
        .then_some(word)
}

/// Whether the dashed word at `i` is completed by a later one.
fn opens_pair(items: &[Cue], mut i: usize) -> bool {
    let speaker = items[i].speaker;
    let next = |i: usize| items.get(i + 1).filter(|cue| cue.speaker == speaker);
    // "Haus-, Hof- und Gartenarbeit"
    while dashed(&items[i]).is_some_and(|word| items[i].text.trim()[word.len()..].contains(','))
        && next(i).is_some_and(|cue| dashed(cue).is_some())
    {
        i += 1;
    }
    dashed(&items[i]) == Some(items[i].text.trim())
        && next(i).is_some_and(|cue| CONJUNCTIONS.contains(&key(cue).as_str()))
        && next(i + 1).is_some()
}

fn mark_broken(items: &mut [Cue]) {
    for i in 0..items.len() {
        if dashed(&items[i]).is_some() && !opens_pair(items, i) {
            items[i].mark = Some(CueMark::Broken);
        }
    }
}

fn mark_fillers(items: &mut [Cue], language: &str) {
    let language = language.split(['-', '_']).next().unwrap_or_default();
    let lists = [
        UNIVERSAL_FILLER_WORDS,
        gated_filler_words_for_language(language),
        more_fillers(language),
        FILLERS_ANYWHERE,
    ];
    let same_sentence = |a: &Cue, b: &Cue| {
        let end = a.text.trim_end_matches(['"', '\'', '”', '»', ')']);
        a.speaker == b.speaker && !end.ends_with(['.', '!', '?', '…'])
    };
    for sentence in items.chunk_by_mut(same_sentence) {
        let answer = sentence
            .iter()
            .all(|cue| ANSWERS.contains(&key(cue).as_str()));
        for cue in sentence {
            let word = key(cue);
            if cue.mark.is_none()
                && !(answer && ANSWERS.contains(&word.as_str()))
                // "hm?" and "eh?" ask something.
                && !cue.text.contains('?')
                && lists.iter().any(|list| list.contains(&word.as_str()))
            {
                cue.mark = Some(CueMark::Filler);
            }
        }
    }
}

fn mark_repeats(items: &mut [Cue], pauses: &[Pause]) {
    // Without what the smoothed text leaves out anyway.
    let said: Vec<usize> = (0..items.len())
        .filter(|&i| items[i].mark.is_none())
        .collect();
    let keys: Vec<String> = said.iter().map(|&i| key(&items[i])).collect();
    let repeatable = |word: &str| {
        !word.is_empty() && !word.contains(char::is_numeric) && !ANSWERS.contains(&word)
    };

    // Whether the `n` words at `b` say those right before them again.
    let again = |items: &[Cue], b: usize, n: usize| {
        if b + n > said.len() {
            return false;
        }
        let (first, last) = (said[b - n], said[b + n - 1]);
        (b..b + n).all(|i| keys[i] == keys[i - n] && repeatable(&keys[i]))
            // Punctuation between the copies means emphasis.
            && items[said[b - 1]].text.trim().ends_with(char::is_alphanumeric)
            && items[said[b]].text.trim().starts_with(char::is_alphanumeric)
            && items[first..=last]
                .iter()
                .all(|cue| cue.speaker == items[first].speaker)
    };
    let paused = |a: &Cue, b: &Cue| {
        b.start_ms.saturating_sub(a.end_ms) >= PAIR_PAUSE_MS
            || pauses.iter().any(|pause| {
                let middle = pause.start_ms.midpoint(pause.end_ms);
                a.start_ms < middle && middle < b.end_ms
            })
    };

    let mut i = 0;
    while i < said.len() {
        let repeat = (1..=3).find_map(|n| {
            let mut copies = 1;
            while again(items, i + copies * n, n) {
                copies += 1;
            }
            let meant = n == 1
                && copies == 2
                && PAIRS.contains(&keys[i].as_str())
                && !paused(&items[said[i]], &items[said[i + 1]]);
            (copies > 1 && !meant).then_some((copies - 1) * n)
        });
        let Some(length) = repeat else {
            i += 1;
            continue;
        };
        for &cue in &said[i..i + length] {
            items[cue].mark = Some(CueMark::Repeat);
        }
        i += length;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript_cues::{Cue, CueKind, CueMark, Pause};

    /// A cue per word, back to back. `_` leaves 200 ms of silence, `|` hands
    /// over to the other speaker, `+` joins two words into one cue.
    fn spoken(text: &str) -> Cues {
        let mut items = Vec::new();
        let (mut at, mut speaker) = (0, 0);
        for token in text.split_whitespace() {
            match token {
                "_" => at += 200,
                "|" => speaker = 1 - speaker,
                _ => {
                    items.push(Cue {
                        start_ms: at,
                        end_ms: at + 300,
                        text: token.replace('+', " "),
                        speaker: Some(speaker),
                        mark: None,
                    });
                    at += 300;
                }
            }
        }
        Cues {
            kind: CueKind::Word,
            items,
            pauses: None,
            notes: Vec::new(),
        }
    }

    /// The words with `(filler)`, `[repeat]` and `<broken>` ones bracketed.
    fn shown(cues: &Cues) -> String {
        let words: Vec<String> = cues
            .items
            .iter()
            .map(|cue| match cue.mark {
                None => cue.text.clone(),
                Some(CueMark::Filler) => format!("({})", cue.text),
                Some(CueMark::Repeat) => format!("[{}]", cue.text),
                Some(CueMark::Broken) => format!("<{}>", cue.text),
            })
            .collect();
        words.join(" ")
    }

    #[track_caller]
    fn check(language: Option<&str>, spoken_text: &str, expected: &str) {
        let mut cues = spoken(spoken_text);
        mark(&mut cues, language);
        assert_eq!(shown(&cues), expected);
    }

    #[track_caller]
    fn de(spoken_text: &str, expected: &str) {
        check(Some("de"), spoken_text, expected);
    }

    #[test]
    fn hesitations_depend_on_the_language() {
        de(
            "Also äh ich Ähm, weiß öh nicht öhm so",
            "Also (äh) ich (Ähm,) weiß (öh) nicht (öhm) so",
        );
        de("er kommt um drei eh nicht", "er kommt um drei eh nicht");
        check(Some("de-DE"), "so äh ja", "so (äh) ja");
        check(
            Some("en"),
            "um I er think uh so",
            "(um) I (er) think (uh) so",
        );
        check(Some("fr"), "je euh pense", "je (euh) pense");
        check(Some("es"), "pues eh em sí", "pues (eh) (em) sí");
        check(Some("it"), "allora ehm sì", "allora (ehm) sì");
        check(Some("pt"), "um carro hum azul", "um carro (hum) azul");
        check(Some("nl"), "er is eh niets", "er is (eh) niets");
        check(Some("pl"), "no yyy tak", "no (yyy) tak");
    }

    #[test]
    fn an_unknown_language_marks_only_what_is_a_word_nowhere() {
        for language in [None, Some("xx")] {
            check(
                language,
                "um er äh Ähm, eh uh so hmm ja",
                "um er (äh) (Ähm,) eh (uh) so (hmm) ja",
            );
        }
    }

    #[test]
    fn a_questioning_sound_is_not_a_hesitation() {
        de("Du kommst, hm? Ja.", "Du kommst, hm? Ja.");
        check(Some("en"), "Nice, eh? Yes.", "Nice, eh? Yes.");
    }

    #[test]
    fn a_whole_answer_of_hm_is_left_alone() {
        de("Kommst du? Mhm. Gut.", "Kommst du? Mhm. Gut.");
        de("Kommst du | mhm | gut", "Kommst du mhm gut");
        de("Und? | Hm, hm. | Aha.", "Und? Hm, hm. Aha.");
        de("Ja? | Mhm mhm. | Gut.", "Ja? Mhm mhm. Gut.");
        de("Hm, ich weiß nicht.", "(Hm,) ich weiß nicht.");
        de("Ich mhm weiß nicht.", "Ich (mhm) weiß nicht.");
        // Another sound is no answer.
        de("Ja? Äh. Nein.", "Ja? (Äh.) Nein.");
    }

    #[test]
    fn all_but_the_last_copy_of_a_repeat_are_marked() {
        de("wo du wo du warst", "[wo] [du] wo du warst");
        de("Ich ich ich bin da", "[Ich] [ich] ich bin da");
        de(
            "in der Nacht in der Nacht kam er",
            "[in] [der] [Nacht] in der Nacht kam er",
        );
        de(
            "wir wir haben wir haben Zeit",
            "[wir] [wir] [haben] wir haben Zeit",
        );
        de("und dann und dann.", "[und] [dann] und dann.");
        check(None, "the the dog", "[the] the dog");
        // Longer than three words is said on purpose.
        de("a b c d a b c d", "a b c d a b c d");
    }

    #[test]
    fn a_repeat_with_punctuation_between_is_emphasis() {
        de("sehr, sehr gut", "sehr, sehr gut");
        de("nein, nein, nein", "nein, nein, nein");
        de("Das bin ich. Ich ging.", "Das bin ich. Ich ging.");
        de("ich bin, ich bin da", "ich bin, ich bin da");
        de("ich – ich weiß", "ich – ich weiß");
        de("ich... ich weiß", "ich... ich weiß");
    }

    #[test]
    fn correct_pairs_need_a_pause_or_a_third_copy() {
        de("die Frau, die die Tür", "die Frau, die die Tür");
        de("der der das das sie sie", "der der das das sie sie");
        de("sehr sehr gut", "sehr sehr gut");
        check(
            Some("en"),
            "I know that that had had it",
            "I know that that had had it",
        );
        de("die _ die Tür", "[die] die Tür");
        de("die die die Tür", "[die] [die] die Tür");
        check(Some("en"), "that _ that is", "[that] that is");
    }

    #[test]
    fn a_measured_pause_counts_between_correct_pairs() {
        let mut cues = spoken("die die Tür");
        cues.pauses = Some(vec![Pause {
            start_ms: 200,
            end_ms: 550,
        }]);
        mark(&mut cues, Some("de"));
        assert_eq!(shown(&cues), "[die] die Tür");
    }

    #[test]
    fn repeats_do_not_cross_speakers_or_drop_digits() {
        de("ich | ich", "ich ich");
        de("und dann | und dann", "und dann und dann");
        de("ich | äh | ich", "ich (äh) ich");
        de("5 5 7", "5 5 7");
    }

    #[test]
    fn a_hesitation_does_not_hide_a_repeat() {
        de("ich äh ich weiß", "[ich] (äh) ich weiß");
        de("ich Sor- ich weiß", "[ich] <Sor-> ich weiß");
    }

    #[test]
    fn broken_words_end_in_a_dash() {
        de("Sor- Sorry", "<Sor-> Sorry");
        de(
            "Sor– nein Sor—, doch Sor-...",
            "<Sor–> nein <Sor—,> doch <Sor-...>",
        );
        de("und dann Sor-", "und dann <Sor->");
        de("ein - Wort", "ein - Wort");
        de("Sor- und", "<Sor-> und");
    }

    #[test]
    fn the_first_half_of_a_pair_is_not_broken() {
        de("Vor- und Nachteile", "Vor- und Nachteile");
        de("ein- oder zweimal", "ein- oder zweimal");
        de(
            "Haus-, Hof- und Gartenarbeit",
            "Haus-, Hof- und Gartenarbeit",
        );
        check(Some("en"), "pre- and post-war", "pre- and post-war");
        de("Vor- | und Nachteile", "<Vor-> und Nachteile");
    }

    #[test]
    fn only_single_words_are_marked() {
        de("äh+ich ich+ich", "äh ich ich ich");
        de("ja so+ja ja", "ja so ja ja");
    }

    #[test]
    fn marking_again_starts_over() {
        let mut cues = spoken("gut so");
        cues.items[0].mark = Some(CueMark::Filler);
        mark(&mut cues, Some("de"));
        assert_eq!(shown(&cues), "gut so");
    }
}
