//! Languages of the application, and the choice of one from what a browser asks for.

use http::{HeaderMap, header::ACCEPT_LANGUAGE};

/// The languages of the web application (`supportedLocales` in `i18n.ts`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Language {
    #[default]
    English,
    French,
    Chinese,
    TraditionalChinese,
}

impl Language {
    pub const ALL: [Self; 4] = [
        Self::English,
        Self::French,
        Self::Chinese,
        Self::TraditionalChinese,
    ];

    /// Value of `lang` in HTML, and of the language the application stores.
    #[must_use]
    pub const fn tag(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::French => "fr",
            Self::Chinese => "zh",
            Self::TraditionalChinese => "zh-TW",
        }
    }

    /// Value of `og:locale`.
    #[must_use]
    pub const fn open_graph(self) -> &'static str {
        match self {
            Self::English => "en_US",
            Self::French => "fr_FR",
            Self::Chinese => "zh_CN",
            Self::TraditionalChinese => "zh_TW",
        }
    }

    /// The preferred language of the request that Antre speaks, else English.
    #[must_use]
    pub fn of_request(headers: &HeaderMap) -> Self {
        headers
            .get(ACCEPT_LANGUAGE)
            .and_then(|value| value.to_str().ok())
            .and_then(Self::from_accept_language)
            .unwrap_or_default()
    }

    fn from_accept_language(header: &str) -> Option<Self> {
        let mut best: Option<(Self, f32)> = None;
        for entry in header.split(',') {
            let mut parts = entry.split(';').map(str::trim);
            let Some(language) = parts.next().and_then(Self::from_tag) else {
                continue;
            };
            let quality = parts
                .find_map(|part| part.strip_prefix("q="))
                .map_or(1.0, |value| value.trim().parse().unwrap_or(0.0));
            let beats = best.is_none_or(|(_, best_quality)| quality > best_quality);
            if quality > 0.0 && beats {
                best = Some((language, quality));
            }
        }
        best.map(|(language, _)| language)
    }

    fn from_tag(tag: &str) -> Option<Self> {
        let tag = tag.to_ascii_lowercase().replace('_', "-");
        let mut subtags = tag.split('-');
        match subtags.next()? {
            "en" => Some(Self::English),
            "fr" => Some(Self::French),
            "zh" => Some(match subtags.next() {
                Some("tw" | "hk" | "mo" | "hant") => Self::TraditionalChinese,
                _ => Self::Chinese,
            }),
            _ => None,
        }
    }
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {super::*, http::HeaderValue};

    fn asked(header: &str) -> Language {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_str(header).unwrap());
        Language::of_request(&headers)
    }

    #[test]
    fn takes_the_preferred_language_that_is_spoken() {
        assert_eq!(asked("fr"), Language::French);
        assert_eq!(asked("fr-CH, fr;q=0.9, en;q=0.8"), Language::French);
        assert_eq!(asked("de, en;q=0.5, fr;q=0.9"), Language::French);
        assert_eq!(asked("en-GB,fr;q=0.9"), Language::English);
    }

    #[test]
    fn tells_the_two_chinese_scripts_apart() {
        assert_eq!(asked("zh-CN,zh;q=0.9"), Language::Chinese);
        assert_eq!(asked("zh-Hans-HK"), Language::Chinese);
        assert_eq!(asked("zh"), Language::Chinese);
        assert_eq!(asked("zh-TW"), Language::TraditionalChinese);
        assert_eq!(asked("zh-hk;q=0.8"), Language::TraditionalChinese);
        assert_eq!(asked("zh-Hant-MO"), Language::TraditionalChinese);
    }

    #[test]
    fn falls_back_to_english() {
        assert_eq!(Language::of_request(&HeaderMap::new()), Language::English);
        for header in ["", "*", "de, es;q=0.5", "fr;q=0", "fr;q=nope", ";;,,;q=1"] {
            assert_eq!(asked(header), Language::English, "{header:?}");
        }
    }

    #[test]
    fn ignores_a_header_that_is_not_text() {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_bytes(b"fr\xff").unwrap());
        assert_eq!(Language::of_request(&headers), Language::English);
    }
}
