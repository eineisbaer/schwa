//! Writes History entries into the transcripts folder.

use crate::managers::history::{HistoryEntry, HistoryManager};
use crate::notices::{self, Notice, NoticeCode, NoticeSource};
use crate::settings::{get_settings, AppSettings, TranscriptStyle};
use crate::transcript_cues::Cues;
use crate::transcript_export::{self, ExportError, ExportFormat, ExportSource};
use log::warn;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

/// Extensions cut from a source name. Anything else after a dot belongs to the
/// name, which for a link is a video title.
const MEDIA_EXTENSIONS: &[&str] = &[
    "3gp", "aac", "aif", "aiff", "amr", "avi", "caf", "flac", "flv", "m4a", "m4b", "m4v", "mkv",
    "mov", "mp3", "mp4", "mpeg", "mpg", "oga", "ogg", "opus", "ts", "wav", "webm", "wma", "wmv",
];

/// The export's title and file name.
fn title_of(entry: &HistoryEntry) -> &str {
    let given = entry.name.as_deref().map(str::trim);
    if let Some(name) = given.filter(|name| !name.is_empty()) {
        return name;
    }
    let Some(name) = entry.source_name.as_deref() else {
        return &entry.title;
    };
    match name.rsplit_once('.') {
        Some((stem, extension))
            if !stem.is_empty()
                && MEDIA_EXTENSIONS
                    .iter()
                    .any(|known| extension.eq_ignore_ascii_case(known)) =>
        {
            stem
        }
        _ => name,
    }
}

/// The configured folder, or `Transcripts` on the desktop.
fn target_dir(app: &AppHandle, settings: &AppSettings) -> Result<PathBuf, String> {
    match &settings.auto_save_dir {
        Some(dir) => Ok(PathBuf::from(dir)),
        None => app
            .path()
            .desktop_dir()
            .map(|desktop| desktop.join("Transcripts"))
            .map_err(|e| e.to_string()),
    }
}

/// Writes `entry` in each format. Everything is rendered before the first
/// write, so a format that cannot be made leaves no files behind.
/// `skip_untimed` drops subtitles instead of failing on them.
fn write(
    dir: &Path,
    entry: &HistoryEntry,
    cues: Option<&Cues>,
    formats: &[ExportFormat],
    skip_untimed: bool,
    style: TranscriptStyle,
    app_language: &str,
) -> Result<Vec<PathBuf>, String> {
    let title = title_of(entry);
    let text = entry
        .post_processed_text
        .as_deref()
        .filter(|text| !text.trim().is_empty())
        .unwrap_or(&entry.transcription_text);
    if text.trim().is_empty() {
        return Err("there is no transcript to save".to_string());
    }
    let source = ExportSource {
        title,
        source_name: entry.source_name.as_deref(),
        language: entry.language.as_deref(),
        text,
        cues,
        speakers: &entry.speaker_names,
        head: entry.document_head.as_ref(),
        app_language,
    };
    let mut rendered = Vec::new();
    for (index, &format) in formats.iter().enumerate() {
        if formats[..index].contains(&format) {
            continue;
        }
        match transcript_export::render_as(&source, format, style, entry.model.as_deref()) {
            Ok(content) => rendered.push((format, content)),
            Err(ExportError::NoTimestamps) if skip_untimed => {}
            Err(ExportError::NoTimestamps) => return Err("no-timestamps".to_string()),
        }
    }
    rendered
        .into_iter()
        .map(|(format, content)| {
            transcript_export::save(dir, title, format, &content).map_err(|e| e.to_string())
        })
        .collect()
}

/// Copies the best sound there is of `entry` into `dir`, under its title.
fn write_sound(dir: &Path, recordings: &Path, entry: &HistoryEntry) -> Result<PathBuf, String> {
    let source = [entry.original_name.as_deref(), Some(&entry.file_name)]
        .into_iter()
        .flatten()
        .map(|name| recordings.join(name))
        .find(|path| path.is_file())
        .ok_or_else(|| "no-audio".to_string())?;
    let extension = source.extension().unwrap_or_default().to_string_lossy();
    transcript_export::save_copy(dir, title_of(entry), &extension, &source)
        .map_err(|e| e.to_string())
}

/// Saves the entry's sound into the transcripts folder; returns the new file.
pub async fn export_sound(app: &AppHandle, id: i64) -> Result<PathBuf, String> {
    let history = Arc::clone(&app.state::<Arc<HistoryManager>>());
    let entry = history
        .get_entry_by_id(id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("History entry {id} not found"))?;
    let dir = target_dir(app, &get_settings(app))?;
    // Hours of sound take a moment to copy.
    tauri::async_runtime::spawn_blocking(move || {
        write_sound(&dir, history.recordings_dir(), &entry)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The file `reveal` shows: a text one if there is one, else the last.
fn preferred(paths: &[PathBuf]) -> Option<&PathBuf> {
    let of_type = |extension: &str| {
        paths
            .iter()
            .find(|path| path.extension().is_some_and(|e| e == extension))
    };
    of_type("txt").or_else(|| of_type("rtf")).or(paths.last())
}

/// Saves the entry and remembers the file; returns the new files.
pub async fn export(
    app: &AppHandle,
    id: i64,
    formats: &[ExportFormat],
    skip_untimed: bool,
) -> Result<Vec<PathBuf>, String> {
    let history = Arc::clone(&app.state::<Arc<HistoryManager>>());
    let mut entry = history
        .get_entry_by_id(id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("History entry {id} not found"))?;
    let cues = history.get_cues(id).map_err(|e| e.to_string())?;
    let settings = get_settings(app);
    let dir = target_dir(app, &settings)?;
    entry.speaker_names =
        transcript_export::display_names(&entry.speaker_names, &settings.app_language);
    let paths = write(
        &dir,
        &entry,
        cues.as_ref(),
        formats,
        skip_untimed,
        settings.transcript_style,
        &settings.app_language,
    )?;
    if let Some(path) = preferred(&paths) {
        history
            .set_saved_path(id, &path.to_string_lossy())
            .map_err(|e| e.to_string())?;
        notices::clear_matching(app, NoticeSource::File, Some(NoticeCode::AutoSaveFailed));
    }
    Ok(paths)
}

/// Auto-save for a finished file or link job. Returns the notice to raise if it
/// failed; the transcript itself is safe in History.
pub fn after_job(app: &AppHandle, id: i64) -> Option<Notice> {
    let settings = get_settings(app);
    if !settings.auto_save_enabled || settings.auto_save_formats.is_empty() {
        return None;
    }
    let formats = &settings.auto_save_formats;
    let error = tauri::async_runtime::block_on(export(app, id, formats, true)).err()?;
    warn!("Could not save the transcript of history entry {id}: {error}");
    Some(Notice::new(NoticeCode::AutoSaveFailed, NoticeSource::File).with_detail(error))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript_cues::{Cue, CueKind, CueMark};
    use ExportFormat::{Json, Rtf, Srt, Txt, Vtt};

    const VERBATIM: TranscriptStyle = TranscriptStyle::Verbatim;

    fn entry(source_name: Option<&str>) -> HistoryEntry {
        HistoryEntry {
            id: 1,
            file_name: "a.wav".to_string(),
            timestamp: 0,
            saved: false,
            title: "December 24, 2026 - 3:05AM".to_string(),
            transcription_text: "raw".to_string(),
            post_processed_text: None,
            post_process_prompt: None,
            post_process_requested: false,
            source_name: source_name.map(str::to_string),
            language: None,
            language_source: None,
            has_cues: false,
            duration_ms: None,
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

    fn names(paths: &[PathBuf]) -> Vec<String> {
        paths
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn only_media_extensions_are_cut_from_the_title() {
        for (name, title) in [
            ("talk.MP3", "talk"),
            ("a.b.mkv", "a.b"),
            ("Version 2.0", "Version 2.0"),
            (".mp3", ".mp3"),
        ] {
            assert_eq!(title_of(&entry(Some(name))), title);
        }
        assert_eq!(title_of(&entry(None)), "December 24, 2026 - 3:05AM");
    }

    #[test]
    fn the_given_name_becomes_the_file_name() {
        let mut entry = entry(Some("talk.mp3"));
        entry.name = Some("Interview 2.0".to_string());
        assert_eq!(title_of(&entry), "Interview 2.0");
        entry.name = Some("  ".to_string());
        assert_eq!(title_of(&entry), "talk");

        entry.name = Some("Frau Albers".to_string());
        let dir = tempfile::tempdir().unwrap();
        let save = || write(dir.path(), &entry, None, &[Txt], false, VERBATIM, "de").unwrap();
        assert_eq!(names(&save()), ["Frau Albers.txt"]);
        assert_eq!(names(&save()), ["Frau Albers (2).txt"]);
    }

    #[test]
    fn the_sound_export_takes_the_original_and_else_the_recording() {
        let recordings = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(recordings.path().join("a.wav"), "small").unwrap();
        std::fs::write(recordings.path().join("a.original.m4a"), "best").unwrap();
        let mut entry = entry(Some("talk.mp4"));
        entry.original_name = Some("a.original.m4a".to_string());
        let save = |entry: &HistoryEntry| write_sound(dir.path(), recordings.path(), entry);
        let paths = [save(&entry).unwrap(), save(&entry).unwrap()];
        assert_eq!(names(&paths), ["talk.m4a", "talk (2).m4a"]);
        assert_eq!(std::fs::read_to_string(&paths[1]).unwrap(), "best");

        std::fs::remove_file(recordings.path().join("a.original.m4a")).unwrap();
        let path = save(&entry).unwrap();
        assert_eq!(names(std::slice::from_ref(&path)), ["talk.wav"]);
        assert_eq!(std::fs::read_to_string(path).unwrap(), "small");

        std::fs::remove_file(recordings.path().join("a.wav")).unwrap();
        assert_eq!(save(&entry), Err("no-audio".to_string()));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 3);
    }

    #[test]
    fn untimed_subtitles_are_skipped_or_stop_the_whole_export() {
        let dir = tempfile::tempdir().unwrap();
        let entry = entry(Some("talk.mp3"));
        let error = write(dir.path(), &entry, None, &[Txt, Srt], false, VERBATIM, "de");
        assert_eq!(error, Err("no-timestamps".to_string()));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);

        let formats = [Srt, Txt, Vtt, Txt];
        let paths = write(dir.path(), &entry, None, &formats, true, VERBATIM, "de").unwrap();
        assert_eq!(names(&paths), ["talk.txt"]);
        let none = write(dir.path(), &entry, None, &[Srt], true, VERBATIM, "de");
        assert_eq!(none, Ok(vec![]));
    }

    #[test]
    fn writes_the_words_in_the_chosen_style_and_prefers_the_txt_file() {
        let dir = tempfile::tempdir().unwrap();
        let mut entry = entry(Some("talk.mp3"));
        entry.post_processed_text = Some("polished".to_string());
        entry.model = Some("small".to_string());
        let word = |start_ms, text: &str, mark| Cue {
            start_ms,
            end_ms: start_ms + 100,
            text: text.to_string(),
            speaker: None,
            mark,
        };
        let cues = Cues {
            kind: CueKind::Word,
            items: vec![
                word(0, "Äh,", Some(CueMark::Filler)),
                word(100, "ja.", None),
            ],
            pauses: None,
            notes: Vec::new(),
        };
        let smooth = TranscriptStyle::Smooth;
        let formats = [Srt, Rtf, Txt, Json];
        let paths = write(
            dir.path(),
            &entry,
            Some(&cues),
            &formats,
            false,
            smooth,
            "de",
        )
        .unwrap();
        assert_eq!(
            names(&paths),
            ["talk.srt", "talk.rtf", "talk.txt", "talk.json"]
        );
        let read = |at: usize| std::fs::read_to_string(&paths[at]).unwrap();
        assert!(read(1).contains(r"Ja. #00:00:00-2#\par"));
        assert_eq!(read(2), "Ja.\n");
        assert!(read(3).contains(r#""model": "small""#));
        assert_eq!(preferred(&paths), Some(&paths[2]));
        assert_eq!(preferred(&paths[..2]), Some(&paths[1]));
        assert_eq!(preferred(&paths[..1]), Some(&paths[0]));
        assert_eq!(preferred(&[]), None);

        // Without times there is only the finished text.
        let paths = write(dir.path(), &entry, None, &[Txt], false, smooth, "de").unwrap();
        assert_eq!(std::fs::read_to_string(&paths[0]).unwrap(), "polished\n");
    }
}
