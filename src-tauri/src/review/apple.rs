//! Apple's name tagger and sound classifier (swift/review.swift). Elsewhere
//! both find nothing.

use super::find::Heard;
use std::ops::Range;

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod bridge {
    use super::*;
    use serde::de::DeserializeOwned;
    use serde::Deserialize;
    use std::ffi::{CStr, CString};
    use std::os::raw::{c_char, c_int};

    extern "C" {
        fn review_names(text: *const c_char, language: *const c_char) -> *mut c_char;
        fn review_sounds(samples: *const f32, count: c_int, labels: *const c_char) -> *mut c_char;
        fn review_free(answer: *mut c_char);
    }

    /// Reads and frees what Swift answered; `None` if it could not.
    fn take<T: DeserializeOwned>(answer: *mut c_char) -> Option<T> {
        if answer.is_null() {
            return None;
        }
        let parsed = serde_json::from_slice(unsafe { CStr::from_ptr(answer) }.to_bytes()).ok();
        unsafe { review_free(answer) };
        parsed
    }

    #[derive(Deserialize)]
    struct Place {
        from: usize,
        to: usize,
    }

    pub fn names(text: &str, language: &str) -> Option<Vec<Range<usize>>> {
        let text = CString::new(text.replace('\0', " ")).ok()?;
        let language = CString::new(language).ok()?;
        let found: Vec<Place> = take(unsafe { review_names(text.as_ptr(), language.as_ptr()) })?;
        Some(found.into_iter().map(|p| p.from..p.to).collect())
    }

    pub fn sounds(samples: &[f32], labels: &[&str]) -> Option<Vec<Heard>> {
        let labels = CString::new(labels.join(",")).ok()?;
        let count = c_int::try_from(samples.len()).ok()?;
        take(unsafe { review_sounds(samples.as_ptr(), count, labels.as_ptr()) })
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub use bridge::{names, sounds};

/// Where the names stand in `text`, in bytes. `language` is a code like "de",
/// or empty to have it recognised. `None` if it cannot be told.
#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
pub fn names(_text: &str, _language: &str) -> Option<Vec<Range<usize>>> {
    None
}

/// How sure the classifier is of `labels` in 16 kHz mono sound.
#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
pub fn sounds(_samples: &[f32], _labels: &[&str]) -> Option<Vec<Heard>> {
    None
}

/// cargo test --locked --lib review::apple -- --ignored --nocapture
#[cfg(all(test, target_os = "macos", target_arch = "aarch64"))]
mod tests {
    use super::*;

    #[test]
    fn german_names_and_unknown_words_are_found() {
        let text = "Wir sind nach Leipzig gezogen, und Herr Keiditz blieb zu Hause.";
        let found: Vec<&str> = names(text, "de")
            .expect("the tagger answers")
            .into_iter()
            .map(|range| &text[range])
            .collect();
        assert!(found.iter().any(|n| n.contains("Leipzig")), "{found:?}");
        assert!(found.iter().any(|n| n.contains("Keiditz")), "{found:?}");
        assert!(!found.contains(&"Hause"), "{found:?}");
    }

    #[test]
    fn silence_has_no_sounds() {
        assert_eq!(
            sounds(&vec![0.0; 16_000 * 6], &["laughter", "cough"]).map(|s| s.len()),
            Some(0)
        );
    }
}
