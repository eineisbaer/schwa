//! Hands the sound of the recordings to the window, as `recording://localhost/<name>`.
//!
//! Tauri's asset protocol cuts every range to 1000 KiB. AVFoundation asks for
//! the whole index of an m4a in one range and gives up on a shorter answer, so
//! here a range is answered with exactly the bytes it names.

use crate::managers::history::HistoryManager;
use log::warn;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Arc;
use tauri::http::{header, HeaderValue, Method, Request, Response, StatusCode};
use tauri::{Builder, Manager, Wry};

/// How much an answer holds when the request names no end.
const CUT: u64 = 4 * 1024 * 1024;

pub fn register(builder: Builder<Wry>) -> Builder<Wry> {
    builder.register_asynchronous_uri_scheme_protocol("recording", |context, request, responder| {
        let app = context.app_handle().clone();
        // A long range takes a while to read.
        tauri::async_runtime::spawn_blocking(move || {
            responder.respond(match app.try_state::<Arc<HistoryManager>>() {
                Some(history) => answer(history.recordings_dir(), &request),
                None => empty(StatusCode::SERVICE_UNAVAILABLE),
            });
        });
    })
}

/// What a `Range` header asks of a file.
enum Asked {
    /// These two bytes and all between.
    Exactly(u64, u64),
    /// From here on, with no end named.
    From(u64),
    /// Nothing the file has.
    Outside,
}

/// `None` for a header that is to be ignored, as one with several ranges is.
fn asked(range: &str, size: u64) -> Option<Asked> {
    let number = |text: &str| {
        text.bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| text.parse::<u64>().ok())
            .flatten()
    };
    let (first, last) = range.strip_prefix("bytes=")?.split_once('-')?;
    if first.is_empty() {
        let length = number(last)?.min(size);
        return Some(match length {
            0 => Asked::Outside,
            _ => Asked::Exactly(size - length, size - 1),
        });
    }
    let first = number(first)?;
    let last = match last {
        "" => None,
        last => Some(number(last)?),
    };
    if last.is_some_and(|last| last < first) {
        return None;
    }
    Some(match last {
        _ if first >= size => Asked::Outside,
        Some(last) => Asked::Exactly(first, last.min(size - 1)),
        None => Asked::From(first),
    })
}

fn answer(dir: &Path, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let head = request.method() == Method::HEAD;
    if !head && request.method() != Method::GET {
        let mut response = empty(StatusCode::METHOD_NOT_ALLOWED);
        let allowed = HeaderValue::from_static("GET, HEAD");
        response.headers_mut().insert(header::ALLOW, allowed);
        return response;
    }
    let Some((mut file, size, mime)) = open(dir, request.uri().path()) else {
        return empty(StatusCode::NOT_FOUND);
    };
    // HTTP has a range mean something to GET only.
    let range = request
        .headers()
        .get(header::RANGE)
        .filter(|_| !head)
        .and_then(|range| asked(range.to_str().ok()?, size));
    // The first byte and how many, and whether that is a part to speak of.
    let (start, length, part) = match range {
        Some(Asked::Outside) => {
            let mut response = empty(StatusCode::RANGE_NOT_SATISFIABLE);
            if let Ok(value) = HeaderValue::try_from(format!("bytes */{size}")) {
                response.headers_mut().insert(header::CONTENT_RANGE, value);
            }
            return response;
        }
        Some(Asked::Exactly(first, last)) => (first, last - first + 1, true),
        Some(Asked::From(first)) => (first, (size - first).min(CUT), true),
        None if head || size <= CUT => (0, size, false),
        None => (0, CUT, true),
    };
    let mut body = Vec::new();
    if !head {
        let read = file.seek(SeekFrom::Start(start)).and_then(|_| {
            body.try_reserve_exact(length as usize)?;
            file.take(length).read_to_end(&mut body)
        });
        // A file that has shrunk since must not be passed off as the part.
        if !matches!(read, Ok(read) if read as u64 == length) {
            warn!("Could not read a recording: {read:?}");
            return empty(StatusCode::INTERNAL_SERVER_ERROR);
        }
    }
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, length);
    if part {
        let range = format!("bytes {start}-{}/{size}", start + length - 1);
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, range);
    }
    response
        .body(body)
        .unwrap_or_else(|_| empty(StatusCode::INTERNAL_SERVER_ERROR))
}

/// The recording a path names, its size and its type. Only sound that lies in
/// `dir` itself is found.
fn open(dir: &Path, path: &str) -> Option<(File, u64, &'static str)> {
    let name = decode(path.strip_prefix('/')?)?;
    if name.contains(['/', '\\', '\0']) || name.contains("..") {
        return None;
    }
    let mime = mime_of(&name)?;
    // Followed to the end, so that a link cannot lead elsewhere.
    let file = dir.join(&name).canonicalize().ok()?;
    if file.parent()? != dir.canonicalize().ok()? || !file.is_file() {
        return None;
    }
    let file = File::open(file).ok()?;
    let size = file.metadata().ok()?.len();
    Some((file, size, mime))
}

fn decode(text: &str) -> Option<String> {
    let mut bytes = text.bytes();
    let mut decoded = Vec::with_capacity(text.len());
    while let Some(byte) = bytes.next() {
        decoded.push(match byte {
            b'%' => {
                let mut digit = || char::from(bytes.next()?).to_digit(16);
                (digit()? * 16 + digit()?) as u8
            }
            byte => byte,
        });
    }
    String::from_utf8(decoded).ok()
}

fn mime_of(name: &str) -> Option<&'static str> {
    let (_, extension) = name.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "m4a" | "m4b" | "mp4" => "audio/mp4",
        "webm" => "audio/webm",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "aac" => "audio/aac",
        "aif" | "aiff" => "audio/aiff",
        "caf" => "audio/x-caf",
        "amr" => "audio/amr",
        "wma" => "audio/x-ms-wma",
        "mka" => "audio/x-matroska",
        "mov" => "video/quicktime",
        _ => return None,
    })
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    const MB: usize = 1024 * 1024;

    struct Folder {
        root: tempfile::TempDir,
        recordings: PathBuf,
    }

    fn folder() -> Folder {
        let root = tempfile::tempdir().unwrap();
        let recordings = root.path().join("recordings");
        fs::create_dir(&recordings).unwrap();
        Folder { root, recordings }
    }

    /// Bytes of which no stretch looks like another one nearby.
    fn sound(length: usize) -> Vec<u8> {
        (0..length)
            .map(|i| (i ^ (i >> 8) ^ (i >> 16)) as u8)
            .collect()
    }

    impl Folder {
        fn with(&self, name: &str, length: usize) -> Vec<u8> {
            let bytes = sound(length);
            fs::write(self.recordings.join(name), &bytes).unwrap();
            bytes
        }

        /// `path` is what follows the host, as it arrives: percent-encoded.
        fn ask(&self, method: &str, path: &str, range: Option<&str>) -> Response<Vec<u8>> {
            let mut request = Request::builder()
                .method(method)
                .uri(format!("recording://localhost/{path}"));
            if let Some(range) = range {
                request = request.header("Range", range);
            }
            answer(&self.recordings, &request.body(Vec::new()).unwrap())
        }

        fn get(&self, path: &str, range: Option<&str>) -> Response<Vec<u8>> {
            self.ask("GET", path, range)
        }
    }

    fn header<'a>(response: &'a Response<Vec<u8>>, name: &str) -> Option<&'a str> {
        response
            .headers()
            .get(name)
            .map(|value| value.to_str().unwrap())
    }

    /// A 206 that holds `file[first..=last]` and says so.
    fn assert_part(response: &Response<Vec<u8>>, file: &[u8], first: usize, last: usize) {
        assert_eq!(response.status(), 206);
        assert_eq!(
            header(response, "content-range").unwrap(),
            format!("bytes {first}-{last}/{}", file.len())
        );
        assert_eq!(
            header(response, "content-length").unwrap(),
            (last - first + 1).to_string()
        );
        assert_eq!(response.body().len(), last - first + 1);
        assert!(response.body()[..] == file[first..=last], "other bytes");
    }

    #[test]
    fn a_long_range_arrives_whole() {
        let folder = folder();
        let file = folder.with("a.m4a", 9 * MB);
        // What AVFoundation asked for of a 3 h 22 min recording.
        let response = folder.get("a.m4a", Some("bytes=1304-2096143"));
        assert_part(&response, &file, 1304, 2096143);
        // More than an open-ended range would get.
        let response = folder.get("a.m4a", Some("bytes=5-8388612"));
        assert_part(&response, &file, 5, 8388612);
    }

    #[test]
    fn first_middle_last_and_suffix_ranges() {
        let folder = folder();
        let file = folder.with("a.m4a", 1000);
        for (range, first, last) in [
            ("bytes=0-1", 0, 1),
            ("bytes=0-0", 0, 0),
            ("bytes=400-499", 400, 499),
            ("bytes=999-999", 999, 999),
            ("bytes=900-5000", 900, 999),
            ("bytes=-100", 900, 999),
            ("bytes=-5000", 0, 999),
        ] {
            assert_part(&folder.get("a.m4a", Some(range)), &file, first, last);
        }
        let response = folder.get("a.m4a", Some("bytes=0-1"));
        assert_eq!(header(&response, "accept-ranges"), Some("bytes"));
        assert_eq!(header(&response, "content-type"), Some("audio/mp4"));
    }

    #[test]
    fn an_open_end_is_cut_to_a_few_megabytes() {
        let folder = folder();
        let file = folder.with("a.wav", 9 * MB);
        let cut = CUT as usize;
        assert_part(&folder.get("a.wav", Some("bytes=0-")), &file, 0, cut - 1);
        assert_part(
            &folder.get("a.wav", Some("bytes=100-")),
            &file,
            100,
            100 + cut - 1,
        );
        let near = 9 * MB - 10;
        let response = folder.get("a.wav", Some(&format!("bytes={near}-")));
        assert_part(&response, &file, near, 9 * MB - 1);
    }

    #[test]
    fn without_a_range_a_short_file_is_whole_and_a_long_one_is_cut() {
        let folder = folder();
        let short = folder.with("short.wav", 2 * MB);
        let response = folder.get("short.wav", None);
        assert_eq!(response.status(), 200);
        assert_eq!(header(&response, "content-range"), None);
        assert_eq!(header(&response, "content-length"), Some("2097152"));
        assert!(*response.body() == short);

        let long = folder.with("long.wav", 9 * MB);
        let response = folder.get("long.wav", None);
        assert_part(&response, &long, 0, CUT as usize - 1);
    }

    #[test]
    fn a_range_outside_the_file_is_refused() {
        let folder = folder();
        folder.with("a.wav", 1000);
        folder.with("empty.wav", 0);
        for (name, range, size) in [
            ("a.wav", "bytes=1000-", 1000),
            ("a.wav", "bytes=1000-1001", 1000),
            ("a.wav", "bytes=-0", 1000),
            ("empty.wav", "bytes=0-", 0),
            ("empty.wav", "bytes=-1", 0),
        ] {
            let response = folder.get(name, Some(range));
            assert_eq!(response.status(), 416, "{range}");
            assert_eq!(
                header(&response, "content-range"),
                Some(format!("bytes */{size}").as_str())
            );
            assert!(response.body().is_empty());
        }
        assert_eq!(folder.get("empty.wav", None).status(), 200);
    }

    #[test]
    fn a_range_that_makes_no_sense_is_ignored() {
        let folder = folder();
        let file = folder.with("a.wav", 1000);
        for range in [
            "bytes=5-4",
            "bytes=a-b",
            "bytes=+1-2",
            "bytes=-",
            "bytes=0-1,5-6",
            "items=0-1",
        ] {
            let response = folder.get("a.wav", Some(range));
            assert_eq!(response.status(), 200, "{range}");
            assert!(*response.body() == file, "{range}");
        }
    }

    #[test]
    fn head_tells_the_size_without_the_sound() {
        let folder = folder();
        folder.with("a.mp3", 9 * MB);
        // A range means nothing to HEAD.
        for range in [None, Some("bytes=0-1")] {
            let response = folder.ask("HEAD", "a.mp3", range);
            assert_eq!(response.status(), 200);
            assert_eq!(header(&response, "content-length"), Some("9437184"));
            assert_eq!(header(&response, "content-type"), Some("audio/mpeg"));
            assert_eq!(header(&response, "accept-ranges"), Some("bytes"));
            assert!(response.body().is_empty());
        }
        let response = folder.ask("HEAD", "gone.mp3", None);
        assert_eq!(response.status(), 404);
    }

    #[test]
    fn nothing_but_reading_is_allowed() {
        let folder = folder();
        folder.with("a.wav", 10);
        for method in ["POST", "PUT", "DELETE"] {
            let response = folder.ask(method, "a.wav", None);
            assert_eq!(response.status(), 405);
            assert_eq!(header(&response, "allow"), Some("GET, HEAD"));
        }
        assert!(folder.recordings.join("a.wav").is_file());
    }

    #[test]
    fn every_kind_of_sound_says_what_it_is() {
        let folder = folder();
        for (extension, mime) in [
            ("m4a", "audio/mp4"),
            ("M4A", "audio/mp4"),
            ("m4b", "audio/mp4"),
            ("mp4", "audio/mp4"),
            ("webm", "audio/webm"),
            ("ogg", "audio/ogg"),
            ("oga", "audio/ogg"),
            ("opus", "audio/ogg"),
            ("mp3", "audio/mpeg"),
            ("flac", "audio/flac"),
            ("wav", "audio/wav"),
            ("aac", "audio/aac"),
            ("aif", "audio/aiff"),
            ("aiff", "audio/aiff"),
            ("caf", "audio/x-caf"),
            ("amr", "audio/amr"),
            ("wma", "audio/x-ms-wma"),
            ("mka", "audio/x-matroska"),
            ("mov", "video/quicktime"),
        ] {
            let name = format!("handy-file-1.original.{extension}");
            folder.with(&name, 4);
            let response = folder.get(&name, None);
            assert_eq!(header(&response, "content-type"), Some(mime), "{name}");
        }
    }

    #[test]
    fn only_sound_is_served() {
        let folder = folder();
        for name in [
            "history.db",
            "notes.txt",
            "a.wav.partial",
            "handy-file-1.original",
            "wav",
        ] {
            folder.with(name, 10);
            let response = folder.get(name, None);
            assert_eq!(response.status(), 404, "{name}");
            assert!(response.body().is_empty());
        }
    }

    #[test]
    fn no_name_leads_out_of_the_folder() {
        let folder = folder();
        let outside = folder.root.path().join("secret.wav");
        fs::write(&outside, "secret").unwrap();
        fs::create_dir(folder.recordings.join("sub")).unwrap();
        fs::write(folder.recordings.join("sub/a.wav"), "deeper").unwrap();
        fs::create_dir(folder.recordings.join("folder.wav")).unwrap();
        let absolute = outside.to_str().unwrap().replace('/', "%2F");
        for path in [
            "",
            ".",
            "..",
            "../secret.wav",
            "..%2Fsecret.wav",
            "%2E%2E%2Fsecret.wav",
            "..%5Csecret.wav",
            absolute.as_str(),
            "sub/a.wav",
            "sub%2Fa.wav",
            "sub%5Ca.wav",
            "a..wav",
            "secret.wav%00.wav",
            "%zz.wav",
            "%2",
            "%ff.wav",
            "folder.wav",
        ] {
            let response = folder.get(path, None);
            assert_eq!(response.status(), 404, "{path}");
            assert!(response.body().is_empty(), "{path}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_must_stay_inside_the_folder() {
        use std::os::unix::fs::symlink;
        let folder = folder();
        let outside = folder.root.path().join("secret.wav");
        fs::write(&outside, "secret").unwrap();
        symlink(&outside, folder.recordings.join("out.wav")).unwrap();
        assert_eq!(folder.get("out.wav", None).status(), 404);

        let file = folder.with("a.wav", 10);
        symlink("a.wav", folder.recordings.join("in.wav")).unwrap();
        assert!(*folder.get("in.wav", None).body() == file);

        // Someone may keep the recordings on another disk.
        let linked = Folder {
            recordings: folder.root.path().join("linked"),
            root: folder.root,
        };
        symlink(linked.root.path().join("recordings"), &linked.recordings).unwrap();
        assert!(*linked.get("a.wav", None).body() == file);
    }

    #[test]
    fn a_name_may_hold_umlauts_and_spaces() {
        let folder = folder();
        let file = folder.with("Gespräch über Öl & 100%.m4a", 100);
        let path = "Gespr%C3%A4ch%20%C3%BCber%20%C3%96l%20%26%20100%25.m4a";
        assert_part(&folder.get(path, Some("bytes=10-19")), &file, 10, 19);
    }
}
