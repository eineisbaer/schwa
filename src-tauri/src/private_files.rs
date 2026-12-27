//! Keeps what the app stores to the account that runs it.

use std::fs::File;
use std::path::Path;

/// The mask the process started with.
#[cfg(unix)]
static USUAL_MASK: std::sync::OnceLock<u32> = std::sync::OnceLock::new();

/// From now on the process, and the tools it starts, create files that only
/// the owner can read. Call it before there is a second thread.
pub fn create_privately() {
    // SAFETY: only sets the process's file mode mask.
    #[cfg(unix)]
    USUAL_MASK.get_or_init(|| unsafe { libc::umask(0o077) }.into());
}

/// Gives an exported file the access any other app would give it, so that it
/// can be read by others in a shared folder.
pub fn open_as_usual(file: &File) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        let Some(mask) = USUAL_MASK.get() else { return };
        let usual = std::fs::Permissions::from_mode(0o666 & !mask);
        if let Err(error) = file.set_permissions(usual) {
            log::warn!("Could not open an export to others: {error}");
        }
    }
    #[cfg(not(unix))]
    let _ = file;
}

/// Takes everyone else's access from `root` and all that is in it. Links
/// inside are not followed, so nothing outside changes.
pub fn restrict(root: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        // The folder itself may be a link to another disk.
        let mut found = vec![(root.to_path_buf(), std::fs::metadata(root))];
        while let Some((path, metadata)) = found.pop() {
            let Ok(metadata) = metadata else { continue };
            if metadata.is_symlink() {
                continue;
            }
            let mut permissions = metadata.permissions();
            let mode = permissions.mode();
            if mode & 0o077 != 0 {
                permissions.set_mode(mode & !0o077);
                if let Err(error) = std::fs::set_permissions(&path, permissions) {
                    log::warn!("Could not close {} to others: {error}", path.display());
                }
            }
            if metadata.is_dir() {
                let entries = std::fs::read_dir(&path).into_iter().flatten().flatten();
                // An entry's own metadata is that of a link, not of its end.
                found.extend(entries.map(|entry| (entry.path(), entry.metadata())));
            }
        }
    }
    #[cfg(not(unix))]
    let _ = root;
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs::{self, Permissions};
    use std::os::unix::fs::{symlink, PermissionsExt};
    use std::path::PathBuf;

    fn mode(path: &Path) -> u32 {
        fs::symlink_metadata(path).unwrap().permissions().mode() & 0o7777
    }

    fn set(path: &Path, mode: u32) {
        fs::set_permissions(path, Permissions::from_mode(mode)).unwrap();
    }

    fn folder(path: PathBuf) -> PathBuf {
        fs::create_dir(&path).unwrap();
        set(&path, 0o755);
        path
    }

    fn file(path: PathBuf, mode: u32) -> PathBuf {
        fs::write(&path, "text").unwrap();
        set(&path, mode);
        path
    }

    #[test]
    fn new_files_and_folders_are_for_the_owner_alone() {
        create_privately();
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("recordings");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("a.wav"), "sound").unwrap();
        assert_eq!(mode(&dir), 0o700);
        assert_eq!(mode(&dir.join("a.wav")), 0o600);
    }

    #[test]
    fn an_export_is_as_open_as_any_other_file() {
        create_privately();
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("a.wav");
        fs::write(&source, "sound").unwrap();
        assert_eq!(mode(&source), 0o600);

        let saved =
            crate::transcript_export::save_copy(root.path(), "export", "wav", &source).unwrap();

        assert_eq!(mode(&saved), 0o666 & !USUAL_MASK.get().unwrap());
        assert_eq!(mode(&source), 0o600);
    }

    #[test]
    fn what_exists_is_closed_to_others() {
        let temp = tempfile::tempdir().unwrap();
        let root = folder(temp.path().join("data"));
        let recordings = folder(root.join("recordings"));
        let deeper = folder(recordings.join("deeper"));
        let sound = file(deeper.join("a.wav"), 0o644);
        let database = file(root.join("history.db"), 0o666);
        let program = file(root.join("yt-dlp"), 0o755);
        let locked = file(root.join("locked"), 0o444);

        restrict(&root);

        for dir in [&root, &recordings, &deeper] {
            assert_eq!(mode(dir), 0o700, "{}", dir.display());
        }
        assert_eq!(mode(&sound), 0o600);
        assert_eq!(mode(&database), 0o600);
        // The owner keeps what the owner had, no more.
        assert_eq!(mode(&program), 0o700);
        assert_eq!(mode(&locked), 0o400);
    }

    #[test]
    fn a_link_leads_nowhere() {
        let temp = tempfile::tempdir().unwrap();
        let outside = folder(temp.path().join("outside"));
        let theirs = file(outside.join("theirs.txt"), 0o644);
        let root = folder(temp.path().join("data"));
        symlink(&outside, root.join("folder")).unwrap();
        symlink(&theirs, root.join("file")).unwrap();
        symlink(temp.path().join("gone"), root.join("broken")).unwrap();

        restrict(&root);

        assert_eq!(mode(&outside), 0o755);
        assert_eq!(mode(&theirs), 0o644);
        assert_eq!(mode(&root), 0o700);
        assert!(root.join("file").is_symlink());
    }

    /// Someone may keep the whole data folder on another disk.
    #[test]
    fn a_linked_data_folder_is_still_the_data_folder() {
        let temp = tempfile::tempdir().unwrap();
        let real = folder(temp.path().join("real"));
        let sound = file(real.join("a.wav"), 0o644);
        let root = temp.path().join("data");
        symlink(&real, &root).unwrap();

        restrict(&root);

        assert_eq!(mode(&real), 0o700);
        assert_eq!(mode(&sound), 0o600);
    }

    #[test]
    fn a_folder_that_is_not_there_is_left_alone() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("data");
        restrict(&root);
        assert!(!root.exists());
    }
}
