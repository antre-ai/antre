//! The card that every outside page shows, and the answer that carries it.

use {
    askama::Template,
    http::{HeaderMap, HeaderName, HeaderValue, Response, StatusCode, header},
};

use super::{
    Language,
    texts::{Message, OfflineTexts},
};

const TOKENS: &str = include_str!("tokens.css");
const STYLE: &str = include_str!("page.css");
const THEME_SCRIPT: &str = include_str!("theme.js");
const SCRIPT: &str = include_str!("page.js");
/// The mark of `icons/icon.svg`, for a page that loads no image.
pub const ICON: &str = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'%3E%3Crect width='512' height='512' rx='120' fill='%230d1214'/%3E%3Cg transform='translate(96 88) scale(10)'%3E%3Cpath d='M7 25.5V16a9 9 0 0 1 18 0v9.5M4 25.5h24' fill='none' stroke='%23f0f5f6' stroke-width='3.2' stroke-linecap='round'/%3E%3Ccircle cx='16' cy='20' r='2.6' fill='%23e9b04f'/%3E%3C/g%3E%3C/svg%3E";
/// Reloads the page, with or without scripts.
const SAME_PAGE: &str = "";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutsidePage {
    NotFound,
    ServerError,
    SetupRequired,
    Offline,
    /// The service the user signed in with gave access to Antre.
    SignedIn(PageServer),
    SignInFailed(SignInFailure, PageServer),
    /// Same page for a share that never existed, was revoked, or needs a key.
    ShareNotFound,
}

/// Who answers when a service sends the browser back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageServer {
    Antre,
    /// Lives for one sign-in, at an address where the application is not.
    Callback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignInFailure {
    /// The service said no, or the user did.
    Refused,
    /// The service sent neither a code nor a refusal.
    Incomplete,
    /// The answer does not match a sign-in that is waiting.
    Expired,
    NotFinished,
}

struct Action {
    href: &'static str,
    label: &'static str,
}

/// The content of a page in one language.
struct View {
    language: Language,
    title: &'static str,
    paragraphs: Vec<&'static str>,
    action: Option<Action>,
    status: Option<&'static OfflineTexts>,
    note: Option<&'static str>,
}

#[derive(Template)]
#[template(path = "outside_page.html")]
struct OutsidePageTemplate<'a> {
    view: &'a View,
    others: &'a [View],
    nonce: &'a str,
    icon: &'a str,
    tokens: &'a str,
    style: &'a str,
    theme_script: &'a str,
    script: &'a str,
    closes: bool,
}

impl OutsidePageTemplate<'_> {
    /// Parts of a text, with whether each is code.
    fn spans<'t>(&self, text: &'t str) -> impl Iterator<Item = (bool, &'t str)> + use<'t> {
        text.split('`')
            .enumerate()
            .map(|(index, part)| (index % 2 == 1, part))
            .filter(|(_, part)| !part.is_empty())
    }
}

impl View {
    fn new(page: OutsidePage, language: Language) -> Self {
        let texts = language.texts();
        let link = |href, label| Some(Action { href, label });
        let back = |server| match server {
            PageServer::Antre => link("/", texts.actions.back),
            PageServer::Callback => None,
        };
        let says = |message: &'static Message, action| Self {
            language,
            title: message.title,
            paragraphs: message.paragraphs.to_vec(),
            action,
            status: None,
            note: None,
        };
        match page {
            OutsidePage::NotFound => says(&texts.not_found, link("/", texts.actions.back)),
            OutsidePage::ServerError => {
                says(&texts.server_error, link(SAME_PAGE, texts.actions.retry))
            },
            OutsidePage::SetupRequired => Self {
                note: Some(texts.setup_required_note),
                ..says(
                    &texts.setup_required,
                    link("/onboarding", texts.actions.continue_setup),
                )
            },
            OutsidePage::Offline => Self {
                status: Some(&texts.offline),
                ..says(&texts.offline.message, link(SAME_PAGE, texts.actions.retry))
            },
            OutsidePage::SignedIn(server) => says(&texts.sign_in.done, back(server)),
            OutsidePage::SignInFailed(failure, server) => {
                let reason = match failure {
                    SignInFailure::Refused => texts.sign_in.refused,
                    SignInFailure::Incomplete => texts.sign_in.incomplete,
                    SignInFailure::Expired => texts.sign_in.expired,
                    SignInFailure::NotFinished => texts.sign_in.not_finished,
                };
                Self {
                    language,
                    title: texts.sign_in.failed_title,
                    paragraphs: vec![reason, texts.sign_in.start_again],
                    action: back(server),
                    status: None,
                    note: None,
                }
            },
            OutsidePage::ShareNotFound => {
                says(&texts.share_not_found, link("/", texts.actions.open))
            },
        }
    }
}

impl OutsidePage {
    #[must_use]
    pub const fn status(self) -> StatusCode {
        match self {
            Self::NotFound | Self::ShareNotFound => StatusCode::NOT_FOUND,
            Self::ServerError => StatusCode::INTERNAL_SERVER_ERROR,
            Self::SignInFailed(..) => StatusCode::BAD_REQUEST,
            Self::SetupRequired | Self::Offline | Self::SignedIn(_) => StatusCode::OK,
        }
    }

    /// The whole answer to a request: its policy lets in the style and scripts of the page only.
    #[must_use]
    pub fn respond(self, request: &HeaderMap) -> Response<String> {
        let nonce = uuid::Uuid::new_v4().simple().to_string();
        let policy = format!(
            "default-src 'none'; style-src 'nonce-{nonce}'; script-src 'nonce-{nonce}'; \
             img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        );
        let mut response = Response::new(self.html(Language::of_request(request), &nonce));
        *response.status_mut() = self.status();
        let headers = response.headers_mut();
        for (name, value) in [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            // The service worker stores the offline page and asks for it again when it changes.
            (header::CACHE_CONTROL, match self {
                Self::Offline => "no-cache",
                _ => "no-store",
            }),
            // The address can hold the code of a sign-in or the key of a share.
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (HeaderName::from_static("x-robots-tag"), "noindex"),
        ] {
            headers.insert(name, HeaderValue::from_static(value));
        }
        if let Ok(policy) = HeaderValue::from_str(&policy) {
            headers.insert(header::CONTENT_SECURITY_POLICY, policy);
        }
        response
    }

    /// The page in `language`, with the others beside it for the language stored by the browser.
    fn html(self, language: Language, nonce: &str) -> String {
        let view = View::new(self, language);
        let others: Vec<View> = Language::ALL
            .into_iter()
            .filter(|other| *other != language)
            .map(|other| View::new(self, other))
            .collect();
        let template = OutsidePageTemplate {
            view: &view,
            others: &others,
            nonce,
            icon: ICON,
            tokens: TOKENS,
            style: STYLE,
            theme_script: THEME_SCRIPT,
            script: SCRIPT,
            closes: matches!(self, Self::SignedIn(_)),
        };
        template.render().unwrap_or_else(|error| {
            tracing::error!(%error, page = ?self, "failed to render an outside page");
            view.title.to_owned()
        })
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    const PAGES: [OutsidePage; 12] = [
        OutsidePage::NotFound,
        OutsidePage::ServerError,
        OutsidePage::SetupRequired,
        OutsidePage::Offline,
        OutsidePage::ShareNotFound,
        OutsidePage::SignedIn(PageServer::Antre),
        OutsidePage::SignedIn(PageServer::Callback),
        OutsidePage::SignInFailed(SignInFailure::Refused, PageServer::Antre),
        OutsidePage::SignInFailed(SignInFailure::Incomplete, PageServer::Antre),
        OutsidePage::SignInFailed(SignInFailure::Expired, PageServer::Callback),
        OutsidePage::SignInFailed(SignInFailure::Expired, PageServer::Antre),
        OutsidePage::SignInFailed(SignInFailure::NotFinished, PageServer::Antre),
    ];

    fn request(language: &'static str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(header::ACCEPT_LANGUAGE, HeaderValue::from_static(language));
        headers
    }

    fn header<'r>(response: &'r Response<String>, name: &str) -> &'r str {
        response.headers().get(name).unwrap().to_str().unwrap()
    }

    /// What a reader without scripts sees.
    fn shown(html: &str) -> &str {
        let start = html.find("<main").unwrap();
        &html[start..html.find("</main>").unwrap()]
    }

    #[test]
    fn every_page_has_its_status() {
        for (page, status) in [
            (OutsidePage::NotFound, 404),
            (OutsidePage::ShareNotFound, 404),
            (OutsidePage::ServerError, 500),
            (OutsidePage::SetupRequired, 200),
            (OutsidePage::Offline, 200),
            (OutsidePage::SignedIn(PageServer::Antre), 200),
            (
                OutsidePage::SignInFailed(SignInFailure::Refused, PageServer::Callback),
                400,
            ),
        ] {
            assert_eq!(
                page.respond(&HeaderMap::new()).status().as_u16(),
                status,
                "{page:?}"
            );
        }
    }

    #[test]
    fn speaks_the_language_of_the_request_and_carries_the_others() {
        let response = OutsidePage::NotFound.respond(&request("fr-CH, en;q=0.5"));
        let html = response.body();
        assert!(html.contains("<html lang=\"fr\">"));
        assert!(html.contains("<title>Page introuvable — Antre</title>"));
        assert!(shown(html).contains("Retour à Antre"));
        assert!(!shown(html).contains("Page not found"));
        for (tag, title) in [
            ("en", "Page not found"),
            ("zh", "找不到页面"),
            ("zh-TW", "找不到頁面"),
        ] {
            assert!(html.contains(&format!(
                "<template lang=\"{tag}\" data-title=\"{title} — Antre\">"
            )));
        }
        assert!(!html.contains("<template lang=\"fr\""));
    }

    #[test]
    fn the_policy_lets_in_what_the_page_carries_and_nothing_else() {
        for page in PAGES {
            let response = page.respond(&HeaderMap::new());
            let policy = header(&response, "content-security-policy");
            let nonce = policy
                .split("style-src 'nonce-")
                .nth(1)
                .and_then(|rest| rest.split('\'').next())
                .unwrap();
            assert!(policy.contains(&format!("script-src 'nonce-{nonce}'")));
            assert!(policy.starts_with("default-src 'none';"));
            assert!(!policy.contains("unsafe"));

            let html = response.body();
            let allowed = format!("nonce=\"{nonce}\"");
            assert_eq!(html.matches("<style").count(), 1, "{page:?}");
            assert_eq!(html.matches("<script").count(), 2, "{page:?}");
            assert_eq!(html.matches(&allowed).count(), 3, "{page:?}");
            assert!(!html.contains(" style="), "{page:?}");
            assert!(!html.contains(" src="), "{page:?}");
            assert!(!html.contains("rel=\"stylesheet\""), "{page:?}");
        }
    }

    #[test]
    fn each_answer_has_a_nonce_of_its_own() {
        let policy = || {
            header(
                &OutsidePage::Offline.respond(&HeaderMap::new()),
                "content-security-policy",
            )
            .to_owned()
        };
        assert_ne!(policy(), policy());
    }

    #[test]
    fn answers_are_not_kept_nor_indexed_and_do_not_leak_their_address() {
        for page in PAGES {
            let response = page.respond(&HeaderMap::new());
            let expected = if page == OutsidePage::Offline {
                "no-cache"
            } else {
                "no-store"
            };
            assert_eq!(header(&response, "cache-control"), expected, "{page:?}");
            assert_eq!(header(&response, "referrer-policy"), "no-referrer");
            assert_eq!(header(&response, "x-robots-tag"), "noindex");
        }
    }

    #[test]
    fn every_page_says_something_and_has_one_action_at_most() {
        for page in PAGES {
            for language in Language::ALL {
                let html = page.html(language, "n");
                let shown = shown(&html);
                assert_eq!(shown.matches("<h1>").count(), 1, "{page:?} {language:?}");
                assert!(shown.matches("<p>").count() >= 1, "{page:?} {language:?}");
                let actions = usize::from(!matches!(
                    page,
                    OutsidePage::SignedIn(PageServer::Callback)
                        | OutsidePage::SignInFailed(_, PageServer::Callback)
                ));
                assert_eq!(
                    shown.matches("class=\"action\"").count(),
                    actions,
                    "{page:?}"
                );
                assert!(!shown.contains('`'), "{page:?} {language:?}");
            }
        }
    }

    #[test]
    fn backticks_become_code() {
        let html = OutsidePage::SetupRequired.html(Language::English, "n");
        assert!(shown(&html).contains("<code>docker compose logs antre</code>"));
        assert!(
            shown(&html).contains("On its machine, <code>antre auth reset-password</code> lets")
        );
        assert!(shown(&html).contains("href=\"/onboarding\""));
    }

    #[test]
    fn only_a_finished_sign_in_closes_its_window() {
        for page in PAGES {
            let html = page.html(Language::English, "n");
            assert_eq!(
                html.contains("<main class=\"card\" data-close>"),
                matches!(page, OutsidePage::SignedIn(_)),
                "{page:?}"
            );
        }
    }

    #[test]
    fn the_stylesheet_uses_tokens_that_exist() {
        for usage in STYLE.split("var(").skip(1) {
            let name = usage.split([')', ',']).next().unwrap();
            assert!(
                TOKENS.contains(&format!("  {name}: ")),
                "{name} is missing: run `npm run build:theme`"
            );
        }
    }
}
