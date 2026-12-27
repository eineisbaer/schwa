use crate::managers::history::HistoryManager;
use crate::managers::model::{ModelManager, SPEAKER_MODEL_ID};
use crate::managers::transcription_jobs::TranscriptionJobManager;
use crate::speakers::clean_name;
use log::error;
use serde::Serialize;
use specta::Type;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[derive(Clone, Debug, Serialize, Type)]
pub struct SpeakerModel {
    pub downloaded: bool,
    pub size_mb: f64,
}

#[tauri::command]
#[specta::specta]
pub fn change_separate_speakers_setting(app: AppHandle, enabled: bool) -> Result<(), String> {
    let mut settings = crate::settings::get_settings(&app);
    settings.separate_speakers = enabled;
    crate::settings::write_settings(&app, settings);
    Ok(())
}

/// Separates the voices of an entry from its recording, without transcribing
/// it again.
#[tauri::command]
#[specta::specta]
pub async fn separate_speakers(
    history_manager: State<'_, Arc<HistoryManager>>,
    model_manager: State<'_, Arc<ModelManager>>,
    jobs: State<'_, Arc<TranscriptionJobManager>>,
    id: i64,
) -> Result<(), String> {
    let history = Arc::clone(&history_manager);
    let models = Arc::clone(&model_manager);
    let jobs = Arc::clone(&jobs);
    tauri::async_runtime::spawn_blocking(move || {
        crate::speakers::separate_entry(&history, &models, &jobs, id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub fn rename_speaker(
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
    speaker: u8,
    name: String,
) -> Result<(), String> {
    history_manager
        .rename_speaker(id, speaker, clean_name(&name))
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub fn get_speaker_model(model_manager: State<'_, Arc<ModelManager>>) -> SpeakerModel {
    let bytes = ModelManager::speaker_model().map_or(0, |model| model.size_bytes);
    SpeakerModel {
        downloaded: model_manager.speaker_model_path().is_some(),
        size_mb: bytes as f64 / (1024.0 * 1024.0),
    }
}

/// Progress, completion, cancellation and failure use the model download
/// events under `SPEAKER_MODEL_ID`.
#[tauri::command]
#[specta::specta]
pub async fn download_speaker_model(
    app_handle: AppHandle,
    model_manager: State<'_, Arc<ModelManager>>,
) -> Result<(), String> {
    let result = model_manager
        .download_speaker_model()
        .await
        .map_err(|e| e.to_string());
    if let Err(ref error) = result {
        error!("Speaker model download failed: {}", error);
        let _ = app_handle.emit(
            "model-download-failed",
            serde_json::json!({ "model_id": SPEAKER_MODEL_ID, "error": error }),
        );
    }
    result
}

#[tauri::command]
#[specta::specta]
pub fn delete_speaker_model(model_manager: State<'_, Arc<ModelManager>>) -> Result<(), String> {
    model_manager
        .delete_speaker_model()
        .map_err(|e| e.to_string())
}
