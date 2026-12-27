use crate::managers::ffmpeg::find_ffmpeg;
use crate::managers::link_import::LinkItem;
use crate::managers::link_queue::{LinkImport, LinkImportManager, LinkPreview};
use crate::managers::transcription_jobs::JobOptions;
use crate::managers::yt_dlp::YtDlp;
use serde::Serialize;
use specta::Type;
use std::sync::Arc;
use tauri::State;

#[derive(Clone, Debug, Serialize, Type)]
pub struct ToolStatus {
    /// The version of the app's own `yt-dlp`; none before the first link.
    pub yt_dlp: Option<String>,
    pub ffmpeg: bool,
}

/// Reads what is behind a link, without downloading it.
#[tauri::command]
#[specta::specta]
pub async fn check_link(
    links: State<'_, Arc<LinkImportManager>>,
    url: String,
) -> Result<LinkPreview, String> {
    let links = Arc::clone(&links);
    // `yt-dlp` can take a while; the async runtime's threads stay free.
    tauri::async_runtime::spawn_blocking(move || links.check(&url))
        .await
        .map_err(|e| e.to_string())?
}

/// Queues the items to be downloaded and transcribed, one at a time.
#[tauri::command]
#[specta::specta]
pub fn import_links(
    links: State<'_, Arc<LinkImportManager>>,
    items: Vec<LinkItem>,
    options: JobOptions,
) -> Result<(), String> {
    links.import(items, options)
}

#[tauri::command]
#[specta::specta]
pub fn get_link_imports(
    links: State<'_, Arc<LinkImportManager>>,
) -> Result<Vec<LinkImport>, String> {
    Ok(links.imports())
}

/// Stops a waiting or running import, or removes a failed one.
#[tauri::command]
#[specta::specta]
pub fn cancel_link_import(links: State<'_, Arc<LinkImportManager>>, id: u32) -> Result<(), String> {
    links.cancel(id);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn retry_link_import(links: State<'_, Arc<LinkImportManager>>, id: u32) -> Result<(), String> {
    links.retry(id);
    Ok(())
}

/// Which optional helper programs are there.
#[tauri::command]
#[specta::specta]
pub fn get_tool_status(yt_dlp: State<'_, Arc<YtDlp>>) -> Result<ToolStatus, String> {
    Ok(ToolStatus {
        yt_dlp: yt_dlp.version(),
        ffmpeg: find_ffmpeg().is_some(),
    })
}
