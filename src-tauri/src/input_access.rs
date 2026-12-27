//! Whether macOS lets Schwa see its shortcut in every app and paste into them.
//!
//! From macOS 27.3 this is granted under System & App Protection Override, for
//! everything or for chosen apps only. With chosen apps `AXIsProcessTrusted()`
//! still says yes, but the shortcut gets no keys and sent keystrokes are
//! dropped, so that counts as [`Limited`]. Follows Handy's pull request 2559.
//!
//! [`Limited`]: InputAccess::Limited

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::AppHandle;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "lowercase")]
pub enum InputAccess {
    /// Any shortcut, and pasting into any app. Always, off macOS.
    Full,
    /// Only for apps the person chose, which is not enough for either.
    Limited,
    None,
}

/// Asks macOS each time, so a grant shows while Schwa runs.
#[tauri::command]
#[specta::specta]
pub fn get_input_access() -> InputAccess {
    imp::current()
}

/// Whether this macOS (27.3 and later) never asks by itself: the person adds
/// Schwa to the list with + and chooses to override the protections.
#[tauri::command]
#[specta::specta]
pub fn uses_protection_override() -> bool {
    imp::uses_protection_override()
}

/// Opens System Settings at the list where this is allowed.
#[tauri::command]
#[specta::specta]
pub fn open_input_access_settings() -> Result<(), String> {
    imp::open_settings()
}

/// Makes the main window narrow and keeps it at the right edge, above System
/// Settings, while it shows what to press there. Ending it puts the window back.
#[tauri::command]
#[specta::specta]
pub fn show_beside_settings(app: AppHandle, beside: bool) -> Result<(), String> {
    imp::show_beside_settings(&app, beside)
}

/// `all_apps` is `None` before macOS 27.3, where trust has no limited form.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn classify(trusted: bool, all_apps: Option<bool>) -> InputAccess {
    match (trusted, all_apps) {
        (false, _) => InputAccess::None,
        (true, Some(false)) => InputAccess::Limited,
        (true, _) => InputAccess::Full,
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::{classify, InputAccess};
    use crate::utils::MAIN_WINDOW_MIN_SIZE;
    use std::ffi::{c_char, c_void, CStr};
    use std::sync::{Mutex, OnceLock, PoisonError};
    use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize};

    type CfRef = *const c_void;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
        fn AXIsProcessTrustedWithOptions(options: CfRef) -> u8;
        static kAXTrustedCheckOptionPrompt: CfRef;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFDictionaryCreate(
            allocator: CfRef,
            keys: *const CfRef,
            values: *const CfRef,
            count: isize,
            key_callbacks: CfRef,
            value_callbacks: CfRef,
        ) -> CfRef;
        fn CFRelease(value: CfRef);
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        static kCFBooleanTrue: CfRef;
    }

    fn is_trusted_with(key: CfRef, value: CfRef) -> bool {
        // SAFETY: both are CF objects the frameworks never release, and the
        // dictionary is released once, after its only use.
        unsafe {
            let options = CFDictionaryCreate(
                std::ptr::null(),
                &key,
                &value,
                1,
                std::ptr::addr_of!(kCFTypeDictionaryKeyCallBacks),
                std::ptr::addr_of!(kCFTypeDictionaryValueCallBacks),
            );
            if options.is_null() {
                return false;
            }
            let trusted = AXIsProcessTrustedWithOptions(options) != 0;
            CFRelease(options);
            trusted
        }
    }

    /// The option and value that ask about every app. New in macOS 27.3, so
    /// they are looked up: older systems lack them, and older SDKs cannot link.
    fn all_apps_option() -> Option<(CfRef, CfRef)> {
        fn constant(name: &CStr) -> Option<usize> {
            // SAFETY: the symbol, if there, is a global CFStringRef.
            unsafe {
                let symbol =
                    libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr() as *const c_char) as *const CfRef;
                (!symbol.is_null())
                    .then(|| *symbol as usize)
                    .filter(|value| *value != 0)
            }
        }
        static OPTION: OnceLock<Option<(usize, usize)>> = OnceLock::new();
        OPTION
            .get_or_init(|| {
                Some((
                    constant(c"kAXTrustedCheckOptionTargetBundleIdentifier")?,
                    constant(c"kAXTrustedCheckTargetAllApplications")?,
                ))
            })
            .map(|(key, value)| (key as CfRef, value as CfRef))
    }

    pub fn current() -> InputAccess {
        // SAFETY: takes nothing and only reads this process's trust.
        let trusted = unsafe { AXIsProcessTrusted() } != 0;
        let all_apps = trusted
            .then(all_apps_option)
            .flatten()
            .map(|(key, value)| is_trusted_with(key, value));
        classify(trusted, all_apps)
    }

    pub fn uses_protection_override() -> bool {
        use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};
        NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
            majorVersion: 27,
            minorVersion: 3,
            patchVersion: 0,
        })
    }

    pub fn open_settings() -> Result<(), String> {
        if current() == InputAccess::None {
            // From 27.3 this shows nothing, but it puts Schwa among the apps
            // that asked lately, behind the + under the list.
            // SAFETY: both are framework constants.
            unsafe { is_trusted_with(kAXTrustedCheckOptionPrompt, kCFBooleanTrue) };
        }
        // The address kept its name; from 27.3 it leads to the new list.
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Failed to open System Settings: {e}"))
    }

    /// As wide as the steps need, so that little of System Settings is covered.
    const BESIDE_SIZE: LogicalSize<f64> = LogicalSize::new(420.0, 700.0);

    /// Where the window was and how large; `None` while it is its usual self.
    static BEFORE: Mutex<Option<(PhysicalPosition<i32>, PhysicalSize<u32>)>> = Mutex::new(None);

    pub fn show_beside_settings(app: &AppHandle, beside: bool) -> Result<(), String> {
        let window = app
            .get_webview_window("main")
            .ok_or("Main window not found")?;
        let fail = |e: tauri::Error| format!("Failed to move the window: {e}");
        let mut before = BEFORE.lock().unwrap_or_else(PoisonError::into_inner);
        if beside {
            // A full screen has no room beside it.
            if before.is_some() || window.is_fullscreen().map_err(fail)? {
                return Ok(());
            }
            let Some(monitor) = window.current_monitor().map_err(fail)? else {
                return Ok(());
            };
            *before = Some((
                window.outer_position().map_err(fail)?,
                window.inner_size().map_err(fail)?,
            ));
            window.set_min_size(Some(BESIDE_SIZE)).map_err(fail)?;
            window.set_size(BESIDE_SIZE).map_err(fail)?;
            window.set_always_on_top(true).map_err(fail)?;
            let area = monitor.work_area();
            let width = BESIDE_SIZE.to_physical::<i32>(monitor.scale_factor()).width;
            let x = area.position.x + area.size.width as i32 - width;
            window
                .set_position(PhysicalPosition::new(x, area.position.y))
                .map_err(fail)?;
        } else if let Some((position, size)) = before.take() {
            window.set_always_on_top(false).map_err(fail)?;
            window.set_size(size).map_err(fail)?;
            window.set_position(position).map_err(fail)?;
            let (width, height) = MAIN_WINDOW_MIN_SIZE;
            window
                .set_min_size(Some(LogicalSize::new(width, height)))
                .map_err(fail)?;
            window.set_focus().map_err(fail)?;
        }
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::InputAccess;
    use tauri::AppHandle;

    pub fn current() -> InputAccess {
        InputAccess::Full
    }

    pub fn uses_protection_override() -> bool {
        false
    }

    pub fn open_settings() -> Result<(), String> {
        Err("These settings are only on macOS".to_string())
    }

    pub fn show_beside_settings(_app: &AppHandle, _beside: bool) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chosen_apps_do_not_count_as_access() {
        assert_eq!(classify(true, Some(false)), InputAccess::Limited);
        assert_eq!(classify(true, Some(true)), InputAccess::Full);
        assert_eq!(classify(false, Some(false)), InputAccess::None);
    }

    #[test]
    fn trust_alone_is_enough_before_27_3() {
        assert_eq!(classify(true, None), InputAccess::Full);
        assert_eq!(classify(false, None), InputAccess::None);
    }
}
