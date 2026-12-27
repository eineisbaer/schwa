use anyhow::{anyhow, Result};
use chrono::{DateTime, Local, Utc};
use log::{debug, error, info, warn};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use rusqlite_migration::{MigrationDefinitionError, Migrations, M};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::language_detection::{LanguageDecision, LanguageSource};
use crate::managers::transcription::TranscriptionManager;
use crate::transcript_cues::Cues;
use crate::transcript_export::DocumentHead;

mod edit;
mod review;
mod search;

pub use review::StoredReview;
pub use search::SearchHit;

/// Database migrations for transcription history.
/// Each migration is applied in order. The library tracks which migrations
/// have been applied using SQLite's user_version pragma.
///
/// Note: For users upgrading from tauri-plugin-sql, migrate_from_tauri_plugin_sql()
/// converts the old _sqlx_migrations table tracking to the user_version pragma,
/// ensuring migrations don't re-run on existing databases.
static MIGRATIONS: &[M] = &[
    M::up(
        "CREATE TABLE IF NOT EXISTS transcription_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            file_name TEXT NOT NULL,
            timestamp INTEGER NOT NULL,
            saved BOOLEAN NOT NULL DEFAULT 0,
            title TEXT NOT NULL,
            transcription_text TEXT NOT NULL
        );",
    ),
    M::up("ALTER TABLE transcription_history ADD COLUMN post_processed_text TEXT;"),
    M::up("ALTER TABLE transcription_history ADD COLUMN post_process_prompt TEXT;"),
    M::up("ALTER TABLE transcription_history ADD COLUMN post_process_requested BOOLEAN NOT NULL DEFAULT 0;"),
];

/// Nullable columns added outside [`MIGRATIONS`]; see
/// [`HistoryManager::apply_migrations`].
const ADDED_COLUMNS: &[(&str, &str)] = &[
    ("source_name", "TEXT"),
    ("language", "TEXT"),
    ("language_source", "TEXT"),
    ("cues", "TEXT"),
    ("duration_ms", "INTEGER"),
    ("source_url", "TEXT"),
    ("saved_path", "TEXT"),
    ("speaker_names", "TEXT"),
    ("name", "TEXT"),
    ("model", "TEXT"),
    ("revision", "INTEGER"),
    ("previous", "TEXT"),
    ("document_head", "TEXT"),
    ("original_name", "TEXT"),
    ("suggestions", "TEXT"),
    ("decisions", "TEXT"),
];

/// Every column a [`HistoryEntry`] is read from.
const ENTRY_COLUMNS: &str = "id, file_name, timestamp, saved, title, transcription_text, \
    post_processed_text, post_process_prompt, post_process_requested, source_name, language, \
    language_source, cues IS NOT NULL AS has_cues, duration_ms, source_url, saved_path, \
    speaker_names, name, model, COALESCE(revision, 0) AS revision, \
    previous IS NOT NULL AS has_previous, document_head, original_name";

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct PaginatedHistory {
    pub entries: Vec<HistoryEntry>,
    pub has_more: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type, tauri_specta::Event)]
#[serde(tag = "action")]
pub enum HistoryUpdatePayload {
    #[serde(rename = "added")]
    Added { entry: HistoryEntry },
    #[serde(rename = "updated")]
    Updated { entry: HistoryEntry },
    #[serde(rename = "deleted")]
    Deleted { id: i64 },
    #[serde(rename = "toggled")]
    Toggled { id: i64 },
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct HistoryEntry {
    pub id: i64,
    pub file_name: String,
    pub timestamp: i64,
    pub saved: bool,
    pub title: String,
    pub transcription_text: String,
    pub post_processed_text: Option<String>,
    pub post_process_prompt: Option<String>,
    pub post_process_requested: bool,
    /// The name of the file this entry was transcribed from; `None` for a
    /// dictation.
    pub source_name: Option<String>,
    /// The language it was transcribed in, when known.
    pub language: Option<String>,
    /// How that language was chosen; `None` before it was recorded.
    pub language_source: Option<LanguageSource>,
    /// Whether timings are stored; `get_cues` loads them.
    pub has_cues: bool,
    /// Length of the recording; `None` before it was recorded.
    pub duration_ms: Option<i64>,
    /// The link it was downloaded from.
    pub source_url: Option<String>,
    /// The file the transcript was last saved to.
    pub saved_path: Option<String>,
    /// One per separated voice, "" while unnamed; empty if the voices were
    /// not separated.
    pub speaker_names: Vec<String>,
    /// The name someone gave it; `None` while it goes by its own title.
    pub name: Option<String>,
    /// The id of the model that wrote the text; `None` before it was recorded.
    pub model: Option<String>,
    /// Goes up with every change of text, speakers or notes.
    pub revision: u32,
    /// Whether the text from before the last new transcription is still there.
    pub has_previous: bool,
    /// What was typed on top of the "Uni" document; `None` before that.
    pub document_head: Option<DocumentHead>,
    /// The sound of the file or link as it came, beside the recording; `None`
    /// for the microphone.
    pub original_name: Option<String>,
}

/// The text from before the last new transcription, as the `previous` column
/// keeps it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(crate) struct PreviousText {
    pub text: String,
    pub post_processed_text: Option<String>,
    pub post_process_prompt: Option<String>,
    pub cues: Option<Cues>,
    pub model: Option<String>,
    pub language: Option<String>,
    pub language_source: Option<String>,
    pub speaker_names: Vec<String>,
}

/// How many voices `cues` are split between; they are numbered from 0.
fn speaker_count(cues: &Cues) -> usize {
    cues.items
        .iter()
        .filter_map(|cue| cue.speaker)
        .max()
        .map_or(0, |last| usize::from(last) + 1)
}

/// The speaker names column: NULL without voices.
fn names_column(names: &[String]) -> Result<Option<String>> {
    Ok((!names.is_empty())
        .then(|| serde_json::to_string(names))
        .transpose()?)
}

/// A transaction that writes, so nothing changes between its reads and writes.
fn immediate(conn: &Connection) -> Result<Transaction<'_>> {
    Ok(Transaction::new_unchecked(
        conn,
        TransactionBehavior::Immediate,
    )?)
}

/// Removes a recording and the original kept beside it. One that is gone
/// already is no error; the other is removed even if one cannot be.
fn remove_sound(
    dir: &std::path::Path,
    file_name: &str,
    original_name: Option<&str>,
) -> std::io::Result<()> {
    let mut result = Ok(());
    for name in [Some(file_name), original_name].into_iter().flatten() {
        match fs::remove_file(dir.join(name)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => result = Err(e),
            _ => {}
        }
    }
    result
}

/// Bytes in the files directly inside `dir`.
fn size_of_files(dir: &std::path::Path) -> Result<u64> {
    let mut total = 0;
    for file in fs::read_dir(dir)? {
        // A file deleted meanwhile takes up nothing.
        if let Ok(meta) = file?.metadata() {
            if meta.is_file() {
                total += meta.len();
            }
        }
    }
    Ok(total)
}

pub struct HistoryManager {
    app_handle: AppHandle,
    recordings_dir: PathBuf,
    db_path: PathBuf,
}

/// A transcription's language as its two columns.
fn split_language(language: Option<LanguageDecision>) -> (Option<String>, Option<LanguageSource>) {
    match language {
        Some(decision) => (decision.language, Some(decision.source)),
        None => (None, None),
    }
}

impl HistoryManager {
    pub fn new(app_handle: &AppHandle) -> Result<Self> {
        // Create recordings directory in app data dir
        let app_data_dir = crate::portable::app_data_dir(app_handle)?;
        let recordings_dir = app_data_dir.join("recordings");
        let db_path = app_data_dir.join("history.db");

        // Ensure recordings directory exists
        if !recordings_dir.exists() {
            fs::create_dir_all(&recordings_dir)?;
            debug!("Created recordings directory: {:?}", recordings_dir);
        }

        let manager = Self {
            app_handle: app_handle.clone(),
            recordings_dir,
            db_path,
        };

        // Initialize database and run migrations synchronously
        manager.init_database()?;
        crate::managers::original_sound::sweep(&manager.recordings_dir);

        Ok(manager)
    }

    fn init_database(&self) -> Result<()> {
        info!("Initializing database at {:?}", self.db_path);

        let mut conn = Connection::open(&self.db_path)?;

        // Handle migration from tauri-plugin-sql to rusqlite_migration
        // tauri-plugin-sql used _sqlx_migrations table, rusqlite_migration uses user_version pragma
        self.migrate_from_tauri_plugin_sql(&conn)?;

        // Validate migrations in debug builds
        #[cfg(debug_assertions)]
        Migrations::new(MIGRATIONS.to_vec())
            .validate()
            .expect("Invalid migrations");

        // Get current version before migration
        let version_before: i32 =
            conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        debug!("Database version before migration: {}", version_before);

        Self::apply_migrations(&mut conn)?;

        // Get version after migration
        let version_after: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;

        if version_after > version_before {
            info!(
                "Database migrated from version {} to {}",
                version_before, version_after
            );
        } else {
            debug!("Database already at latest version {}", version_after);
        }

        Ok(())
    }

    /// Bring the schema up to date. A newer Handy's database opens as is:
    /// migrations only add columns, and every query names its columns.
    fn apply_migrations(conn: &mut Connection) -> Result<()> {
        match Migrations::new(MIGRATIONS.to_vec()).to_latest(conn) {
            Err(rusqlite_migration::Error::MigrationDefinition(
                MigrationDefinitionError::DatabaseTooFarAhead,
            )) => {
                warn!("history.db is from a newer version of Schwa; opening it without migrating")
            }
            other => other?,
        }

        // Not a migration: a higher user_version makes released builds refuse
        // the database, while an extra nullable column is invisible to them.
        for (column, kind) in ADDED_COLUMNS {
            if !Self::has_column(conn, column)? {
                conn.execute(
                    &format!("ALTER TABLE transcription_history ADD COLUMN {column} {kind}"),
                    [],
                )?;
                info!("Added the {column} column to transcription history");
            }
        }

        Ok(())
    }

    fn has_column(conn: &Connection, name: &str) -> Result<bool> {
        Ok(conn.query_row(
            "SELECT COUNT(*) > 0 FROM pragma_table_info('transcription_history') WHERE name = ?1",
            [name],
            |row| row.get(0),
        )?)
    }

    /// Migrate from tauri-plugin-sql's migration tracking to rusqlite_migration's.
    /// tauri-plugin-sql used a _sqlx_migrations table, while rusqlite_migration uses
    /// SQLite's user_version pragma. This function checks if the old system was in use
    /// and sets the user_version accordingly so migrations don't re-run.
    fn migrate_from_tauri_plugin_sql(&self, conn: &Connection) -> Result<()> {
        // Check if the old _sqlx_migrations table exists
        let has_sqlx_migrations: bool = conn
            .query_row(
                "SELECT COUNT(*) > 0 FROM sqlite_master WHERE type='table' AND name='_sqlx_migrations'",
                [],
                |row| row.get(0),
            )
            .unwrap_or(false);

        if !has_sqlx_migrations {
            return Ok(());
        }

        // Check current user_version
        let current_version: i32 =
            conn.pragma_query_value(None, "user_version", |row| row.get(0))?;

        if current_version > 0 {
            // Already migrated to rusqlite_migration system
            return Ok(());
        }

        // Get the highest version from the old migrations table
        let old_version: i32 = conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM _sqlx_migrations WHERE success = 1",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        if old_version > 0 {
            info!(
                "Migrating from tauri-plugin-sql (version {}) to rusqlite_migration",
                old_version
            );

            // Set user_version to match the old migration state
            conn.pragma_update(None, "user_version", old_version)?;

            // Optionally drop the old migrations table (keeping it doesn't hurt)
            // conn.execute("DROP TABLE IF EXISTS _sqlx_migrations", [])?;

            info!(
                "Migration tracking converted: user_version set to {}",
                old_version
            );
        }

        Ok(())
    }

    fn get_connection(&self) -> Result<Connection> {
        Ok(Connection::open(&self.db_path)?)
    }

    fn map_history_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<HistoryEntry> {
        Ok(HistoryEntry {
            id: row.get("id")?,
            file_name: row.get("file_name")?,
            timestamp: row.get("timestamp")?,
            saved: row.get("saved")?,
            title: row.get("title")?,
            transcription_text: row.get("transcription_text")?,
            post_processed_text: row.get("post_processed_text")?,
            post_process_prompt: row.get("post_process_prompt")?,
            post_process_requested: row.get("post_process_requested")?,
            source_name: row.get("source_name")?,
            language: row.get("language")?,
            language_source: row
                .get::<_, Option<String>>("language_source")?
                .as_deref()
                .and_then(LanguageSource::parse),
            has_cues: row.get("has_cues")?,
            duration_ms: row.get("duration_ms")?,
            source_url: row.get("source_url")?,
            saved_path: row.get("saved_path")?,
            speaker_names: row
                .get::<_, Option<String>>("speaker_names")?
                .and_then(|json| serde_json::from_str(&json).ok())
                .unwrap_or_default(),
            name: row.get("name")?,
            model: row.get("model")?,
            revision: row.get("revision")?,
            has_previous: row.get("has_previous")?,
            document_head: row
                .get::<_, Option<String>>("document_head")?
                .and_then(|json| serde_json::from_str(&json).ok()),
            original_name: row.get("original_name")?,
        })
    }

    pub fn recordings_dir(&self) -> &std::path::Path {
        &self.recordings_dir
    }

    /// Save a new history entry to the database.
    /// The WAV file should already have been written to the recordings directory.
    pub fn save_entry(
        &self,
        file_name: String,
        transcription_text: String,
        post_process_requested: bool,
        post_processed_text: Option<String>,
        post_process_prompt: Option<String>,
        language: Option<LanguageDecision>,
    ) -> Result<HistoryEntry> {
        let decision = language.clone();
        let (language, language_source) = split_language(language);
        let duration_ms = recording_ms(&self.recordings_dir.join(&file_name));
        let mut entry = self.insert_entry(HistoryEntry {
            id: 0,
            file_name,
            timestamp: Utc::now().timestamp(),
            saved: false,
            title: String::new(),
            // Written below, so that it doesn't count as replacing a text.
            transcription_text: String::new(),
            post_processed_text: post_processed_text.clone(),
            post_process_prompt: post_process_prompt.clone(),
            post_process_requested,
            source_name: None,
            language,
            language_source,
            has_cues: false,
            duration_ms,
            source_url: None,
            saved_path: None,
            speaker_names: Vec::new(),
            name: None,
            model: None,
            revision: 0,
            has_previous: false,
            document_head: None,
            original_name: None,
        })?;

        if !transcription_text.is_empty() {
            let model = self
                .app_handle
                .try_state::<Arc<TranscriptionManager>>()
                .and_then(|tm| tm.dictation_model());
            entry = self.update_transcription(
                entry.id,
                transcription_text,
                post_processed_text,
                post_process_prompt,
                decision,
                None,
                model,
            )?;
        }

        self.cleanup_old_entries()?;

        Ok(entry)
    }

    /// Save the entry for a new microphone recording already at `file_name`.
    /// Unlike [`Self::save_entry`] it runs no retention: that is for
    /// dictations, and a new entry is neither counted nor removed by it.
    pub fn save_recording_entry(&self, file_name: String) -> Result<HistoryEntry> {
        let duration_ms = recording_ms(&self.recordings_dir.join(&file_name));
        self.insert_entry(Self::recording_entry(file_name, duration_ms))
    }

    /// Saved from the start: it has no source name, so retention would
    /// otherwise take it for a dictation.
    fn recording_entry(file_name: String, duration_ms: Option<i64>) -> HistoryEntry {
        HistoryEntry {
            saved: true,
            ..Self::unwritten_entry(file_name, duration_ms)
        }
    }

    /// An entry whose sound is at `file_name` and has no text yet.
    fn unwritten_entry(file_name: String, duration_ms: Option<i64>) -> HistoryEntry {
        HistoryEntry {
            id: 0,
            file_name,
            timestamp: Utc::now().timestamp(),
            saved: false,
            title: String::new(),
            transcription_text: String::new(),
            post_processed_text: None,
            post_process_prompt: None,
            post_process_requested: false,
            source_name: None,
            language: None,
            language_source: None,
            has_cues: false,
            duration_ms,
            source_url: None,
            saved_path: None,
            speaker_names: Vec::new(),
            name: None,
            model: None,
            revision: 0,
            has_previous: false,
            document_head: None,
            original_name: None,
        }
    }

    /// Save the entry for a file whose audio is already at `file_name`.
    /// Retention never removes it (only deleting it does); never
    /// post-processed.
    pub fn save_file_entry(
        &self,
        file_name: String,
        source_name: String,
        source_url: Option<String>,
        original_name: Option<String>,
    ) -> Result<HistoryEntry> {
        let duration_ms = recording_ms(&self.recordings_dir.join(&file_name));
        self.insert_entry(HistoryEntry {
            source_name: Some(source_name),
            source_url,
            original_name,
            ..Self::unwritten_entry(file_name, duration_ms)
        })
    }

    /// Insert `entry`, filling in its id and title, and announce it.
    fn insert_entry(&self, mut entry: HistoryEntry) -> Result<HistoryEntry> {
        entry.title = self.format_timestamp_title(entry.timestamp);

        let conn = self.get_connection()?;
        conn.execute(
            "INSERT INTO transcription_history (
                file_name,
                timestamp,
                saved,
                title,
                transcription_text,
                post_processed_text,
                post_process_prompt,
                post_process_requested,
                source_name,
                language,
                language_source,
                duration_ms,
                source_url,
                original_name
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![
                &entry.file_name,
                entry.timestamp,
                entry.saved,
                &entry.title,
                &entry.transcription_text,
                &entry.post_processed_text,
                &entry.post_process_prompt,
                entry.post_process_requested,
                &entry.source_name,
                &entry.language,
                entry.language_source.map(LanguageSource::as_str),
                entry.duration_ms,
                &entry.source_url,
                &entry.original_name,
            ],
        )?;
        entry.id = conn.last_insert_rowid();

        debug!("Saved history entry with id {}", entry.id);

        // Emit typed event for real-time frontend updates
        if let Err(e) = (HistoryUpdatePayload::Added {
            entry: entry.clone(),
        })
        .emit(&self.app_handle)
        {
            error!("Failed to emit history-updated event: {}", e);
        }

        Ok(entry)
    }

    /// Update an existing history entry with new transcription results (used by retry).
    /// A text it already had is kept as the previous one.
    #[allow(clippy::too_many_arguments)]
    pub fn update_transcription(
        &self,
        id: i64,
        transcription_text: String,
        post_processed_text: Option<String>,
        post_process_prompt: Option<String>,
        language: Option<LanguageDecision>,
        cues: Option<Cues>,
        model: Option<String>,
    ) -> Result<HistoryEntry> {
        let conn = self.get_connection()?;
        let entry = Self::update_transcription_with_conn(
            &conn,
            id,
            transcription_text,
            post_processed_text,
            post_process_prompt,
            language,
            cues,
            model,
        )?;

        debug!("Updated transcription for history entry {}", id);

        if let Err(e) = (HistoryUpdatePayload::Updated {
            entry: entry.clone(),
        })
        .emit(&self.app_handle)
        {
            error!("Failed to emit history-updated event: {}", e);
        }

        Ok(entry)
    }

    #[allow(clippy::too_many_arguments)]
    fn update_transcription_with_conn(
        conn: &Connection,
        id: i64,
        transcription_text: String,
        post_processed_text: Option<String>,
        post_process_prompt: Option<String>,
        language: Option<LanguageDecision>,
        cues: Option<Cues>,
        model: Option<String>,
    ) -> Result<HistoryEntry> {
        let (language, language_source) = split_language(language);
        let voices = cues.as_ref().map_or(0, speaker_count);
        let tx = immediate(conn)?;
        let former = Self::current_text_with_conn(&tx, id)?;
        let former = (!former.text.is_empty())
            .then(|| serde_json::to_string(&former))
            .transpose()?;
        let names = Self::names_for(&tx, id, voices)?;
        let cues = cues.map(|cues| serde_json::to_string(&cues)).transpose()?;
        tx.execute(
            "UPDATE transcription_history
             SET transcription_text = ?1,
                 post_processed_text = ?2,
                 post_process_prompt = ?3,
                 language = ?4,
                 language_source = ?5,
                 cues = ?6,
                 speaker_names = ?8,
                 model = ?9,
                 previous = COALESCE(?10, previous),
                 suggestions = NULL,
                 revision = COALESCE(revision, 0) + 1
             WHERE id = ?7",
            params![
                transcription_text,
                post_processed_text,
                post_process_prompt,
                language,
                language_source.map(LanguageSource::as_str),
                cues,
                id,
                names,
                model,
                former
            ],
        )?;
        tx.commit()?;

        Self::entry_with_conn(conn, id)?.ok_or_else(|| anyhow!("History entry {id} not found"))
    }

    /// What a new transcription or a restore replaces.
    fn current_text_with_conn(conn: &Connection, id: i64) -> Result<PreviousText> {
        let mut current = conn
            .query_row(
                "SELECT transcription_text, post_processed_text, post_process_prompt, model,
                        language, language_source
                 FROM transcription_history WHERE id = ?1",
                [id],
                |row| {
                    Ok(PreviousText {
                        text: row.get(0)?,
                        post_processed_text: row.get(1)?,
                        post_process_prompt: row.get(2)?,
                        model: row.get(3)?,
                        language: row.get(4)?,
                        language_source: row.get(5)?,
                        cues: None,
                        speaker_names: Vec::new(),
                    })
                },
            )
            .optional()?
            .ok_or_else(|| anyhow!("History entry {id} not found"))?;
        current.cues = Self::get_cues_with_conn(conn, id)?;
        current.speaker_names = Self::speaker_names_with_conn(conn, id)?;
        Ok(current)
    }

    fn entry_with_conn(conn: &Connection, id: i64) -> Result<Option<HistoryEntry>> {
        Ok(conn
            .query_row(
                &format!("SELECT {ENTRY_COLUMNS} FROM transcription_history WHERE id = ?1"),
                [id],
                Self::map_history_entry,
            )
            .optional()?)
    }

    /// The names column for `voices` voices: the stored names if there are
    /// that many, else blanks, and NULL without voices.
    fn names_for(conn: &Connection, id: i64, voices: usize) -> Result<Option<String>> {
        if voices == 0 {
            return Ok(None);
        }
        let mut names = Self::speaker_names_with_conn(conn, id)?;
        if names.len() != voices {
            names = vec![String::new(); voices];
        }
        Ok(Some(serde_json::to_string(&names)?))
    }

    fn speaker_names_with_conn(conn: &Connection, id: i64) -> Result<Vec<String>> {
        let json: Option<String> = conn
            .query_row(
                "SELECT speaker_names FROM transcription_history WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        Ok(json
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default())
    }

    /// Stores separated cues, unless the entry's cues are no longer `before`
    /// (transcribed again meanwhile); `false` then.
    pub fn save_speakers(&self, id: i64, before: &Cues, after: &Cues) -> Result<bool> {
        let conn = self.get_connection()?;
        if !Self::save_speakers_with_conn(&conn, id, before, after)? {
            return Ok(false);
        }
        self.announce_update(&conn, id)?;
        Ok(true)
    }

    fn save_speakers_with_conn(
        conn: &Connection,
        id: i64,
        before: &Cues,
        after: &Cues,
    ) -> Result<bool> {
        let tx = immediate(conn)?;
        if Self::get_cues_with_conn(&tx, id)?.as_ref() != Some(before) {
            return Ok(false);
        }
        let names = Self::names_for(&tx, id, speaker_count(after))?;
        tx.execute(
            "UPDATE transcription_history
             SET cues = ?1, speaker_names = ?2, revision = COALESCE(revision, 0) + 1
             WHERE id = ?3",
            params![serde_json::to_string(after)?, names, id],
        )?;
        tx.commit()?;
        Ok(true)
    }

    pub fn rename_speaker(&self, id: i64, speaker: u8, name: String) -> Result<()> {
        let conn = self.get_connection()?;
        Self::rename_speaker_with_conn(&conn, id, speaker, name)?;
        self.announce_update(&conn, id)
    }

    fn rename_speaker_with_conn(
        conn: &Connection,
        id: i64,
        speaker: u8,
        name: String,
    ) -> Result<()> {
        let tx = immediate(conn)?;
        let mut names = Self::speaker_names_with_conn(&tx, id)?;
        *names
            .get_mut(usize::from(speaker))
            .ok_or_else(|| anyhow!("History entry {id} has no speaker {speaker}"))? = name;
        tx.execute(
            "UPDATE transcription_history
             SET speaker_names = ?1, revision = COALESCE(revision, 0) + 1
             WHERE id = ?2",
            params![serde_json::to_string(&names)?, id],
        )?;
        tx.commit()?;
        Ok(())
    }

    fn announce_update(&self, conn: &Connection, id: i64) -> Result<()> {
        let entry = Self::entry_with_conn(conn, id)?;
        // Deleted meanwhile: nothing to announce.
        if let Some(entry) = entry {
            if let Err(e) = (HistoryUpdatePayload::Updated { entry }).emit(&self.app_handle) {
                error!("Failed to emit history-updated event: {}", e);
            }
        }
        Ok(())
    }

    /// Remembers where the entry's transcript was last saved to.
    pub fn set_saved_path(&self, id: i64, path: &str) -> Result<()> {
        let conn = self.get_connection()?;
        conn.execute(
            "UPDATE transcription_history SET saved_path = ?1 WHERE id = ?2",
            params![path, id],
        )?;
        self.announce_update(&conn, id)
    }

    /// The timings of an entry's transcript; `None` if it has none, the entry
    /// is gone, or what is stored cannot be read.
    pub fn get_cues(&self, id: i64) -> Result<Option<Cues>> {
        Self::get_cues_with_conn(&self.get_connection()?, id)
    }

    fn get_cues_with_conn(conn: &Connection, id: i64) -> Result<Option<Cues>> {
        let json: Option<String> = conn
            .query_row(
                "SELECT cues FROM transcription_history WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        Ok(json.and_then(|json| {
            serde_json::from_str(&json)
                .inspect_err(|e| warn!("Unreadable cues on history entry {id}: {e}"))
                .ok()
        }))
    }

    pub fn cleanup_old_entries(&self) -> Result<()> {
        let retention_period = crate::settings::get_recording_retention_period(&self.app_handle);

        match retention_period {
            crate::settings::RecordingRetentionPeriod::Never => {
                // Don't delete anything
                Ok(())
            }
            crate::settings::RecordingRetentionPeriod::PreserveLimit => {
                // Use the old count-based logic with history_limit
                let limit = crate::settings::get_history_limit(&self.app_handle);
                self.cleanup_by_count(limit)
            }
            _ => {
                // Use time-based logic
                self.cleanup_by_time(retention_period)
            }
        }
    }

    fn delete_entries_and_files(&self, entries: &[(i64, String, Option<String>)]) -> Result<usize> {
        if entries.is_empty() {
            return Ok(0);
        }

        let conn = self.get_connection()?;
        let mut deleted_count = 0;

        for (id, file_name, original_name) in entries {
            // Delete database entry
            conn.execute(
                "DELETE FROM transcription_history WHERE id = ?1",
                params![id],
            )?;

            match remove_sound(&self.recordings_dir, file_name, original_name.as_deref()) {
                Err(e) => error!("Failed to delete the sound of {}: {}", file_name, e),
                Ok(()) => {
                    debug!("Deleted old sound: {}", file_name);
                    deleted_count += 1;
                }
            }
        }

        Ok(deleted_count)
    }

    fn cleanup_by_count(&self, limit: usize) -> Result<()> {
        let conn = self.get_connection()?;

        // Unsaved dictations, newest first. Transcribed files are only ever
        // deleted explicitly, and don't count toward the limit.
        let mut stmt = conn.prepare(
            "SELECT id, file_name, original_name FROM transcription_history WHERE saved = 0 AND source_name IS NULL ORDER BY timestamp DESC"
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get("id")?,
                row.get("file_name")?,
                row.get("original_name")?,
            ))
        })?;

        let mut entries = Vec::new();
        for row in rows {
            entries.push(row?);
        }

        if entries.len() > limit {
            let entries_to_delete = &entries[limit..];
            let deleted_count = self.delete_entries_and_files(entries_to_delete)?;

            if deleted_count > 0 {
                debug!("Cleaned up {} old history entries by count", deleted_count);
            }
        }

        Ok(())
    }

    fn cleanup_by_time(
        &self,
        retention_period: crate::settings::RecordingRetentionPeriod,
    ) -> Result<()> {
        let conn = self.get_connection()?;

        // Calculate cutoff timestamp (current time minus retention period)
        let now = Utc::now().timestamp();
        let cutoff_timestamp = match retention_period {
            crate::settings::RecordingRetentionPeriod::Days3 => now - (3 * 24 * 60 * 60), // 3 days in seconds
            crate::settings::RecordingRetentionPeriod::Weeks2 => now - (2 * 7 * 24 * 60 * 60), // 2 weeks in seconds
            crate::settings::RecordingRetentionPeriod::Months3 => now - (3 * 30 * 24 * 60 * 60), // 3 months in seconds (approximate)
            _ => unreachable!("Should not reach here"),
        };

        // Unsaved dictations older than the cutoff; transcribed files are only
        // ever deleted explicitly.
        let mut stmt = conn.prepare(
            "SELECT id, file_name, original_name FROM transcription_history WHERE saved = 0 AND source_name IS NULL AND timestamp < ?1",
        )?;

        let rows = stmt.query_map(params![cutoff_timestamp], |row| {
            Ok((
                row.get("id")?,
                row.get("file_name")?,
                row.get("original_name")?,
            ))
        })?;

        let mut entries_to_delete = Vec::new();
        for row in rows {
            entries_to_delete.push(row?);
        }

        let deleted_count = self.delete_entries_and_files(&entries_to_delete)?;

        if deleted_count > 0 {
            debug!(
                "Cleaned up {} old history entries based on retention period",
                deleted_count
            );
        }

        Ok(())
    }

    pub async fn get_history_entries(
        &self,
        cursor: Option<i64>,
        limit: Option<usize>,
    ) -> Result<PaginatedHistory> {
        let conn = self.get_connection()?;
        let limit = limit.map(|l| l.min(100));

        let mut entries: Vec<HistoryEntry> = match (cursor, limit) {
            (Some(cursor_id), Some(lim)) => {
                let fetch_count = (lim + 1) as i64;
                let mut stmt = conn.prepare(&format!(
                    "SELECT {ENTRY_COLUMNS}
                     FROM transcription_history
                     WHERE id < ?1
                     ORDER BY id DESC
                     LIMIT ?2"
                ))?;
                let result = stmt
                    .query_map(params![cursor_id, fetch_count], Self::map_history_entry)?
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                result
            }
            (None, Some(lim)) => {
                let fetch_count = (lim + 1) as i64;
                let mut stmt = conn.prepare(&format!(
                    "SELECT {ENTRY_COLUMNS}
                     FROM transcription_history
                     ORDER BY id DESC
                     LIMIT ?1"
                ))?;
                let result = stmt
                    .query_map(params![fetch_count], Self::map_history_entry)?
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                result
            }
            (_, None) => {
                let mut stmt = conn.prepare(&format!(
                    "SELECT {ENTRY_COLUMNS}
                     FROM transcription_history
                     ORDER BY id DESC"
                ))?;
                let result = stmt
                    .query_map([], Self::map_history_entry)?
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                result
            }
        };

        let has_more = limit.is_some_and(|lim| entries.len() > lim);
        if has_more {
            entries.pop();
        }

        Ok(PaginatedHistory { entries, has_more })
    }

    #[cfg(test)]
    fn get_latest_entry_with_conn(conn: &Connection) -> Result<Option<HistoryEntry>> {
        let mut stmt = conn.prepare(&format!(
            "SELECT {ENTRY_COLUMNS}
             FROM transcription_history
             ORDER BY timestamp DESC
             LIMIT 1"
        ))?;

        let entry = stmt.query_row([], Self::map_history_entry).optional()?;
        Ok(entry)
    }

    /// Get the latest dictation with non-empty transcription text. Files and
    /// new microphone entries are left out: their long transcript is never the
    /// "last transcript".
    pub fn get_latest_completed_entry(&self) -> Result<Option<HistoryEntry>> {
        let conn = self.get_connection()?;
        Self::get_latest_completed_entry_with_conn(&conn)
    }

    fn get_latest_completed_entry_with_conn(conn: &Connection) -> Result<Option<HistoryEntry>> {
        let mut stmt = conn.prepare(&format!(
            "SELECT {ENTRY_COLUMNS}
             FROM transcription_history
             WHERE transcription_text != '' AND source_name IS NULL
               AND file_name NOT LIKE 'handy-file-%'
             ORDER BY timestamp DESC
             LIMIT 1"
        ))?;

        let entry = stmt.query_row([], Self::map_history_entry).optional()?;
        Ok(entry)
    }

    pub async fn toggle_saved_status(&self, id: i64) -> Result<()> {
        let conn = self.get_connection()?;

        // Get current saved status
        let current_saved: bool = conn.query_row(
            "SELECT saved FROM transcription_history WHERE id = ?1",
            params![id],
            |row| row.get("saved"),
        )?;

        let new_saved = !current_saved;

        conn.execute(
            "UPDATE transcription_history SET saved = ?1 WHERE id = ?2",
            params![new_saved, id],
        )?;

        debug!("Toggled saved status for entry {}: {}", id, new_saved);

        // Emit history updated event
        if let Err(e) = (HistoryUpdatePayload::Toggled { id }).emit(&self.app_handle) {
            error!("Failed to emit history-updated event: {}", e);
        }

        Ok(())
    }

    pub fn get_audio_file_path(&self, file_name: &str) -> PathBuf {
        self.recordings_dir.join(file_name)
    }

    pub async fn get_entry_by_id(&self, id: i64) -> Result<Option<HistoryEntry>> {
        let conn = self.get_connection()?;
        let mut stmt = conn.prepare(&format!(
            "SELECT {ENTRY_COLUMNS}
             FROM transcription_history
             WHERE id = ?1"
        ))?;

        let entry = stmt.query_row([id], Self::map_history_entry).optional()?;

        Ok(entry)
    }

    pub async fn delete_entry(&self, id: i64) -> Result<()> {
        let conn = self.get_connection()?;

        // Get the entry to find the file names
        if let Some(entry) = self.get_entry_by_id(id).await? {
            // The entry goes even if its sound cannot.
            let original = entry.original_name.as_deref();
            if let Err(e) = remove_sound(&self.recordings_dir, &entry.file_name, original) {
                error!("Failed to delete audio file {}: {}", entry.file_name, e);
            }
        }

        // Delete from database
        conn.execute(
            "DELETE FROM transcription_history WHERE id = ?1",
            params![id],
        )?;

        debug!("Deleted history entry with id: {}", id);

        // Emit history updated event
        if let Err(e) = (HistoryUpdatePayload::Deleted { id }).emit(&self.app_handle) {
            error!("Failed to emit history-updated event: {}", e);
        }

        Ok(())
    }

    /// Frees the space of a recording. Its text stays.
    pub async fn delete_audio(&self, id: i64) -> Result<()> {
        let entry = self
            .get_entry_by_id(id)
            .await?
            .ok_or_else(|| anyhow!("History entry {id} not found"))?;
        let original = entry.original_name.as_deref();
        remove_sound(&self.recordings_dir, &entry.file_name, original)?;
        Ok(())
    }

    /// Bytes that all recordings take up.
    pub fn recordings_size(&self) -> Result<u64> {
        size_of_files(&self.recordings_dir)
    }

    fn format_timestamp_title(&self, timestamp: i64) -> String {
        if let Some(utc_datetime) = DateTime::from_timestamp(timestamp, 0) {
            // Convert UTC to local timezone
            let local_datetime = utc_datetime.with_timezone(&Local);
            local_datetime.format("%B %e, %Y - %l:%M%p").to_string()
        } else {
            format!("Recording {}", timestamp)
        }
    }
}

/// Length of a recording (16 kHz, so 16 samples a millisecond); `None` if it
/// cannot be read.
fn recording_ms(path: &std::path::Path) -> Option<i64> {
    let reader = hound::WavReader::open(path).ok()?;
    Some(i64::from(reader.duration()) / 16)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript_cues::{Cue, CueKind};
    use rusqlite::{params, Connection};

    #[test]
    fn size_counts_files_but_not_folders() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(size_of_files(dir.path()).unwrap(), 0);
        fs::write(dir.path().join("a.wav"), [0; 300]).unwrap();
        fs::write(dir.path().join("b.wav"), [0; 21]).unwrap();
        fs::create_dir(dir.path().join("c")).unwrap();
        fs::write(dir.path().join("c/d.wav"), [0; 5]).unwrap();
        assert_eq!(size_of_files(dir.path()).unwrap(), 321);
    }

    fn setup_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("open in-memory db");
        conn.execute_batch(
            "CREATE TABLE transcription_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_name TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                saved BOOLEAN NOT NULL DEFAULT 0,
                title TEXT NOT NULL,
                transcription_text TEXT NOT NULL,
                post_processed_text TEXT,
                post_process_prompt TEXT,
                post_process_requested BOOLEAN NOT NULL DEFAULT 0,
                source_name TEXT,
                language TEXT,
                language_source TEXT,
                cues TEXT,
                duration_ms INTEGER,
                source_url TEXT,
                saved_path TEXT,
                speaker_names TEXT,
                name TEXT,
                model TEXT,
                revision INTEGER,
                previous TEXT,
                document_head TEXT,
                original_name TEXT,
                suggestions TEXT,
                decisions TEXT
            );",
        )
        .expect("create transcription_history table");
        conn
    }

    fn insert_entry(conn: &Connection, timestamp: i64, text: &str, post_processed: Option<&str>) {
        conn.execute(
            "INSERT INTO transcription_history (
                file_name,
                timestamp,
                saved,
                title,
                transcription_text,
                post_processed_text,
                post_process_prompt,
                post_process_requested
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                format!("handy-{}.wav", timestamp),
                timestamp,
                false,
                format!("Recording {}", timestamp),
                text,
                post_processed,
                Option::<String>::None,
                false,
            ],
        )
        .expect("insert history entry");
    }

    fn user_version(conn: &Connection) -> i32 {
        conn.pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("read user_version")
    }

    #[test]
    fn migrating_adds_columns_without_raising_the_version() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        HistoryManager::apply_migrations(&mut conn).expect("migrate");
        for (column, _) in ADDED_COLUMNS {
            assert!(HistoryManager::has_column(&conn, column).expect("read table info"));
        }
        assert_eq!(user_version(&conn), MIGRATIONS.len() as i32);

        // Opening it again changes nothing.
        HistoryManager::apply_migrations(&mut conn).expect("migrate again");
        assert_eq!(user_version(&conn), MIGRATIONS.len() as i32);
    }

    #[test]
    fn a_database_from_a_newer_handy_still_opens() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        HistoryManager::apply_migrations(&mut conn).expect("migrate");
        conn.execute(
            "ALTER TABLE transcription_history ADD COLUMN from_the_future TEXT",
            [],
        )
        .expect("add newer column");
        conn.pragma_update(None, "user_version", MIGRATIONS.len() as i32 + 3)
            .expect("set newer version");

        HistoryManager::apply_migrations(&mut conn).expect("open newer database");
        insert_entry(&conn, 100, "still works", None);
        let entry = HistoryManager::get_latest_entry_with_conn(&conn)
            .expect("fetch latest entry")
            .expect("entry exists");
        assert_eq!(entry.transcription_text, "still works");
    }

    #[test]
    fn reads_the_language_and_ignores_an_unknown_source() {
        let conn = setup_conn();
        let latest = |source: &str| {
            conn.execute(
                "INSERT INTO transcription_history (file_name, timestamp, title, transcription_text, language, language_source)
                 VALUES ('a.wav', (SELECT COUNT(*) FROM transcription_history), 'a', 'hallo', 'de', ?1)",
                [source],
            )
            .expect("insert entry");
            HistoryManager::get_latest_entry_with_conn(&conn)
                .unwrap()
                .unwrap()
        };
        let entry = latest("detected");
        assert_eq!(entry.language.as_deref(), Some("de"));
        assert_eq!(entry.language_source, Some(LanguageSource::Detected));
        assert_eq!(latest("from_the_future").language_source, None);
    }

    #[test]
    fn get_latest_entry_returns_none_when_empty() {
        let conn = setup_conn();
        let entry = HistoryManager::get_latest_entry_with_conn(&conn).expect("fetch latest entry");
        assert!(entry.is_none());
    }

    #[test]
    fn get_latest_entry_returns_newest_entry() {
        let conn = setup_conn();
        insert_entry(&conn, 100, "first", None);
        insert_entry(&conn, 200, "second", Some("processed"));

        let entry = HistoryManager::get_latest_entry_with_conn(&conn)
            .expect("fetch latest entry")
            .expect("entry exists");

        assert_eq!(entry.timestamp, 200);
        assert_eq!(entry.transcription_text, "second");
        assert_eq!(entry.post_processed_text.as_deref(), Some("processed"));
    }

    #[test]
    fn get_latest_completed_entry_skips_empty_entries() {
        let conn = setup_conn();
        insert_entry(&conn, 100, "completed", None);
        insert_entry(&conn, 200, "", None);

        let entry = HistoryManager::get_latest_completed_entry_with_conn(&conn)
            .expect("fetch latest completed entry")
            .expect("completed entry exists");

        assert_eq!(entry.timestamp, 100);
        assert_eq!(entry.transcription_text, "completed");
    }

    #[test]
    fn a_new_recording_is_saved_from_the_start() {
        let entry = HistoryManager::recording_entry("handy-file-1.wav".to_string(), Some(2000));
        // Retention counts and removes only unsaved entries without a source.
        assert!(entry.saved);
        assert_eq!(entry.source_name, None);
        assert_eq!(entry.duration_ms, Some(2000));
    }

    #[test]
    fn get_latest_completed_entry_skips_files() {
        let conn = setup_conn();
        insert_entry(&conn, 100, "dictated", None);
        conn.execute(
            "INSERT INTO transcription_history (file_name, timestamp, saved, title, transcription_text, source_name)
             VALUES ('handy-file-1.wav', 200, 1, 'file', 'from a file', 'talk.mp3')",
            [],
        )
        .expect("insert file entry");
        // A new microphone entry has no source name, only its file name.
        conn.execute(
            "INSERT INTO transcription_history (file_name, timestamp, saved, title, transcription_text)
             VALUES ('handy-file-2.wav', 300, 1, 'interview', 'a whole interview')",
            [],
        )
        .expect("insert recorded entry");

        let entry = HistoryManager::get_latest_completed_entry_with_conn(&conn)
            .expect("fetch latest completed entry")
            .expect("completed entry exists");

        assert_eq!(entry.transcription_text, "dictated");
    }

    fn retranscribe(conn: &Connection, cues: Option<Cues>) -> HistoryEntry {
        HistoryManager::update_transcription_with_conn(
            conn,
            1,
            "new".to_string(),
            None,
            None,
            None,
            cues,
            None,
        )
        .expect("update transcription")
    }

    fn some_cues() -> Cues {
        Cues {
            kind: CueKind::Word,
            items: vec![Cue {
                start_ms: 10,
                end_ms: 250,
                text: "hallo".to_string(),
                speaker: None,
                mark: None,
            }],
            pauses: None,
            notes: Vec::new(),
        }
    }

    fn get_cues(conn: &Connection) -> Option<Cues> {
        HistoryManager::get_cues_with_conn(conn, 1).expect("read cues")
    }

    #[test]
    fn cues_round_trip_and_are_cleared_by_a_new_transcription() {
        let conn = setup_conn();
        insert_entry(&conn, 100, "old", None);
        assert_eq!(get_cues(&conn), None);

        assert!(retranscribe(&conn, Some(some_cues())).has_cues);
        assert_eq!(get_cues(&conn), Some(some_cues()));

        assert!(!retranscribe(&conn, None).has_cues);
        assert_eq!(get_cues(&conn), None);
    }

    #[test]
    fn broken_or_missing_cues_read_as_none() {
        let conn = setup_conn();
        assert_eq!(get_cues(&conn), None);
        insert_entry(&conn, 100, "old", None);
        conn.execute("UPDATE transcription_history SET cues = '{broken'", [])
            .expect("store broken cues");
        assert_eq!(get_cues(&conn), None);
    }

    #[test]
    fn a_database_without_the_cues_column_opens_with_its_entries() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        HistoryManager::apply_migrations(&mut conn).expect("migrate");
        conn.execute("ALTER TABLE transcription_history DROP COLUMN cues", [])
            .expect("drop cues column");
        insert_entry(&conn, 100, "from before", None);

        HistoryManager::apply_migrations(&mut conn).expect("open old database");
        let entry = HistoryManager::get_latest_entry_with_conn(&conn)
            .expect("fetch latest entry")
            .expect("entry exists");
        assert_eq!(entry.transcription_text, "from before");
        assert!(!entry.has_cues);
        assert_eq!(get_cues(&conn), None);
    }

    #[test]
    fn entries_from_before_have_no_duration_link_or_saved_file() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        HistoryManager::apply_migrations(&mut conn).expect("migrate");
        for column in ["duration_ms", "source_url", "saved_path"] {
            conn.execute(
                &format!("ALTER TABLE transcription_history DROP COLUMN {column}"),
                [],
            )
            .expect("drop column");
        }
        insert_entry(&conn, 100, "from before", None);
        HistoryManager::apply_migrations(&mut conn).expect("open old database");

        let latest = || {
            HistoryManager::get_latest_entry_with_conn(&conn)
                .expect("fetch latest entry")
                .expect("entry exists")
        };
        let entry = latest();
        assert_eq!(
            (entry.duration_ms, entry.source_url, entry.saved_path),
            (None, None, None)
        );
        conn.execute(
            "UPDATE transcription_history SET duration_ms = 1500, source_url = 'u', saved_path = 'p'",
            [],
        )
        .expect("fill columns");
        let entry = latest();
        assert_eq!(entry.duration_ms, Some(1500));
        assert_eq!(entry.source_url.as_deref(), Some("u"));
        assert_eq!(entry.saved_path.as_deref(), Some("p"));
    }

    #[test]
    fn deleting_the_sound_takes_the_original_along() {
        let dir = tempfile::tempdir().expect("temp dir");
        let write = |name: &str| fs::write(dir.path().join(name), "x").expect("write");
        let left = || fs::read_dir(dir.path()).expect("read").count();
        for name in ["a.wav", "a.original.m4a", "other.wav"] {
            write(name);
        }
        remove_sound(dir.path(), "a.wav", Some("a.original.m4a")).expect("remove");
        assert_eq!(left(), 1);
        // Already gone, one or both, is as good as removed.
        write("b.original.mp3");
        remove_sound(dir.path(), "b.wav", Some("b.original.mp3")).expect("remove");
        remove_sound(dir.path(), "b.wav", None).expect("remove");
        assert_eq!(left(), 1);
    }

    #[test]
    fn the_original_is_remembered_and_older_entries_have_none() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        HistoryManager::apply_migrations(&mut conn).expect("migrate");
        conn.execute(
            "ALTER TABLE transcription_history DROP COLUMN original_name",
            [],
        )
        .expect("drop column");
        insert_entry(&conn, 100, "from before", None);
        HistoryManager::apply_migrations(&mut conn).expect("open old database");

        let latest = || {
            HistoryManager::get_latest_entry_with_conn(&conn)
                .expect("fetch latest entry")
                .expect("entry exists")
        };
        assert_eq!(latest().original_name, None);
        conn.execute(
            "UPDATE transcription_history SET original_name = 'a.original.m4a'",
            [],
        )
        .expect("fill column");
        assert_eq!(latest().original_name.as_deref(), Some("a.original.m4a"));
    }

    #[test]
    fn a_recording_lasts_one_millisecond_per_16_samples() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("a.wav");
        crate::audio_toolkit::save_wav_file(&path, &vec![0.0; 24_000]).expect("write wav");
        assert_eq!(recording_ms(&path), Some(1500));
        assert_eq!(recording_ms(&dir.path().join("gone.wav")), None);
    }

    #[test]
    fn speaker_names_stay_while_the_number_of_voices_does() {
        let conn = setup_conn();
        insert_entry(&conn, 100, "text", None);
        let voices = |count: u8| {
            let mut cues = some_cues();
            let first = cues.items[0].clone();
            cues.items = (0..count)
                .map(|speaker| Cue {
                    speaker: Some(speaker),
                    ..first.clone()
                })
                .collect();
            Some(cues)
        };
        assert_eq!(retranscribe(&conn, voices(2)).speaker_names, ["", ""]);
        conn.execute(
            r#"UPDATE transcription_history SET speaker_names = '["Eva",""]'"#,
            [],
        )
        .expect("name a speaker");
        assert_eq!(retranscribe(&conn, voices(2)).speaker_names, ["Eva", ""]);
        assert_eq!(retranscribe(&conn, voices(3)).speaker_names, ["", "", ""]);
        assert!(retranscribe(&conn, Some(some_cues()))
            .speaker_names
            .is_empty());
    }

    #[test]
    fn a_database_without_speaker_names_opens_and_old_cues_still_read() {
        let mut conn = Connection::open_in_memory().expect("open in-memory db");
        HistoryManager::apply_migrations(&mut conn).expect("migrate");
        conn.execute(
            "ALTER TABLE transcription_history DROP COLUMN speaker_names",
            [],
        )
        .expect("drop column");
        insert_entry(&conn, 100, "text", None);
        conn.execute(
            r#"UPDATE transcription_history
               SET cues = '{"kind":"word","items":[{"start_ms":0,"end_ms":1,"text":"a"}]}'"#,
            [],
        )
        .expect("store old cues");

        HistoryManager::apply_migrations(&mut conn).expect("migrate");

        let entry = HistoryManager::get_latest_entry_with_conn(&conn)
            .expect("read entry")
            .expect("entry exists");
        assert!(entry.speaker_names.is_empty());
        assert_eq!(get_cues(&conn).expect("cues").items[0].speaker, None);
    }
}
