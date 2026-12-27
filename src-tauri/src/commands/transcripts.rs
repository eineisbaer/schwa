//! Changing finished transcripts and finding something in them.

use crate::managers::history::{HistoryManager, SearchHit};
use crate::review::{Decisions, Review};
use crate::settings::TranscriptStyle;
use crate::speakers::clean_name;
use crate::transcript_cues::{Cues, Pause};
use crate::transcript_export::DocumentHead;
use std::sync::Arc;
use tauri::{AppHandle, State};

#[tauri::command]
#[specta::specta]
pub async fn rename_history_entry(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    name: String,
) -> Result<(), String> {
    history_manager
        .rename_entry(id, &name)
        .map_err(|e| e.to_string())
}

/// Keeps what was typed on top of the "Uni" document, for this export and the
/// next.
#[tauri::command]
#[specta::specta]
pub async fn save_document_head(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    head: DocumentHead,
) -> Result<(), String> {
    history_manager
        .save_document_head(id, &head)
        .map_err(|e| e.to_string())
}

/// Stores edited words, speakers and notes; returns the new revision.
#[tauri::command]
#[specta::specta]
pub async fn save_history_cues(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    revision: u32,
    cues: Cues,
    speaker_names: Vec<String>,
) -> Result<u32, String> {
    let speaker_names = speaker_names.iter().map(|name| clean_name(name)).collect();
    history_manager
        .save_cues(id, revision, cues, speaker_names)
        .map_err(|e| e.to_string())
}

/// Stores the edited text of an entry without times; returns the new revision.
#[tauri::command]
#[specta::specta]
pub async fn save_history_text(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    revision: u32,
    text: String,
) -> Result<u32, String> {
    history_manager
        .save_text(id, revision, text)
        .map_err(|e| e.to_string())
}

/// Swaps the text with the one from before the last new transcription.
#[tauri::command]
#[specta::specta]
pub async fn restore_previous_text(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
) -> Result<(), String> {
    history_manager
        .restore_previous(id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn get_previous_cues(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
) -> Result<Option<Cues>, String> {
    history_manager
        .get_previous_cues(id)
        .map_err(|e| e.to_string())
}

/// Measures the pauses of an entry that has none stored yet.
#[tauri::command]
#[specta::specta]
pub async fn measure_pauses(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
) -> Result<Vec<Pause>, String> {
    let history = Arc::clone(&history_manager);
    tauri::async_runtime::spawn_blocking(move || crate::pauses::measure_entry(&history, id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// The places worth a look in entry `id`, and what was decided about them.
#[tauri::command]
#[specta::specta]
pub async fn get_review(app: AppHandle, id: i64) -> Result<Review, String> {
    tauri::async_runtime::spawn_blocking(move || crate::review::look(&app, id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Keeps what was rejected and where going through stopped.
#[tauri::command]
#[specta::specta]
pub async fn save_review_decisions(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    decisions: Decisions,
) -> Result<(), String> {
    history_manager
        .save_decisions(id, &decisions)
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub async fn search_transcripts(
    history_manager: State<'_, Arc<HistoryManager>>,
    query: String,
) -> Result<Vec<SearchHit>, String> {
    let history = Arc::clone(&history_manager);
    tauri::async_runtime::spawn_blocking(move || history.search(&query))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Applies to reading, copying and exporting alike.
#[tauri::command]
#[specta::specta]
pub fn change_transcript_style_setting(
    app: AppHandle,
    style: TranscriptStyle,
) -> Result<(), String> {
    let mut settings = crate::settings::get_settings(&app);
    settings.transcript_style = style;
    crate::settings::write_settings(&app, settings);
    Ok(())
}
