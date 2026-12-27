//! The suggestions found for an entry and what was decided about them. They
//! change neither its text nor its revision.

use anyhow::{anyhow, Result};
use rusqlite::{params, Connection, OptionalExtension};

use super::HistoryManager;
use crate::review::{Decisions, Suggestion};

#[derive(Debug)]
pub struct StoredReview {
    /// `None` if the current text was never looked through.
    pub found: Option<Vec<Suggestion>>,
    pub decisions: Decisions,
    /// Changes when the text is written again, for [`HistoryManager::save_suggestions`].
    pub written: Option<String>,
}

impl HistoryManager {
    pub fn get_review(&self, id: i64) -> Result<StoredReview> {
        Self::get_review_with_conn(&self.get_connection()?, id)
    }

    fn get_review_with_conn(conn: &Connection, id: i64) -> Result<StoredReview> {
        conn.query_row(
            "SELECT suggestions, decisions, previous FROM transcription_history WHERE id = ?1",
            [id],
            |row| {
                let found: Option<String> = row.get(0)?;
                let decisions: Option<String> = row.get(1)?;
                Ok(StoredReview {
                    found: found.and_then(|json| serde_json::from_str(&json).ok()),
                    decisions: decisions
                        .and_then(|json| serde_json::from_str(&json).ok())
                        .unwrap_or_default(),
                    written: row.get(2)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| anyhow!("History entry {id} not found"))
    }

    /// Keeps what was found, unless the text was written again meanwhile.
    pub fn save_suggestions(
        &self,
        id: i64,
        written: Option<&str>,
        found: &[Suggestion],
    ) -> Result<()> {
        Self::save_suggestions_with_conn(&self.get_connection()?, id, written, found)
    }

    fn save_suggestions_with_conn(
        conn: &Connection,
        id: i64,
        written: Option<&str>,
        found: &[Suggestion],
    ) -> Result<()> {
        conn.execute(
            "UPDATE transcription_history SET suggestions = ?1 WHERE id = ?2 AND previous IS ?3",
            params![serde_json::to_string(found)?, id, written],
        )?;
        Ok(())
    }

    pub fn save_decisions(&self, id: i64, decisions: &Decisions) -> Result<()> {
        Self::save_decisions_with_conn(&self.get_connection()?, id, decisions)
    }

    fn save_decisions_with_conn(conn: &Connection, id: i64, decisions: &Decisions) -> Result<()> {
        let updated = conn.execute(
            "UPDATE transcription_history SET decisions = ?1 WHERE id = ?2",
            params![serde_json::to_string(decisions)?, id],
        )?;
        if updated == 0 {
            return Err(anyhow!("History entry {id} not found"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::review::SuggestionKind;
    use crate::transcript_cues::{Cue, CueKind, Cues};

    fn with_entry() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        HistoryManager::apply_migrations(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO transcription_history
                 (file_name, timestamp, title, transcription_text)
             VALUES ('a.wav', 1, 'a title', 'Nach Leipzig.')",
            [],
        )
        .unwrap();
        conn
    }

    fn name(text: &str) -> Suggestion {
        Suggestion {
            kind: SuggestionKind::Name,
            start_ms: 500,
            end_ms: 900,
            text: text.to_string(),
        }
    }

    fn write_again(conn: &Connection, text: &str) {
        let cues = Cues {
            kind: CueKind::Word,
            items: vec![Cue {
                start_ms: 0,
                end_ms: 400,
                text: text.to_string(),
                speaker: None,
                mark: None,
            }],
            pauses: None,
            notes: Vec::new(),
        };
        HistoryManager::update_transcription_with_conn(
            conn,
            1,
            text.to_string(),
            None,
            None,
            None,
            Some(cues),
            None,
        )
        .unwrap();
    }

    fn review(conn: &Connection) -> StoredReview {
        HistoryManager::get_review_with_conn(conn, 1).unwrap()
    }

    #[test]
    fn nothing_is_stored_before_it_was_looked() {
        let stored = review(&with_entry());
        assert_eq!(stored.found, None);
        assert_eq!(stored.decisions, Decisions::default());
    }

    #[test]
    fn a_new_text_drops_what_was_found_and_keeps_what_was_decided() {
        let conn = with_entry();
        let found = [name("Leipzig")];
        HistoryManager::save_suggestions_with_conn(&conn, 1, None, &found).unwrap();
        let decisions = Decisions {
            rejected: found.to_vec(),
            at: Some(name("Grimma")),
        };
        HistoryManager::save_decisions_with_conn(&conn, 1, &decisions).unwrap();
        assert_eq!(review(&conn).found.as_deref(), Some(&found[..]));

        write_again(&conn, "Nach Leipzig!");
        let stored = review(&conn);
        assert_eq!(stored.found, None);
        assert_eq!(stored.decisions, decisions);
    }

    #[test]
    fn what_was_found_in_a_text_written_over_meanwhile_is_not_kept() {
        let conn = with_entry();
        let before = review(&conn).written;
        write_again(&conn, "Nach Grimma.");
        HistoryManager::save_suggestions_with_conn(&conn, 1, before.as_deref(), &[name("x")])
            .unwrap();
        assert_eq!(review(&conn).found, None);
    }

    #[test]
    fn taking_the_former_text_back_looks_again() {
        let conn = with_entry();
        write_again(&conn, "Nach Grimma.");
        let written = review(&conn).written;
        HistoryManager::save_suggestions_with_conn(&conn, 1, written.as_deref(), &[name("Grimma")])
            .unwrap();
        HistoryManager::restore_previous_with_conn(&conn, 1).unwrap();
        assert_eq!(review(&conn).found, None);
    }

    #[test]
    fn deciding_changes_no_revision() {
        let conn = with_entry();
        HistoryManager::save_decisions_with_conn(&conn, 1, &Decisions::default()).unwrap();
        let revision: Option<u32> = conn
            .query_row("SELECT revision FROM transcription_history", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(revision, None);
    }
}
