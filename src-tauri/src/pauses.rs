//! Silences in a recording, measured in the sound itself: a model's word times
//! often run on into the silence after a word.

use crate::audio_toolkit::read_wav_samples;
use crate::managers::history::HistoryManager;
use crate::transcript_cues::Pause;
use anyhow::{anyhow, Result};
use std::f32::consts::{FRAC_1_SQRT_2, TAU};

const SAMPLE_RATE: f32 = 16_000.0;
/// One frame of 10 ms.
const FRAME: usize = 160;
const FRAME_MS: u32 = 10;
/// Frames: the shortest silence reported, and the longest click inside one.
const MIN_PAUSE: usize = 30;
const CLICK: usize = 6;
/// A click has at least this much silence on both sides; less than that
/// between two sounds is part of speaking.
const AROUND_CLICK: usize = 5;
/// Frames: how much sound the levels are estimated from, and how often.
const WINDOW: usize = 3000;
const STEP: usize = 500;
/// Below this nothing was said at all, in dB below full scale.
const SILENT_DB: f32 = -65.0;
/// Speech stands at least this far above the noise in a window that tells
/// the two apart.
const CONTRAST_DB: f32 = 8.0;

/// The silences of at least 300 ms in `samples` (16 kHz mono), in order;
/// `None` if there is nothing to measure.
pub fn measure(samples: &[f32]) -> Option<Vec<Pause>> {
    let levels = frame_levels(samples);
    // Less sound than a long click is none.
    if levels.iter().filter(|&&level| level >= SILENT_DB).count() < CLICK {
        return None;
    }
    let anchors = thresholds(&levels);
    if anchors.is_empty() {
        // Nothing but one even sound.
        return Some(Vec::new());
    }

    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut since = None;
    let mut next = 0;
    for (frame, &level) in levels.iter().enumerate() {
        while next < anchors.len() && anchors[next].frame <= frame {
            next += 1;
        }
        let before = &anchors[next.saturating_sub(1)];
        let after = &anchors[next.min(anchors.len() - 1)];
        let t = if after.frame > before.frame {
            (frame - before.frame) as f32 / (after.frame - before.frame) as f32
        } else {
            0.0
        };
        let between = |a: f32, b: f32| a + (b - a) * t;
        match since {
            None if level < between(before.enter, after.enter) => since = Some(frame),
            Some(start) if level > between(before.leave, after.leave) => {
                runs.push((start, frame));
                since = None;
            }
            _ => {}
        }
    }
    if let Some(start) = since {
        runs.push((start, levels.len()));
    }

    let mut joined: Vec<(usize, usize)> = Vec::with_capacity(runs.len());
    for (start, end) in runs {
        match joined.last_mut() {
            Some(last)
                if start - last.1 < CLICK
                    && last.1 - last.0 >= AROUND_CLICK
                    && end - start >= AROUND_CLICK =>
            {
                last.1 = end;
            }
            _ => joined.push((start, end)),
        }
    }

    let ms = |frame: usize| u32::try_from(frame).map_or(u32::MAX, |f| f.saturating_mul(FRAME_MS));
    Some(
        joined
            .into_iter()
            .filter(|(start, end)| end - start >= MIN_PAUSE)
            .map(|(start, end)| Pause {
                start_ms: ms(start),
                end_ms: ms(end),
            })
            .collect(),
    )
}

/// The level of every frame in dB, without what rumbles below 100 Hz.
fn frame_levels(samples: &[f32]) -> Vec<f32> {
    // A second-order Butterworth high-pass.
    let w = TAU * 100.0 / SAMPLE_RATE;
    let alpha = w.sin() * FRAC_1_SQRT_2;
    let a0 = 1.0 + alpha;
    let b0 = (1.0 + w.cos()) / 2.0 / a0;
    let (a1, a2) = (-2.0 * w.cos() / a0, (1.0 - alpha) / a0);

    let (mut z1, mut z2) = (0.0f32, 0.0f32);
    let (frames, _) = samples.as_chunks::<FRAME>();
    let mut levels: Vec<f32> = frames
        .iter()
        .map(|frame| {
            let mut energy = 0.0;
            for &x in frame {
                let y = b0 * x + z1;
                z1 = -2.0 * b0 * x - a1 * y + z2;
                z2 = b0 * x - a2 * y;
                energy += y * y;
            }
            10.0 * (energy / FRAME as f32 + 1e-10).log10()
        })
        .collect();

    // The median of three drops a single odd frame and keeps every edge.
    let mut before = levels.first().copied().unwrap_or_default();
    for i in 0..levels.len() {
        let this = levels[i];
        let after = levels.get(i + 1).copied().unwrap_or(this);
        levels[i] = before.max(this).min(after).max(before.min(this));
        before = this;
    }
    levels
}

/// Where silence begins and ends around one frame.
struct Anchor {
    frame: usize,
    enter: f32,
    leave: f32,
}

/// Thresholds that follow the recording, from the noise floor and the speech
/// level of the sound around every few seconds.
fn thresholds(levels: &[f32]) -> Vec<Anchor> {
    let mut sorted = Vec::with_capacity(WINDOW);
    let windows: Vec<(usize, f32, f32)> = (0..levels.len())
        .step_by(STEP)
        .map(|from| {
            let centre = (from + STEP / 2).min(levels.len() - 1);
            let start = centre.saturating_sub(WINDOW / 2);
            let end = (centre + WINDOW / 2).min(levels.len());
            sorted.clear();
            sorted.extend_from_slice(&levels[start..end]);
            let mut percentile = |share: f32| {
                let index = ((sorted.len() - 1) as f32 * share) as usize;
                *sorted.select_nth_unstable_by(index, f32::total_cmp).1
            };
            (centre, percentile(0.05), percentile(0.95))
        })
        .collect();

    let contrasted = |floor: f32, speech: f32| speech - floor >= CONTRAST_DB;
    let mut speeches: Vec<f32> = windows
        .iter()
        .filter(|w| contrasted(w.1, w.2))
        .map(|w| w.2)
        .collect();
    speeches.sort_unstable_by(f32::total_cmp);
    let Some(&usual) = speeches.get(speeches.len() / 2) else {
        return Vec::new();
    };

    // A window of nothing but noise, as in a long break, borrows from its
    // neighbours.
    windows
        .into_iter()
        .filter(|&(_, floor, speech)| contrasted(floor, speech) && speech > usual - 20.0)
        .map(|(frame, floor, speech)| {
            let spread = speech - floor;
            let enter = (floor + 0.3 * spread).max(speech - 35.0);
            Anchor {
                frame,
                enter,
                leave: enter + (0.1 * spread).clamp(2.0, 5.0),
            }
        })
        .collect()
}

/// Measures an entry from before pauses were kept, and stores the result.
pub fn measure_entry(history: &HistoryManager, id: i64) -> Result<Vec<Pause>> {
    let cues = history
        .get_cues(id)?
        .ok_or_else(|| anyhow!("no-timestamps"))?;
    if let Some(pauses) = cues.pauses {
        return Ok(pauses);
    }
    let entry = tauri::async_runtime::block_on(history.get_entry_by_id(id))?
        .ok_or_else(|| anyhow!("History entry {id} not found"))?;
    let samples = read_wav_samples(history.get_audio_file_path(&entry.file_name))
        .map_err(|e| anyhow!("Failed to load audio: {e}"))?;
    let pauses = measure(&samples).ok_or_else(|| anyhow!("Recording has no sound"))?;
    history.set_pauses(id, &pauses)?;
    Ok(pauses)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    const RATE: usize = 16_000;

    fn amplitude(db: f32) -> f32 {
        10f32.powf(db / 20.0)
    }

    /// White noise at `db` below full scale, the same on every run.
    fn noise(seconds: f32, db: f32) -> Vec<f32> {
        let peak = amplitude(db) * 3f32.sqrt();
        let mut state = 0x2545_f491_u32;
        (0..(seconds * RATE as f32) as usize)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                (state as f32 / u32::MAX as f32 * 2.0 - 1.0) * peak
            })
            .collect()
    }

    fn add_tone(sound: &mut [f32], hz: f32, db: f32) {
        let peak = amplitude(db) * 2f32.sqrt();
        for (n, sample) in sound.iter_mut().enumerate() {
            *sample += (TAU * hz * n as f32 / RATE as f32).sin() * peak;
        }
    }

    fn range(start_ms: u32, end_ms: u32) -> std::ops::Range<usize> {
        start_ms as usize * 16..end_ms as usize * 16
    }

    /// A voice at about `db`, swelling and dipping by syllables.
    fn talk(sound: &mut [f32], start_ms: u32, end_ms: u32, db: f32) {
        let part = &mut sound[range(start_ms, end_ms)];
        let mut voice = vec![0.0; part.len()];
        add_tone(&mut voice, 220.0, db);
        add_tone(&mut voice, 710.0, db - 8.0);
        for (n, (sample, voice)) in part.iter_mut().zip(voice).enumerate() {
            let syllable = (TAU * 2.0 * n as f32 / RATE as f32).sin().abs();
            *sample += voice * (0.35 + 0.65 * syllable);
        }
    }

    /// Talk at `db` everywhere in `seconds` but in the silences, over noise.
    fn recording(seconds: f32, floor: f32, db: f32, silences: &[(u32, u32)]) -> Vec<f32> {
        let mut sound = noise(seconds, floor);
        let mut from = 0;
        for &(start, end) in silences {
            if start > from {
                talk(&mut sound, from, start, db);
            }
            from = end;
        }
        let total = (seconds * 1000.0) as u32;
        if total > from {
            talk(&mut sound, from, total, db);
        }
        sound
    }

    #[track_caller]
    fn assert_pauses(sound: &[f32], expected: &[(u32, u32)], within: u32) {
        let found: Vec<_> = measure(sound)
            .expect("measurable")
            .iter()
            .map(|p| (p.start_ms, p.end_ms))
            .collect();
        let close = found.len() == expected.len()
            && found
                .iter()
                .zip(expected)
                .all(|(f, e)| f.0.abs_diff(e.0) <= within && f.1.abs_diff(e.1) <= within);
        assert!(close, "found {found:?}, expected {expected:?}");
    }

    #[test]
    fn a_clean_voice_has_its_silences_from_300_ms() {
        let silences = [(2000, 2500), (4000, 5500), (7000, 7360)];
        let mut all = silences.to_vec();
        all.push((8500, 8700));
        let sound = recording(10.0, -75.0, -20.0, &all);
        assert_pauses(&sound, &silences, 20);
    }

    #[test]
    fn a_loud_hall_has_the_same_silences() {
        let silences = [(2000, 2500), (4000, 5500), (7000, 7400)];
        let sound = recording(10.0, -36.0, -18.0, &silences);
        assert_pauses(&sound, &silences, 30);
    }

    #[test]
    fn silences_at_both_ends_count() {
        let silences = [(0, 1200), (3000, 3600), (5000, 6000)];
        let sound = recording(6.0, -65.0, -20.0, &silences);
        assert_pauses(&sound, &silences, 20);
    }

    #[test]
    fn hum_and_rumble_do_not_hide_silences() {
        let silences = [(2000, 2600), (4000, 4900)];
        let mut sound = recording(7.0, -62.0, -20.0, &silences);
        add_tone(&mut sound, 50.0, -24.0);
        add_tone(&mut sound, 28.0, -24.0);
        assert_pauses(&sound, &silences, 30);
    }

    #[test]
    fn words_that_fade_out_and_in_keep_the_silence_between_them() {
        let mut sound = recording(6.0, -65.0, -20.0, &[(2000, 4000)]);
        // A quarter of a second down and up again, by 40 dB.
        for (ms, up) in [(1750, false), (4000, true)] {
            let part = &mut sound[range(ms, ms + 250)];
            let length = part.len() as f32;
            for (n, sample) in part.iter_mut().enumerate() {
                let t = n as f32 / length;
                *sample *= amplitude(-40.0 * if up { 1.0 - t } else { t });
            }
        }
        assert_pauses(&sound, &[(2000, 4000)], 150);
    }

    #[test]
    fn clicks_do_not_split_a_silence() {
        let mut sound = recording(6.0, -70.0, -20.0, &[(2000, 4000)]);
        for (start, end) in [(2400, 2405), (3000, 3040), (3600, 3610)] {
            add_tone(&mut sound[range(start, end)], 1000.0, -10.0);
        }
        assert_pauses(&sound, &[(2000, 4000)], 20);
    }

    #[test]
    fn a_level_that_sinks_over_minutes_is_followed() {
        let silences: Vec<(u32, u32)> = (1..60).map(|n| (n * 10_000, n * 10_000 + 700)).collect();
        let mut sound = recording(600.0, -75.0, -14.0, &silences);
        let length = sound.len() as f32;
        for (n, sample) in sound.iter_mut().enumerate() {
            *sample *= amplitude(-34.0 * n as f32 / length);
        }
        assert_pauses(&sound, &silences, 30);
    }

    #[test]
    fn a_long_break_of_room_noise_is_one_silence() {
        let silences = [(20_000, 110_000)];
        let mut sound = recording(130.0, -50.0, -18.0, &silences);
        // People shuffling: the room gets a little louder and quieter.
        for (n, part) in sound[range(20_000, 110_000)].chunks_mut(8000).enumerate() {
            let gain = amplitude([0.0, 3.0, -2.0, 5.0, 1.0][n % 5]);
            part.iter_mut().for_each(|sample| *sample *= gain);
        }
        assert_pauses(&sound, &silences, 30);
    }

    #[test]
    fn talk_without_a_break_has_no_silence() {
        assert_pauses(&recording(5.0, -70.0, -20.0, &[]), &[], 0);
        let mut tone = vec![0.0; RATE];
        add_tone(&mut tone, 440.0, -20.0);
        assert_pauses(&tone, &[], 0);
    }

    #[test]
    fn nothing_to_measure() {
        assert_eq!(measure(&[]), None);
        assert_eq!(measure(&[0.5; 100]), None);
        assert_eq!(measure(&vec![0.0; RATE * 5]), None);
        assert_eq!(measure(&noise(5.0, -80.0)), None);
        let mut click = vec![0.0; RATE * 5];
        add_tone(&mut click[range(2000, 2005)], 1000.0, -10.0);
        assert_eq!(measure(&click), None);
    }

    /// RECORDINGS=<folder> cargo test --locked --lib real_recordings -- --ignored --nocapture
    #[test]
    #[ignore = "needs recordings"]
    fn real_recordings() {
        let Some(dir) = std::env::var_os("RECORDINGS").map(std::path::PathBuf::from) else {
            return;
        };
        for name in ["zeitzeuge", "schmied"] {
            let Some(path) = ["wav", "m4a"]
                .map(|extension| dir.join(format!("{name}.{extension}")))
                .into_iter()
                .find(|path| path.exists())
            else {
                println!("{name}: no recording, skipped");
                continue;
            };
            let samples = crate::audio_toolkit::decode_audio_file(&path).unwrap();
            let started = std::time::Instant::now();
            let pauses = measure(&samples).expect("measurable");
            let seconds = samples.len() as f64 / RATE as f64;
            let silent: u32 = pauses.iter().map(|p| p.end_ms - p.start_ms).sum();
            println!(
                "{}: {seconds:.1} s, {} pauses, {:.1} s silent, measured in {:?}",
                path.display(),
                pauses.len(),
                f64::from(silent) / 1000.0,
                started.elapsed()
            );
            for p in &pauses {
                let length = p.end_ms - p.start_ms;
                println!("  {:>8} - {:>8}  {length:>5} ms", p.start_ms, p.end_ms);
            }
            compare_with_words(&dir.join(format!("{name}.json")), &pauses);
        }
    }

    /// Prints how the pauses lie against the word times in `path`, if there
    /// are any: every object with a word, a start and an end.
    fn compare_with_words(path: &std::path::Path, pauses: &[Pause]) {
        fn collect(value: &serde_json::Value, words: &mut Vec<(u32, u32, String)>) {
            if let Some(object) = value.as_object() {
                let text = object.get("word").or_else(|| object.get("text"));
                // Milliseconds, or else seconds.
                let ms = |ms: &str, s: &str| {
                    let number = |key| object.get(key).and_then(serde_json::Value::as_f64);
                    number(ms).or_else(|| number(s).map(|s| s * 1000.0))
                };
                if let (Some(start), Some(end), Some(text)) = (
                    ms("start_ms", "start"),
                    ms("end_ms", "end"),
                    text.and_then(|t| t.as_str()),
                ) {
                    if !text.trim().contains(' ') {
                        words.push((start as u32, end as u32, text.trim().to_string()));
                        return;
                    }
                }
                object.values().for_each(|v| collect(v, words));
            } else if let Some(array) = value.as_array() {
                array.iter().for_each(|v| collect(v, words));
            }
        }
        let Ok(json) = std::fs::read_to_string(path) else {
            println!("  no word times");
            return;
        };
        let mut words = Vec::new();
        collect(&serde_json::from_str(&json).unwrap(), &mut words);
        let covering: Vec<_> = pauses
            .iter()
            .filter_map(|p| {
                let inside: Vec<_> = words
                    .iter()
                    .filter(|w| (p.start_ms..p.end_ms).contains(&((w.0 + w.1) / 2)))
                    .map(|w| w.2.as_str())
                    .collect();
                (!inside.is_empty()).then_some((p, inside))
            })
            .collect();
        println!(
            "  {} words; {} pauses hold the middle of a word",
            words.len(),
            covering.len()
        );
        for (p, inside) in covering {
            println!("    {} - {}: {inside:?}", p.start_ms, p.end_ms);
        }
    }
}
