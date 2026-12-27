use clap::Parser;
use std::path::PathBuf;

use crate::transcript_export::ExportFormat;

#[derive(Parser, Debug, Clone, Default)]
#[command(name = "schwa", about = "Schwa - Speech to Text")]
pub struct CliArgs {
    /// Start with the main window hidden
    #[arg(long)]
    pub start_hidden: bool,

    /// Disable the system tray icon
    #[arg(long)]
    pub no_tray: bool,

    /// Toggle transcription on/off (sent to the running instance, or starts
    /// recording once Schwa has launched)
    #[arg(long)]
    pub toggle_transcription: bool,

    /// Toggle transcription with post-processing on/off (sent to the running
    /// instance, or starts recording once Schwa has launched)
    #[arg(long)]
    pub toggle_post_process: bool,

    /// Cancel the current operation (sent to the running instance; does
    /// nothing if Schwa isn't running yet)
    #[arg(long)]
    pub cancel: bool,

    /// Enable debug mode with verbose logging
    #[arg(long)]
    pub debug: bool,

    /// Transcribe this WAV (16 kHz mono) headlessly and exit. Runs the same
    /// batch transcription path as the app — no mic, no silence removal, no
    /// download (the model must already be installed). Long audio is still
    /// chunked at pauses, as in the app.
    #[arg(short = 'f', long, value_name = "WAV")]
    pub transcribe_file: Option<PathBuf>,

    /// Model id to load for --transcribe-file (default: the selected model).
    #[arg(long)]
    pub model: Option<String>,

    /// Hard-select the compute device for --transcribe-file by its registry
    /// index (see --list-devices). Omit to use the persisted accelerator
    /// setting. transcribe-cpp (whisper-family) models only.
    #[arg(long, value_name = "N")]
    pub device_index: Option<usize>,

    /// List the transcribe-cpp compute devices (with indices) and exit.
    #[arg(long)]
    pub list_devices: bool,

    /// List the available models (with ids) and exit. Pass an id to --model.
    /// Honors --json for machine-readable output.
    #[arg(long)]
    pub list_models: bool,

    /// Repeat the transcription N times (best_ms reports the fastest run).
    #[arg(long, value_name = "N")]
    pub repeat: Option<usize>,

    /// Print --transcribe-file as a file job would save it: the transcript
    /// alone, in this format. Takes any file the app takes, not just WAV.
    #[arg(long, value_name = "txt|srt|vtt|json", value_parser = export_format)]
    pub format: Option<ExportFormat>,

    /// Tell the speakers apart in the --format output, with the installed
    /// speaker model or the one SCHWA_SPEAKER_MODEL names.
    #[arg(long, requires = "format")]
    pub speakers: bool,

    /// Emit --transcribe-file results as JSON.
    #[arg(long)]
    pub json: bool,
}

fn export_format(name: &str) -> Result<ExportFormat, String> {
    [
        ExportFormat::Txt,
        ExportFormat::Rtf,
        ExportFormat::Srt,
        ExportFormat::Vtt,
        ExportFormat::Json,
    ]
    .into_iter()
    .find(|format| format.extension() == name)
    .ok_or_else(|| "use txt, rtf, srt, vtt or json".to_string())
}

#[cfg(test)]
mod tests {
    use super::CliArgs;
    use clap::CommandFactory;

    #[test]
    fn the_help_names_this_app() {
        let help = CliArgs::command().render_long_help().to_string();
        assert!(help.starts_with("Schwa - Speech to Text"), "{help}");
        assert!(help.contains("Usage: schwa"), "{help}");
        assert!(
            !help.contains("Handy") && !help.contains("TRANSCRIBER"),
            "{help}"
        );
    }
}
