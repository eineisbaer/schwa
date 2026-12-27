//! What someone changes about a finished transcript: its name, its words, its
//! speakers, and going back to the text before.

use anyhow::{anyhow, Result};
use rusqlite::{params, Connection, OptionalExtension};

use super::{immediate, names_column, speaker_count, HistoryManager, PreviousText};
use crate::transcript_cues::{Cues, Pause};
use crate::transcript_export::DocumentHead;

impl HistoryManager {
    /// Gives the entry a name; an empty one brings its own title back.
    pub fn rename_entry(&self, id: i64, name: &str) -> Result<()> {
        let conn = self.get_connection()?;
        Self::rename_entry_with_conn(&conn, id, name)?;
        self.announce_update(&conn, id)
    }

    fn rename_entry_with_conn(conn: &Connection, id: i64, name: &str) -> Result<()> {
        let name = name.trim();
        let updated = conn.execute(
            "UPDATE transcription_history SET name = ?1 WHERE id = ?2",
            params![(!name.is_empty()).then_some(name), id],
        )?;
        if updated == 0 {
            return Err(anyhow!("History entry {id} not found"));
        }
        Ok(())
    }

    /// Keeps what stands on top of the "Uni" document. The transcript stays as
    /// it is, and so does its revision.
    pub fn save_document_head(&self, id: i64, head: &DocumentHead) -> Result<()> {
        let conn = self.get_connection()?;
        Self::save_document_head_with_conn(&conn, id, head)?;
        self.announce_update(&conn, id)
    }

    fn save_document_head_with_conn(conn: &Connection, id: i64, head: &DocumentHead) -> Result<()> {
        let updated = conn.execute(
            "UPDATE transcription_history SET document_head = ?1 WHERE id = ?2",
            params![serde_json::to_string(head)?, id],
        )?;
        if updated == 0 {
            return Err(anyhow!("History entry {id} not found"));
        }
        Ok(())
    }

    /// Stores edited cues and derives the text from them. Returns the new
    /// revision, or the error `changed` if `revision` is no longer current.
    pub fn save_cues(
        &self,
        id: i64,
        revision: u32,
        cues: Cues,
        speaker_names: Vec<String>,
    ) -> Result<u32> {
        let conn = self.get_connection()?;
        let revision = Self::save_cues_with_conn(&conn, id, revision, cues, speaker_names)?;
        self.announce_update(&conn, id)?;
        Ok(revision)
    }

    fn save_cues_with_conn(
        conn: &Connection,
        id: i64,
        revision: u32,
        mut cues: Cues,
        mut speaker_names: Vec<String>,
    ) -> Result<u32> {
        let tx = immediate(conn)?;
        Self::expect_revision(&tx, id, revision)?;
        if cues.pauses.is_none() {
            cues.pauses = Self::get_cues_with_conn(&tx, id)?.and_then(|stored| stored.pauses);
        }
        speaker_names.resize(speaker_count(&cues), String::new());
        tx.execute(
            "UPDATE transcription_history
             SET cues = ?1, transcription_text = ?2, post_processed_text = NULL,
                 speaker_names = ?3, revision = ?4
             WHERE id = ?5",
            params![
                serde_json::to_string(&cues)?,
                crate::transcript_style::plain_text(&cues),
                names_column(&speaker_names)?,
                revision + 1,
                id
            ],
        )?;
        tx.commit()?;
        Ok(revision + 1)
    }

    /// The same for an entry without times.
    pub fn save_text(&self, id: i64, revision: u32, text: String) -> Result<u32> {
        let conn = self.get_connection()?;
        let revision = Self::save_text_with_conn(&conn, id, revision, text)?;
        self.announce_update(&conn, id)?;
        Ok(revision)
    }

    fn save_text_with_conn(conn: &Connection, id: i64, revision: u32, text: String) -> Result<u32> {
        let tx = immediate(conn)?;
        Self::expect_revision(&tx, id, revision)?;
        tx.execute(
            "UPDATE transcription_history
             SET transcription_text =
                     CASE WHEN post_processed_text IS NULL THEN ?1 ELSE transcription_text END,
                 post_processed_text =
                     CASE WHEN post_processed_text IS NULL THEN NULL ELSE ?1 END,
                 revision = ?2
             WHERE id = ?3",
            params![text, revision + 1, id],
        )?;
        tx.commit()?;
        Ok(revision + 1)
    }

    fn expect_revision(conn: &Connection, id: i64, revision: u32) -> Result<()> {
        let stored: u32 = conn
            .query_row(
                "SELECT COALESCE(revision, 0) FROM transcription_history WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| anyhow!("History entry {id} not found"))?;
        if stored != revision {
            return Err(anyhow!("changed"));
        }
        Ok(())
    }

    /// Swaps the text with the one from before the last new transcription.
    pub fn restore_previous(&self, id: i64) -> Result<()> {
        let conn = self.get_connection()?;
        Self::restore_previous_with_conn(&conn, id)?;
        self.announce_update(&conn, id)
    }

    pub(super) fn restore_previous_with_conn(conn: &Connection, id: i64) -> Result<()> {
        let tx = immediate(conn)?;
        let former =
            Self::previous_with_conn(&tx, id)?.ok_or_else(|| anyhow!("no-previous-text"))?;
        let current = Self::current_text_with_conn(&tx, id)?;
        let cues = former
            .cues
            .map(|cues| serde_json::to_string(&cues))
            .transpose()?;
        tx.execute(
            "UPDATE transcription_history
             SET transcription_text = ?1, post_processed_text = ?2, post_process_prompt = ?3,
                 cues = ?4, model = ?5, language = ?6, language_source = ?7,
                 speaker_names = ?8, previous = ?9, suggestions = NULL,
                 revision = COALESCE(revision, 0) + 1
             WHERE id = ?10",
            params![
                former.text,
                former.post_processed_text,
                former.post_process_prompt,
                cues,
                former.model,
                former.language,
                former.language_source,
                names_column(&former.speaker_names)?,
                serde_json::to_string(&current)?,
                id
            ],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// The timings of that former text.
    pub fn get_previous_cues(&self, id: i64) -> Result<Option<Cues>> {
        Self::get_previous_cues_with_conn(&self.get_connection()?, id)
    }

    fn get_previous_cues_with_conn(conn: &Connection, id: i64) -> Result<Option<Cues>> {
        Ok(Self::previous_with_conn(conn, id)?.and_then(|former| former.cues))
    }

    fn previous_with_conn(conn: &Connection, id: i64) -> Result<Option<PreviousText>> {
        let json: Option<String> = conn
            .query_row(
                "SELECT previous FROM transcription_history WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        Ok(json.map(|json| serde_json::from_str(&json)).transpose()?)
    }

    /// Adds pauses measured later, without a new revision.
    pub fn set_pauses(&self, id: i64, pauses: &[Pause]) -> Result<()> {
        Self::set_pauses_with_conn(&self.get_connection()?, id, pauses)
    }

    fn set_pauses_with_conn(conn: &Connection, id: i64, pauses: &[Pause]) -> Result<()> {
        let tx = immediate(conn)?;
        let mut cues =
            Self::get_cues_with_conn(&tx, id)?.ok_or_else(|| anyhow!("no-timestamps"))?;
        cues.pauses = Some(pauses.to_vec());
        tx.execute(
            "UPDATE transcription_history SET cues = ?1 WHERE id = ?2",
            params![serde_json::to_string(&cues)?, id],
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::managers::history::HistoryEntry;
    use crate::transcript_cues::{Cue, CueKind};

    /// Entry 1, as before anything was edited.
    fn with_entry(text: &str, post_processed: Option<&str>) -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        HistoryManager::apply_migrations(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO transcription_history
                 (file_name, timestamp, title, transcription_text, post_processed_text)
             VALUES ('a.wav', 1, 'a title', ?1, ?2)",
            params![text, post_processed],
        )
        .unwrap();
        conn
    }

    fn entry(conn: &Connection) -> HistoryEntry {
        HistoryManager::entry_with_conn(conn, 1).unwrap().unwrap()
    }

    fn cues(words: &[(&str, Option<u8>)]) -> Cues {
        Cues {
            kind: CueKind::Word,
            items: words
                .iter()
                .zip(0..)
                .map(|((text, speaker), n)| Cue {
                    start_ms: n * 1000,
                    end_ms: n * 1000 + 900,
                    text: text.to_string(),
                    speaker: *speaker,
                    mark: None,
                })
                .collect(),
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn stored(conn: &Connection) -> Cues {
        HistoryManager::get_cues_with_conn(conn, 1)
            .unwrap()
            .unwrap()
    }

    fn save(conn: &Connection, revision: u32, cues: Cues, names: &[&str]) -> Result<u32> {
        let names = names.iter().map(|name| name.to_string()).collect();
        HistoryManager::save_cues_with_conn(conn, 1, revision, cues, names)
    }

    fn rewrite(conn: &Connection, text: &str, model: &str, cues: Option<Cues>) {
        HistoryManager::update_transcription_with_conn(
            conn,
            1,
            text.to_string(),
            None,
            None,
            None,
            cues,
            Some(model.to_string()),
        )
        .unwrap();
    }

    #[test]
    fn a_name_is_trimmed_and_an_empty_one_removes_it() {
        let conn = with_entry("text", None);
        HistoryManager::rename_entry_with_conn(&conn, 1, "  Interview Eva \n").unwrap();
        assert_eq!(entry(&conn).name.as_deref(), Some("Interview Eva"));
        HistoryManager::rename_entry_with_conn(&conn, 1, "   ").unwrap();
        assert_eq!(entry(&conn).name, None);
        assert_eq!(entry(&conn).revision, 0);
        assert!(HistoryManager::rename_entry_with_conn(&conn, 2, "x").is_err());
    }

    #[test]
    fn the_document_head_is_kept_without_a_new_revision() {
        let conn = with_entry("text", None);
        assert_eq!(entry(&conn).document_head, None);
        let head = DocumentHead {
            place: "Köln".to_string(),
            person: "B1".to_string(),
            ..DocumentHead::default()
        };
        HistoryManager::save_document_head_with_conn(&conn, 1, &head).unwrap();
        assert_eq!(entry(&conn).document_head, Some(head.clone()));
        assert_eq!(entry(&conn).revision, 0);
        assert!(HistoryManager::save_document_head_with_conn(&conn, 2, &head).is_err());
    }

    #[test]
    fn saved_cues_give_the_text_and_replace_the_post_processed_one() {
        let conn = with_entry("hallo ja", Some("Hallo, ja."));
        let edited = cues(&[("Hallo.", Some(0)), ("Ja.", Some(1))]);
        assert_eq!(save(&conn, 0, edited.clone(), &["Eva", ""]).unwrap(), 1);
        let entry = entry(&conn);
        assert_eq!(entry.transcription_text, "Hallo.\n\nJa.");
        assert_eq!(entry.post_processed_text, None);
        assert_eq!(entry.speaker_names, ["Eva", ""]);
        assert_eq!(entry.revision, 1);
        assert_eq!(stored(&conn), edited);
    }

    #[test]
    fn there_is_one_name_per_voice() {
        let conn = with_entry("a b", None);
        let two = cues(&[("a", Some(0)), ("b", Some(1))]);
        save(&conn, 0, two, &["Eva"]).unwrap();
        assert_eq!(entry(&conn).speaker_names, ["Eva", ""]);
        save(&conn, 1, cues(&[("a", None)]), &["Eva"]).unwrap();
        assert!(entry(&conn).speaker_names.is_empty());
    }

    #[test]
    fn a_stale_revision_changes_nothing() {
        let conn = with_entry("old", None);
        save(&conn, 0, cues(&[("first", None)]), &[]).unwrap();
        let error = save(&conn, 0, cues(&[("second", None)]), &[]).unwrap_err();
        assert_eq!(error.to_string(), "changed");
        let error =
            HistoryManager::save_text_with_conn(&conn, 1, 0, "second".to_string()).unwrap_err();
        assert_eq!(error.to_string(), "changed");
        assert_eq!(entry(&conn).transcription_text, "first");
        assert_eq!(entry(&conn).revision, 1);
    }

    #[test]
    fn stored_pauses_stay_unless_others_are_given() {
        let conn = with_entry("a", None);
        let pause = Pause {
            start_ms: 1000,
            end_ms: 2000,
        };
        let with = |pauses: Option<Vec<Pause>>| Cues {
            pauses,
            ..cues(&[("a", None)])
        };
        save(&conn, 0, with(Some(vec![pause])), &[]).unwrap();
        save(&conn, 1, with(None), &[]).unwrap();
        assert_eq!(stored(&conn).pauses, Some(vec![pause]));
        save(&conn, 2, with(Some(Vec::new())), &[]).unwrap();
        assert_eq!(stored(&conn).pauses, Some(Vec::new()));
    }

    #[test]
    fn measured_pauses_are_added_without_a_new_revision() {
        let conn = with_entry("a", None);
        let pauses = [Pause {
            start_ms: 0,
            end_ms: 400,
        }];
        assert!(HistoryManager::set_pauses_with_conn(&conn, 1, &pauses).is_err());
        save(&conn, 0, cues(&[("a", None)]), &[]).unwrap();
        HistoryManager::set_pauses_with_conn(&conn, 1, &pauses).unwrap();
        assert_eq!(stored(&conn).pauses, Some(pauses.to_vec()));
        assert_eq!(entry(&conn).revision, 1);
    }

    #[test]
    fn text_without_times_replaces_what_people_see() {
        let conn = with_entry("raw", None);
        let revision = HistoryManager::save_text_with_conn(&conn, 1, 0, "fixed".to_string());
        assert_eq!(revision.unwrap(), 1);
        assert_eq!(entry(&conn).transcription_text, "fixed");
        assert_eq!(entry(&conn).post_processed_text, None);

        let conn = with_entry("raw", Some("processed"));
        HistoryManager::save_text_with_conn(&conn, 1, 0, "fixed".to_string()).unwrap();
        assert_eq!(entry(&conn).transcription_text, "raw");
        assert_eq!(entry(&conn).post_processed_text.as_deref(), Some("fixed"));
        assert_eq!(entry(&conn).revision, 1);
    }

    #[test]
    fn speakers_raise_the_revision() {
        let conn = with_entry("a b", None);
        let before = cues(&[("a", None), ("b", None)]);
        save(&conn, 0, before.clone(), &[]).unwrap();
        let after = cues(&[("a", Some(0)), ("b", Some(1))]);
        assert!(HistoryManager::save_speakers_with_conn(&conn, 1, &before, &after).unwrap());
        assert_eq!(entry(&conn).revision, 2);
        // The cues are no longer `before`.
        assert!(!HistoryManager::save_speakers_with_conn(&conn, 1, &before, &after).unwrap());
        assert_eq!(entry(&conn).revision, 2);
        HistoryManager::rename_speaker_with_conn(&conn, 1, 1, "Tom".to_string()).unwrap();
        assert_eq!(entry(&conn).revision, 3);
        assert_eq!(entry(&conn).speaker_names, ["", "Tom"]);
    }

    #[test]
    fn a_new_transcription_keeps_the_former_text() {
        let conn = with_entry("", None);
        rewrite(&conn, "first", "small", None);
        assert!(!entry(&conn).has_previous);
        assert_eq!(entry(&conn).model.as_deref(), Some("small"));
        assert_eq!(entry(&conn).revision, 1);

        rewrite(&conn, "second", "large", Some(cues(&[("second", None)])));
        assert!(entry(&conn).has_previous);
        assert_eq!(entry(&conn).model.as_deref(), Some("large"));
        assert_eq!(entry(&conn).revision, 2);
        let former = HistoryManager::get_previous_cues_with_conn(&conn, 1);
        assert_eq!(former.unwrap(), None);

        rewrite(&conn, "third", "small", None);
        let former = HistoryManager::get_previous_cues_with_conn(&conn, 1);
        assert_eq!(former.unwrap(), Some(cues(&[("second", None)])));
    }

    #[test]
    fn restoring_swaps_and_twice_changes_nothing() {
        let conn = with_entry("raw", Some("Processed."));
        conn.execute(
            r#"UPDATE transcription_history
               SET post_process_prompt = 'tidy', model = 'small', language = 'de',
                   language_source = 'detected', speaker_names = '["Eva"]'"#,
            [],
        )
        .unwrap();
        let first = entry(&conn);
        rewrite(&conn, "new", "large", Some(cues(&[("new", None)])));
        let second = entry(&conn);

        // Everything but the counting and whether there is a former text.
        let same = |a: &HistoryEntry, b: &HistoryEntry| {
            let mut a = a.clone();
            a.revision = b.revision;
            a.has_previous = b.has_previous;
            assert_eq!(format!("{a:?}"), format!("{b:?}"));
        };
        HistoryManager::restore_previous_with_conn(&conn, 1).unwrap();
        let restored = entry(&conn);
        same(&restored, &first);
        assert!(restored.has_previous);
        assert_eq!(restored.revision, second.revision + 1);
        let former = HistoryManager::get_previous_cues_with_conn(&conn, 1);
        assert_eq!(former.unwrap(), Some(cues(&[("new", None)])));

        HistoryManager::restore_previous_with_conn(&conn, 1).unwrap();
        same(&entry(&conn), &second);
        assert_eq!(stored(&conn), cues(&[("new", None)]));
    }

    #[test]
    fn there_is_nothing_to_restore_before_a_new_transcription() {
        let conn = with_entry("text", None);
        let error = HistoryManager::restore_previous_with_conn(&conn, 1).unwrap_err();
        assert_eq!(error.to_string(), "no-previous-text");
        assert_eq!(entry(&conn).revision, 0);
    }
}
