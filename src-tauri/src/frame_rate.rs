//! Lets pages render at the display's refresh rate. A WKWebView otherwise holds
//! them near 60 frames per second, and at half that in Low Power Mode. The
//! switch is private API that Apple may remove at any time, so whatever is
//! missing only costs a warning and leaves the default rate.

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject};
use objc2::{msg_send, sel};
use objc2_foundation::{NSArray, NSString};

const FEATURE: &str = "PreferPageRenderingUpdatesNear60FPSEnabled";

/// WebKit's description of the cap, if it can still be found and switched.
fn find_feature() -> Result<Retained<AnyObject>, &'static str> {
    let class = AnyClass::get(c"WKPreferences").ok_or("WKPreferences is missing")?;
    // SAFETY: each private selector is sent only to what says it responds to
    // it, with the types WebKit declares for it.
    unsafe {
        let listed: bool = msg_send![class, respondsToSelector: sel!(_features)];
        let switchable: bool =
            msg_send![class, instancesRespondToSelector: sel!(_setEnabled:forFeature:)];
        if !listed || !switchable {
            return Err("WKPreferences no longer has the feature switches");
        }
        let features: Option<Retained<NSArray<AnyObject>>> = msg_send![class, _features];
        features
            .ok_or("WebKit lists no features")?
            .iter()
            .find(|feature| {
                let named: bool = msg_send![&**feature, respondsToSelector: sel!(key)];
                if !named {
                    return false;
                }
                let key: Option<Retained<NSString>> = msg_send![&**feature, key];
                key.is_some_and(|key| key.to_string() == FEATURE)
            })
            .ok_or("WebKit no longer has the 60 FPS feature")
    }
}

/// `preferences` must be a `WKPreferences`.
unsafe fn remove_cap(preferences: &AnyObject) -> Result<(), &'static str> {
    let feature = find_feature()?;
    let _: () = msg_send![preferences, _setEnabled: false, forFeature: &*feature];
    Ok(())
}

/// A plugin, so that every window gets it, the recording overlay included.
pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("frame-rate")
        .on_webview_ready(|webview| {
            let result = webview.with_webview(|platform| {
                // SAFETY: `inner` is this window's WKWebView, and `with_webview`
                // runs on the main thread.
                let removed = unsafe {
                    match platform.inner().cast::<AnyObject>().as_ref() {
                        Some(view) => {
                            let configuration: Retained<AnyObject> = msg_send![view, configuration];
                            let preferences: Retained<AnyObject> =
                                msg_send![&*configuration, preferences];
                            remove_cap(&preferences)
                        }
                        None => Err("there is no WKWebView"),
                    }
                };
                if let Err(reason) = removed {
                    log::warn!("Pages stay capped near 60 FPS: {reason}");
                }
            });
            if let Err(e) = result {
                log::warn!("Pages stay capped near 60 FPS: {e}");
            }
        })
        .build()
}
