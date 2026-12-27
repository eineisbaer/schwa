//! Background transcription, always chunked: chunks are the unit of
//! progress, of yielding to dictation, and of retry.

use anyhow::Result;
use log::{debug, info, warn};
use std::time::Instant;
use transcribe_cpp::{RunOptions, TimestampKind, Transcript};

use super::{
    agreed_language, engine_error, post_process_transcription_text, real_time_factor, BatchContext,
    Transcription, TranscriptionManager,
};
use crate::audio_toolkit::chunking::Chunker;
use crate::engine_supervisor::EngineError;
use crate::managers::audio::create_detector;
use crate::settings::{get_settings, AppSettings};
use crate::transcript_cues::{align_to_text, collect_cues, ChunkTimings, Span};

/// Tries per chunk when a dictation's cancel interrupts it.
const MAX_CHUNK_ATTEMPTS: usize = 3;

/// Audio handed to the chunker at a time: the first chunk is transcribed
/// without scoring the whole file first. Cuts match the whole-file plan (a
/// rare short blip at a feed boundary can nudge one within its pause).
const FEED_SAMPLES: usize = 60 * 16_000;

/// What a background transcription asks of whoever runs it.
pub trait ChunkControl {
    /// Called before each feed to the chunker and before each chunk is
    /// decoded. Blocks while dictation is using the engine; `false` stops the
    /// transcription.
    fn proceed(&self) -> bool;
    /// `done` of `total` samples are transcribed.
    fn progress(&self, done: usize, total: usize);
    /// Whether dictation has the engine right now; `proceed` waits it out.
    fn dictating(&self) -> bool {
        false
    }
}

impl TranscriptionManager {
    /// Transcribe `audio` chunk by chunk with the model that is loaded, else
    /// the selected one.
    pub fn transcribe_in_chunks(
        &self,
        audio: Vec<f32>,
        control: &dyn ChunkControl,
    ) -> Result<Option<Transcription>> {
        let model = self
            .get_current_model()
            .unwrap_or_else(|| get_settings(&self.app_handle).selected_model);
        self.transcribe_in_chunks_with(&model, audio, control)
    }

    /// Transcribe `audio` chunk by chunk with `model`, one paragraph per
    /// chunk. `None` if `control` stopped it.
    pub fn transcribe_in_chunks_with(
        &self,
        model: &str,
        audio: Vec<f32>,
        control: &dyn ChunkControl,
    ) -> Result<Option<Transcription>> {
        let started = Instant::now();
        let total = audio.len();
        if total == 0 {
            return Ok(Some(Transcription {
                text: String::new(),
                language: None,
                cues: None,
            }));
        }

        self.touch_activity();
        // Read once: every chunk runs on the same model.
        let Some(context) = self.on_model(model, control, || self.context(&audio))? else {
            return Ok(None);
        };
        let BatchContext {
            info,
            settings,
            active_model,
            mut setup,
        } = context?;
        // Every word stays; what the smoothed text leaves out is only marked.
        let settings = AppSettings {
            filler_word_removal_enabled: false,
            ..settings
        };
        request_finest_timings(
            &mut setup.run_options,
            &info.arch,
            info.capabilities.max_timestamp_kind,
        );

        let backend = settings.vad_backend;
        let app_handle = self.app_handle.clone();
        let mut chunker = Chunker::new(Box::new(move || create_detector(backend, &app_handle)));
        let mut pieces = audio.chunks(FEED_SAMPLES);

        let mut transcripts: Vec<Transcript> = Vec::new();
        let mut chunk_samples: Vec<usize> = Vec::new();
        let mut done = 0;
        control.progress(done, total);
        loop {
            // Scoring waits out dictation too, and stops on cancel.
            if !control.proceed() {
                return Ok(None);
            }
            let (chunks, last) = match pieces.next() {
                Some(piece) => (chunker.push(piece), false),
                None => (chunker.finish(), true),
            };
            for chunk in chunks {
                let len = chunk.len();
                let mut attempts = 0;
                let transcript = loop {
                    attempts += 1;
                    let run = self.on_model(model, control, || {
                        // A fresh mark per chunk: a dictation's cancel stops
                        // only the chunk it caught, which is then tried again.
                        let mark = self.engine.cancel_mark();
                        self.run_batch(mark, chunk.clone(), &setup.run_options, &active_model)
                    })?;
                    let Some(run) = run else {
                        return Ok(None);
                    };
                    match run {
                        Ok(transcript) => break transcript,
                        Err(EngineError::Cancelled) if attempts < MAX_CHUNK_ATTEMPTS => {
                            warn!("A background chunk was cancelled; trying it again");
                        }
                        Err(e) => return Err(engine_error(e)),
                    }
                };
                transcripts.push(transcript);
                chunk_samples.push(len);
                done += len;
                control.progress(done, total);
            }
            if last {
                break;
            }
        }

        debug!("Transcribed {} chunks in the background", transcripts.len());
        let language = setup.spoken_language(agreed_language(&transcripts).as_deref());
        let timings: Vec<ChunkTimings> = transcripts
            .iter()
            .zip(chunk_samples)
            .map(|(transcript, samples)| chunk_timings(transcript, samples))
            .collect();
        let paragraphs: Vec<String> = transcripts
            .into_iter()
            .map(|t| {
                let output_language = setup.output_language(&settings, t.language);
                post_process_transcription_text(
                    t.text,
                    &settings,
                    setup.custom_words_prompted(),
                    &output_language,
                    &setup.languages,
                )
            })
            .filter(|p| !p.trim().is_empty())
            .collect();

        let elapsed_secs = started.elapsed().as_secs_f64();
        let audio_secs = total as f64 / 16_000.0;
        info!(
            "Background transcription of {:.1}s of audio in {} paragraphs took {:.1}s ({:.1}x real time)",
            audio_secs,
            paragraphs.len(),
            elapsed_secs,
            real_time_factor(audio_secs, elapsed_secs)
        );
        let text = paragraphs.join("\n\n");
        let cues = collect_cues(&timings).map(|cues| {
            let mut cues = align_to_text(cues, &text);
            // Before the marks: a repeat is judged by the pause inside it.
            cues.pauses = crate::pauses::measure(&audio);
            crate::verbatim::mark(&mut cues, language.language.as_deref());
            cues
        });
        Ok(Some(Transcription {
            text,
            language: Some(language),
            cues,
        }))
    }

    /// Runs `task` with `model` in the engine, once dictation is done with it.
    /// `None` if `control` stopped the transcription.
    fn on_model<T>(
        &self,
        model: &str,
        control: &dyn ChunkControl,
        mut task: impl FnMut() -> T,
    ) -> Result<Option<T>> {
        while control.proceed() {
            let selected = get_settings(&self.app_handle).selected_model;
            let done = self
                .lease
                .run(self, model, &selected, || control.dictating(), &mut task)?;
            if done.is_some() {
                return Ok(done);
            }
        }
        Ok(None)
    }
}

/// Ask for word timings where the model has them. `Auto` is not enough for
/// every family: Granite only times words when asked to.
fn request_finest_timings(options: &mut RunOptions, arch: &str, finest: TimestampKind) {
    if !matches!(finest, TimestampKind::Word | TimestampKind::Token) {
        return;
    }
    options.timestamps = TimestampKind::Word;
    // Granite's word-timestamp task ignores custom words; without this the
    // fuzzy correction would be skipped as if the model had used them.
    if arch == "granite" {
        options.vocabulary.clear();
    }
}

/// One chunk's transcript as the cue collector takes it.
fn chunk_timings(transcript: &Transcript, samples: usize) -> ChunkTimings {
    // Without timestamps a model may still return rows, with no real times.
    let timed = transcript.timestamp_kind != TimestampKind::None;
    let span = |t0_ms, t1_ms, text: &str| Span {
        t0_ms,
        t1_ms,
        text: text.to_string(),
    };
    ChunkTimings {
        samples,
        has_text: !transcript.text.trim().is_empty(),
        words: transcript
            .words
            .iter()
            .filter(|_| timed)
            .map(|w| span(w.t0_ms, w.t1_ms, &w.text))
            .collect(),
        segments: transcript
            .segments
            .iter()
            .filter(|_| timed)
            .map(|s| span(s.t0_ms, s.t1_ms, &s.text))
            .collect(),
    }
}
