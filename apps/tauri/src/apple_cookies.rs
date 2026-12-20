//! The web view's cookie store on Apple systems, without waiting on the
//! main run loop.
//!
//! wry runs the main run loop until the store answers. Called while a page
//! loads, that re-enters tao's event loop, which aborts the app on iOS
//! (`tao/src/platform_impl/ios/app_state.rs`, "unexpected state"). Here the
//! store is asked on the main thread and answers on this one.
#![allow(unsafe_code)]

use std::{ptr::NonNull, sync::mpsc, time::Duration};

use {
    block2::RcBlock,
    cookie::Cookie,
    objc2::{msg_send, rc::Retained, runtime::AnyObject},
    objc2_foundation::{
        NSArray, NSHTTPCookie, NSHTTPCookieDomain, NSHTTPCookieMaximumAge, NSHTTPCookieName,
        NSHTTPCookiePath, NSHTTPCookiePropertyKey, NSHTTPCookieSecure, NSHTTPCookieValue,
        NSHTTPCookieVersion, NSMutableDictionary, NSString, ns_string,
    },
    objc2_web_kit::{WKHTTPCookieStore, WKWebViewConfiguration},
    tauri::WebviewWindow,
};

/// Long enough for a busy store, short enough not to hang a navigation.
const ANSWER_WITHIN: Duration = Duration::from_secs(3);

/// Runs `ask` with the store on the main thread; it sends one answer.
/// Not on the main thread: it would wait for itself.
fn ask_store<T: Send + 'static>(
    window: &WebviewWindow,
    ask: impl FnOnce(Retained<WKHTTPCookieStore>, mpsc::Sender<T>) + Send + 'static,
) -> Option<T> {
    let (answer, answered) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let view = webview.inner().cast::<AnyObject>();
            // SAFETY: on Apple systems `inner` is the WKWebView, alive for
            // this call, which Tauri runs on the main thread.
            let store = unsafe {
                let Some(view) = view.as_ref() else {
                    return;
                };
                let configuration: Retained<WKWebViewConfiguration> =
                    msg_send![view, configuration];
                configuration.websiteDataStore().httpCookieStore()
            };
            ask(store, answer);
        })
        .ok()?;
    answered.recv_timeout(ANSWER_WITHIN).ok()
}

/// Every cookie of the store.
#[cfg_attr(desktop, allow(dead_code))]
pub fn all(window: &WebviewWindow) -> Option<Vec<Cookie<'static>>> {
    ask_store(window, move |store, answer| {
        let block = RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
            // SAFETY: the store passes a valid array for this call.
            let cookies = unsafe { cookies.as_ref() };
            let _ = answer.send(cookies.iter().map(|cookie| to_cookie(&cookie)).collect());
        });
        // SAFETY: the block is copied by the store and kept until it answers.
        unsafe { store.getAllCookies(&block) };
    })
}

/// Delete the cookies named `name` that `host` sends. Whether the store
/// answered.
pub fn delete(window: &WebviewWindow, host: &str, name: &str) -> bool {
    let (host, name) = (host.to_owned(), name.to_owned());
    ask_store(window, move |store, answer| {
        let owner = store.clone();
        let block = RcBlock::new(move |cookies: NonNull<NSArray<NSHTTPCookie>>| {
            // SAFETY: the store passes a valid array for this call.
            let cookies = unsafe { cookies.as_ref() };
            for cookie in cookies.iter() {
                let sent = crate::session::belongs_to(&to_cookie(&cookie), &host);
                if sent && cookie.name().to_string() == name {
                    // SAFETY: deleting a cookie the store just gave.
                    unsafe { owner.deleteCookie_completionHandler(&cookie, None) };
                }
            }
            let _ = answer.send(());
        });
        // SAFETY: as in `all`.
        unsafe { store.getAllCookies(&block) };
    })
    .is_some()
}

/// Store `cookie`. Whether the store answered.
pub fn set(window: &WebviewWindow, cookie: &Cookie<'_>) -> bool {
    let properties = Properties::of(cookie);
    ask_store(window, move |store, answer| {
        let Some(cookie) = properties.build() else {
            return;
        };
        let block = RcBlock::new(move || {
            let _ = answer.send(());
        });
        // SAFETY: the cookie and the block are kept by the store.
        unsafe { store.setCookie_completionHandler(&cookie, Some(&block)) };
    })
    .is_some()
}

/// What a cookie is made of, sent to the main thread as plain values.
struct Properties {
    name: String,
    value: String,
    domain: String,
    path: String,
    secure: bool,
    max_age: Option<i64>,
}

impl Properties {
    fn of(cookie: &Cookie<'_>) -> Self {
        Self {
            name: cookie.name().to_owned(),
            value: cookie.value().to_owned(),
            domain: cookie.domain().unwrap_or_default().to_owned(),
            path: cookie.path().unwrap_or("/").to_owned(),
            secure: cookie.secure().unwrap_or(false),
            max_age: cookie.max_age().map(|age| age.whole_seconds()),
        }
    }

    fn build(&self) -> Option<Retained<NSHTTPCookie>> {
        let (name, value) = (
            NSString::from_str(&self.name),
            NSString::from_str(&self.value),
        );
        let (domain, path) = (
            NSString::from_str(&self.domain),
            NSString::from_str(&self.path),
        );
        // SAFETY: the keys are Foundation constants.
        let properties: Retained<NSMutableDictionary<NSHTTPCookiePropertyKey, AnyObject>> = unsafe {
            NSMutableDictionary::from_slices(
                &[
                    NSHTTPCookieName,
                    NSHTTPCookieValue,
                    NSHTTPCookieDomain,
                    NSHTTPCookiePath,
                ],
                &[&*name, &*value, &*domain, &*path],
            )
        };
        let truth = |on: bool| {
            if on {
                ns_string!("TRUE")
            } else {
                ns_string!("FALSE")
            }
        };
        // SAFETY: as above; `HttpOnly` has no public constant.
        unsafe {
            properties.insert(NSHTTPCookieSecure, truth(self.secure));
            properties.insert(ns_string!("HttpOnly"), truth(true));
            if let Some(age) = self.max_age {
                properties.insert(
                    NSHTTPCookieMaximumAge,
                    &*NSString::from_str(&age.to_string()),
                );
                properties.insert(NSHTTPCookieVersion, ns_string!("1"));
            }
            NSHTTPCookie::cookieWithProperties(&properties)
        }
    }
}

fn to_cookie(cookie: &NSHTTPCookie) -> Cookie<'static> {
    Cookie::build((cookie.name().to_string(), cookie.value().to_string()))
        .domain(cookie.domain().to_string())
        .path(cookie.path().to_string())
        .http_only(cookie.isHTTPOnly())
        .secure(cookie.isSecure())
        .build()
}
