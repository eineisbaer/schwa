use crate::managers::history::HistoryManager;
use crate::transcript_export::ExportFormat;
use std::path::Path;
use std::sync::Arc;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Writes the transcript into the transcripts folder; returns the new files.
#[tauri::command]
#[specta::specta]
pub async fn export_history_entry(
    app: AppHandle,
    id: i64,
    formats: Vec<ExportFormat>,
) -> Result<Vec<String>, String> {
    let paths = crate::auto_save::export(&app, id, &formats, false).await?;
    Ok(paths
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

/// Copies the best sound there is of the entry into the transcripts folder;
/// returns the new file.
#[tauri::command]
#[specta::specta]
pub async fn export_history_audio(app: AppHandle, id: i64) -> Result<String, String> {
    let path = crate::auto_save::export_sound(&app, id).await?;
    Ok(path.to_string_lossy().into_owned())
}

/// Shows the entry's last saved file in Finder.
#[tauri::command]
#[specta::specta]
pub async fn reveal_saved_transcript(
    app: AppHandle,
    history_manager: State<'_, Arc<HistoryManager>>,
    id: i64,
) -> Result<(), String> {
    // By id only, so the frontend cannot point Finder anywhere else.
    let path = history_manager
        .get_entry_by_id(id)
        .await
        .map_err(|e| e.to_string())?
        .and_then(|entry| entry.saved_path)
        .ok_or_else(|| "this transcript has not been saved".to_string())?;
    if !Path::new(&path).is_file() {
        return Err("the saved file no longer exists".to_string());
    }
    app.opener()
        .reveal_item_in_dir(path)
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[specta::specta]
pub fn change_auto_save_setting(
    app: AppHandle,
    enabled: bool,
    dir: Option<String>,
    formats: Vec<ExportFormat>,
) -> Result<(), String> {
    if let Some(dir) = &dir {
        // A relative one would depend on where the app was started from.
        if !Path::new(dir).is_absolute() {
            return Err("the folder must be an absolute path".to_string());
        }
    }
    let mut settings = crate::settings::get_settings(&app);
    settings.auto_save_enabled = enabled && !formats.is_empty();
    settings.auto_save_dir = dir;
    settings.auto_save_formats = formats;
    crate::settings::write_settings(&app, settings);
    Ok(())
}
