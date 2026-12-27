//! Finds a word in the names and texts of all entries.

use std::borrow::Cow;

use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::HistoryManager;
use crate::transcript_style::without_marks;

const MIN_CHARS: usize = 2;
const MAX_HITS: usize = 100;
/// How much is shown before and after a hit.
const CONTEXT_CHARS: usize = 40;

/// The first place in an entry where a search found something.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SearchHit {
    pub id: i64,
    /// When it is said; `None` without times, or if only the name matches.
    pub at_ms: Option<u32>,
    pub before: String,
    pub hit: String,
    pub after: String,
    /// How often it occurs in this entry.
    pub count: u32,
}

/// What the search needs of a stored cue.
#[derive(Deserialize)]
struct Word<'a> {
    start_ms: u32,
    #[serde(borrow)]
    text: Cow<'a, str>,
}

impl HistoryManager {
    /// At most 100 entries, newest first.
    pub fn search(&self, query: &str) -> Result<Vec<SearchHit>> {
        Self::search_with_conn(&self.get_connection()?, query)
    }

    fn search_with_conn(conn: &Connection, query: &str) -> Result<Vec<SearchHit>> {
        let query = tidy(query);
        if query.chars().count() < MIN_CHARS {
            return Ok(Vec::new());
        }
        let needle = fold(&query);
        // SQLite ignores case for ASCII only, so it just preselects: any other
        // letter stands for one character, or for several in a file name,
        // where the dots of an umlaut may be one of their own.
        let mut statement = conn.prepare(
            r"SELECT id, COALESCE(name, source_name) AS heading,
                     CASE WHEN cues IS NULL THEN COALESCE(post_processed_text, transcription_text)
                          ELSE transcription_text END AS body
              FROM transcription_history
              WHERE heading LIKE ?1 ESCAPE '\' OR body LIKE ?2 ESCAPE '\'
              ORDER BY id DESC",
        )?;
        let mut rows = statement.query(params![
            like_pattern(&query, '%'),
            like_pattern(&query, '_')
        ])?;

        let mut hits = Vec::new();
        while let Some(row) = rows.next()? {
            let id = row.get("id")?;
            let body = tidy(&row.get::<_, String>("body")?);
            if let Some(mut hit) = first_hit(id, &body, &needle) {
                hit.at_ms = Self::first_said_at(conn, id, &needle)?;
                hits.push(hit);
            } else if row
                .get::<_, Option<String>>("heading")?
                .is_some_and(|heading| fold(&tidy(&heading)).contains(&needle))
            {
                hits.push(SearchHit {
                    id,
                    at_ms: None,
                    before: String::new(),
                    hit: String::new(),
                    after: String::new(),
                    count: 0,
                });
            }
            if hits.len() == MAX_HITS {
                break;
            }
        }
        Ok(hits)
    }

    /// The start of the cue in which `needle` first begins.
    fn first_said_at(conn: &Connection, id: i64, needle: &str) -> Result<Option<u32>> {
        Ok(conn
            .query_row(
                "SELECT cues FROM transcription_history WHERE id = ?1",
                [id],
                |row| {
                    let cues = row.get_ref(0)?.as_str_or_null()?;
                    Ok(cues.and_then(|cues| said_at(cues, needle)))
                },
            )
            .optional()?
            .flatten())
    }
}

/// Reads the stored cues one by one and stops once `needle` has been said:
/// reading all of a long recording for each hit would take seconds.
fn said_at(cues: &str, needle: &str) -> Option<u32> {
    let mut rest = cues.split_once(r#""items":["#)?.1;
    let mut said = String::new();
    // Where each cue begins in `said`.
    let mut starts = Vec::new();
    loop {
        let mut next = serde_json::Deserializer::from_str(rest).into_iter::<Word>();
        let cue = next.next()?.ok()?;
        let before = said.len();
        for word in without_marks(&cue.text).split_whitespace() {
            if !said.is_empty() {
                said.push(' ');
            }
            said.extend(word.chars().map(lower));
        }
        starts.push((before + usize::from(before > 0), cue.start_ms));

        // Only what this cue completed is new.
        let mut from = before.saturating_sub(needle.len());
        while !said.is_char_boundary(from) {
            from -= 1;
        }
        if let Some(at) = said[from..].find(needle) {
            let cues_until = starts.partition_point(|(begins, _)| *begins <= from + at);
            return starts[..cues_until].last().map(|(_, start_ms)| *start_ms);
        }
        rest = rest[next.byte_offset()..].trim_start().strip_prefix(',')?;
    }
}

/// Single spaces between words, and every umlaut as one character.
fn tidy(text: &str) -> String {
    let mut tidy = String::with_capacity(text.len());
    for word in text.split_whitespace() {
        if !tidy.is_empty() {
            tidy.push(' ');
        }
        for c in word.chars() {
            let umlaut = match (c, tidy.chars().next_back()) {
                ('\u{308}', Some('a')) => 'ä',
                ('\u{308}', Some('o')) => 'ö',
                ('\u{308}', Some('u')) => 'ü',
                ('\u{308}', Some('A')) => 'Ä',
                ('\u{308}', Some('O')) => 'Ö',
                ('\u{308}', Some('U')) => 'Ü',
                _ => {
                    tidy.push(c);
                    continue;
                }
            };
            tidy.pop();
            tidy.push(umlaut);
        }
    }
    tidy
}

/// One character for one character, so positions in the folded text are
/// positions in the original.
fn lower(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}

fn fold(text: &str) -> String {
    text.chars().map(lower).collect()
}

/// A `LIKE` pattern that finds `query` anywhere, with `other` in the place of
/// every letter outside ASCII.
fn like_pattern(query: &str, other: char) -> String {
    let mut pattern = String::from("%");
    for c in query.chars() {
        match c {
            ' ' => pattern.push('%'),
            '%' | '_' | '\\' => pattern.extend(['\\', c]),
            c if c.is_ascii() => pattern.push(c),
            _ => pattern.push(other),
        }
    }
    pattern.push('%');
    pattern
}

/// The first place of the folded `needle` in `text`, without its time.
fn first_hit(id: i64, text: &str, needle: &str) -> Option<SearchHit> {
    let folded = fold(text);
    let at = folded.find(needle)?;
    let from = folded[..at].chars().count();
    let to = from + needle.chars().count();
    let byte = |n| text.char_indices().nth(n).map_or(text.len(), |(i, _)| i);
    let (start, end) = (byte(from), byte(to));
    Some(SearchHit {
        id,
        at_ms: None,
        before: context_before(&text[..start]).to_string(),
        hit: text[start..end].to_string(),
        after: context_after(&text[end..]).to_string(),
        count: folded.matches(needle).count() as u32,
    })
}

/// The end of `text`, from a word border on.
fn context_before(text: &str) -> &str {
    let Some((cut, _)) = text.char_indices().rev().nth(CONTEXT_CHARS - 1) else {
        return text;
    };
    if cut == 0 || text[..cut].ends_with(' ') {
        return &text[cut..];
    }
    text[cut..]
        .find(' ')
        .map_or("", |space| &text[cut + space + 1..])
}

/// The start of `text`, up to a word border.
fn context_after(text: &str) -> &str {
    let Some((cut, _)) = text.char_indices().nth(CONTEXT_CHARS) else {
        return text;
    };
    if text[cut..].starts_with(' ') {
        return &text[..cut];
    }
    text[..cut].rfind(' ').map_or("", |space| &text[..space])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        HistoryManager::apply_migrations(&mut conn).unwrap();
        conn
    }

    fn add(conn: &Connection, text: &str) -> i64 {
        conn.execute(
            "INSERT INTO transcription_history (file_name, timestamp, title, transcription_text)
             VALUES ('a.wav', 1, 'a title', ?1)",
            [text],
        )
        .unwrap();
        conn.last_insert_rowid()
    }

    fn set(conn: &Connection, id: i64, column: &str, value: &str) {
        conn.execute(
            &format!("UPDATE transcription_history SET {column} = ?1 WHERE id = ?2"),
            params![value, id],
        )
        .unwrap();
    }

    fn search(conn: &Connection, query: &str) -> Vec<SearchHit> {
        HistoryManager::search_with_conn(conn, query).unwrap()
    }

    fn found(conn: &Connection, query: &str) -> Vec<i64> {
        search(conn, query).iter().map(|hit| hit.id).collect()
    }

    #[test]
    fn marks_of_names_and_stress_are_not_in_the_way() {
        let conn = db();
        let id = add(&conn, "Frag Hans wirklich.");
        set(
            &conn,
            id,
            "cues",
            r###"{"kind":"word","items":[{"start_ms":0,"end_ms":1,"text":"Frag"},{"start_ms":500,"end_ms":501,"text":"@@ Hans ##"},{"start_ms":900,"end_ms":901,"text":"_wirk_lich."}]}"###,
        );
        for (query, at_ms) in [("Frag Hans", 0), ("hans wirk", 500), ("wirklich", 900)] {
            assert_eq!(search(&conn, query)[0].at_ms, Some(at_ms), "{query}");
        }
    }

    #[test]
    fn any_case_inside_words_and_umlauts_too() {
        let conn = db();
        let id = add(&conn, "Die ÜBUNG macht den Meister.");
        for query in ["übung", "Übung", "BUNG", "eiste", "die üb"] {
            assert_eq!(found(&conn, query), [id], "{query}");
        }
        assert_eq!(search(&conn, "übung")[0].hit, "ÜBUNG");
        assert!(found(&conn, "ubung").is_empty());
    }

    #[test]
    fn at_least_two_characters() {
        let conn = db();
        add(&conn, "aha, ö");
        for query in ["", " ", "a", " ö "] {
            assert!(found(&conn, query).is_empty(), "{query:?}");
        }
    }

    #[test]
    fn percent_and_underscore_are_only_themselves() {
        let conn = db();
        add(&conn, "50 Euro a_b");
        let id = add(&conn, "50% axb");
        assert_eq!(found(&conn, "50%"), [id]);
        assert_eq!(found(&conn, "a_b"), [id - 1]);
    }

    #[test]
    fn newest_first_and_at_most_a_hundred() {
        let conn = db();
        for _ in 0..103 {
            add(&conn, "hallo");
        }
        let ids = found(&conn, "hallo");
        assert_eq!(ids.len(), 100);
        assert_eq!((ids[0], ids[99]), (103, 4));
    }

    #[test]
    fn occurrences_are_counted() {
        let conn = db();
        add(&conn, "Haus, Haushalt und zu Hause");
        assert_eq!(search(&conn, "haus")[0].count, 3);
    }

    #[test]
    fn names_are_searched_and_a_name_alone_has_no_place() {
        let conn = db();
        let file = add(&conn, "nichts");
        set(&conn, file, "source_name", "Vorlesung.mp3");
        let named = add(&conn, "nichts");
        set(&conn, named, "name", "Gespräch mit Eva");
        let only_name = |id| SearchHit {
            id,
            at_ms: None,
            before: String::new(),
            hit: String::new(),
            after: String::new(),
            count: 0,
        };
        assert_eq!(search(&conn, "vorles"), [only_name(file)]);
        assert_eq!(search(&conn, "GESPRÄCH"), [only_name(named)]);
    }

    #[test]
    fn a_file_name_with_separate_umlaut_dots_is_found() {
        let conn = db();
        let id = add(&conn, "nichts");
        set(&conn, id, "source_name", "Mu\u{308}ller U\u{308}bung.m4a");
        for query in ["Müller", "übung", "Mu\u{308}ller"] {
            assert_eq!(found(&conn, query), [id], "{query}");
        }
    }

    #[test]
    fn what_people_see_is_searched() {
        let conn = db();
        let id = add(&conn, "roh");
        set(&conn, id, "post_processed_text", "Schön gemacht");
        assert_eq!(found(&conn, "schön"), [id]);
        assert!(found(&conn, "roh").is_empty());
        // With times, the reader shows the words instead.
        set(&conn, id, "cues", r#"{"kind":"word","items":[]}"#);
        assert_eq!(found(&conn, "roh"), [id]);
        assert!(found(&conn, "schön").is_empty());
    }

    #[test]
    fn the_surroundings_are_cut_at_word_borders() {
        let conn = db();
        add(
            &conn,
            "Anfang eins zwei drei vier fünf sechs sieben acht neun\n\nTreffer zehn elf zwölf \
             dreizehn vierzehn fünfzehn sechzehn siebzehn",
        );
        let hit = &search(&conn, "treffer")[0];
        assert_eq!(hit.before, "drei vier fünf sechs sieben acht neun ");
        assert_eq!(hit.hit, "Treffer");
        assert_eq!(hit.after, " zehn elf zwölf dreizehn vierzehn");
    }

    #[test]
    fn short_surroundings_stay_whole() {
        let conn = db();
        // Exactly forty characters before the hit.
        let before = "abcdefghi abcdefghi abcdefghi abcdefghi ";
        add(&conn, &format!("{before}Wort."));
        let hit = &search(&conn, "wor")[0];
        assert_eq!((hit.before.as_str(), hit.after.as_str()), (before, "t."));
    }

    #[test]
    fn the_time_is_that_of_the_cue_where_the_hit_begins() {
        let conn = db();
        let id = add(&conn, "Wir üben. Das ist eine Übung.");
        set(
            &conn,
            id,
            "cues",
            r#"{"kind":"segment","items":[
                {"start_ms":100,"end_ms":900,"text":"Wir üben."},
                {"start_ms":2000,"end_ms":2500,"text":"Das ist eine"},
                {"start_ms":3000,"end_ms":3500,"text":"Übung."}]}"#,
        );
        let at = |query| search(&conn, query)[0].at_ms;
        assert_eq!(at("wir"), Some(100));
        assert_eq!(at("ben"), Some(100));
        assert_eq!(at("eine übung"), Some(2000));
        assert_eq!(at("übung"), Some(3000));
    }

    #[test]
    fn without_readable_times_there_is_no_time() {
        let conn = db();
        let id = add(&conn, "hallo");
        assert_eq!(search(&conn, "hallo")[0].at_ms, None);
        set(&conn, id, "cues", "{broken");
        assert_eq!(search(&conn, "hallo")[0].at_ms, None);
    }
}
