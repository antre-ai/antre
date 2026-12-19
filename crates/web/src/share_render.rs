//! Share page rendering: the HTML page of a shared conversation and its social image.

use {
    antre_common::outside_page::{ICON, Language, texts::ShareTexts},
    antre_gateway::share_store::{
        ShareSnapshot, ShareVisibility, SharedMapLinks, SharedMessage, SharedMessageRole,
    },
    askama::Template,
    base64::Engine as _,
    chrono::{DateTime, Local, TimeZone, Utc},
    std::collections::BTreeMap,
};

use crate::templates::script_safe_json;

/// What the page shows around the messages.
pub(crate) struct SharePage<'a> {
    pub snapshot: &'a ShareSnapshot,
    pub identity: &'a antre_config::ResolvedIdentity,
    pub visibility: ShareVisibility,
    pub view_count: u64,
    /// Absolute or origin-relative address of the social image.
    pub image_url: &'a str,
    pub asset_prefix: &'a str,
    pub language: Language,
}

impl SharePage<'_> {
    /// The whole conversation, escaped: the page is complete without scripts.
    pub(crate) fn render(&self) -> crate::Result<String> {
        let assistant_label = assistant_label(self.identity);
        let texts = &self.language.texts().share;
        let languages: BTreeMap<_, _> = Language::ALL
            .iter()
            .map(|&language| (language.tag(), self.script_texts(language)))
            .collect();
        let written = self.script_texts(self.language);
        let template = ShareHtmlTemplate {
            language: self.language,
            texts,
            views: &written.views,
            visibility: written.visibility,
            meta: ShareMeta::new(self.identity, self.snapshot, texts),
            icon: ICON,
            image_url: self.image_url,
            asset_prefix: self.asset_prefix,
            session_label: session_label(self.snapshot),
            assistant_label: &assistant_label,
            messages: message_views(self.snapshot, self.identity),
            languages_json: &script_safe_json(&languages),
        };
        template
            .render()
            .map_err(|e| crate::Error::message(format!("failed to render share template: {e}")))
    }

    fn script_texts(&self, language: Language) -> ScriptTexts {
        let texts = &language.texts().share;
        ScriptTexts {
            texts,
            views: language.counted(self.view_count, &texts.view),
            visibility: match self.visibility {
                ShareVisibility::Public => texts.public,
                ShareVisibility::Private => texts.private,
            },
        }
    }
}

/// Render the OG social-image SVG for a share.
pub fn render_share_og_svg(
    snapshot: &ShareSnapshot,
    identity: &antre_config::ResolvedIdentity,
    language: Language,
) -> String {
    build_share_social_image_svg(snapshot, identity, language)
}

#[derive(Template)]
#[template(path = "share.html", escape = "html")]
struct ShareHtmlTemplate<'a> {
    language: Language,
    texts: &'static ShareTexts,
    views: &'a str,
    visibility: &'static str,
    meta: ShareMeta<'a>,
    icon: &'static str,
    image_url: &'a str,
    asset_prefix: &'a str,
    session_label: Option<&'a str>,
    assistant_label: &'a str,
    messages: Vec<ShareMessageView<'a>>,
    languages_json: &'a str,
}

/// `ShareTexts` of `share/texts.ts`.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ScriptTexts {
    #[serde(flatten)]
    texts: &'static ShareTexts,
    views: String,
    visibility: &'static str,
}

struct ShareMeta<'a> {
    title: String,
    description: String,
    site_name: &'a str,
}

impl<'a> ShareMeta<'a> {
    fn new(
        identity: &'a antre_config::ResolvedIdentity,
        snapshot: &ShareSnapshot,
        texts: &ShareTexts,
    ) -> Self {
        let site_name = identity_name(identity);
        let session_name = session_label(snapshot).unwrap_or(texts.conversation);
        Self {
            title: format!("{session_name} · {site_name}"),
            description: first_share_message_preview(snapshot)
                .unwrap_or_else(|| texts.conversation.to_owned()),
            site_name,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ToolOutcome {
    Done,
    Failed,
}

#[derive(Debug, PartialEq, Eq)]
enum ShareAuthor<'a> {
    User(Option<&'a str>),
    Assistant,
    Tool(Option<ToolOutcome>),
}

impl<'a> ShareAuthor<'a> {
    /// `None` for what is not part of the conversation.
    fn of(message: &SharedMessage, identity: &'a antre_config::ResolvedIdentity) -> Option<Self> {
        match message.role {
            SharedMessageRole::User => Some(Self::User(user_name(identity))),
            SharedMessageRole::Assistant => Some(Self::Assistant),
            SharedMessageRole::ToolResult => {
                Some(Self::Tool(message.tool_success.map(|success| {
                    if success {
                        ToolOutcome::Done
                    } else {
                        ToolOutcome::Failed
                    }
                })))
            },
            SharedMessageRole::System | SharedMessageRole::Notice => None,
        }
    }

    const fn css_class(&self) -> &'static str {
        match self {
            Self::User(_) => "share-message--user",
            Self::Assistant => "share-message--assistant",
            Self::Tool(_) => "share-message--tool",
        }
    }
}

struct ShareMessageView<'a> {
    author: ShareAuthor<'a>,
    content: &'a str,
    reasoning: Option<&'a str>,
    audio: Option<&'a str>,
    image: Option<ShareImage<'a>>,
    /// Only for the `exec` tool.
    command: Option<&'a str>,
    map_links: Vec<MapLink<'a>>,
    time: Option<ShareTime>,
    /// Provider and model of an answer.
    model: Option<String>,
}

struct ShareImage<'a> {
    preview: &'a str,
    full: &'a str,
    /// Width and height, so that the page does not move when the image appears.
    size: Option<(u32, u32)>,
}

impl<'a> ShareImage<'a> {
    fn of(message: &'a SharedMessage) -> Option<Self> {
        if let Some(image) = &message.image {
            let preview = &image.preview;
            return Some(Self {
                preview: &preview.data_url,
                full: &image.full.as_ref().unwrap_or(preview).data_url,
                size: Some((preview.width, preview.height)),
            });
        }
        let legacy = message.image_data_url.as_deref()?;
        Some(Self {
            preview: legacy,
            full: legacy,
            size: image_dimensions_from_data_url(legacy),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MapService {
    Google,
    Apple,
    OpenStreetMap,
}

impl MapService {
    const fn name(self) -> &'static str {
        match self {
            Self::Google => "Google Maps",
            Self::Apple => "Apple Maps",
            Self::OpenStreetMap => "OpenStreetMap",
        }
    }

    const fn icon_class(self) -> &'static str {
        match self {
            Self::Google => "share-map__icon--google",
            Self::Apple => "share-map__icon--apple",
            Self::OpenStreetMap => "share-map__icon--openstreetmap",
        }
    }
}

struct MapLink<'a> {
    service: MapService,
    href: &'a str,
}

impl<'a> MapLink<'a> {
    fn all(links: &'a SharedMapLinks) -> Vec<Self> {
        [
            (MapService::Google, &links.google_maps),
            (MapService::Apple, &links.apple_maps),
            (MapService::OpenStreetMap, &links.openstreetmap),
        ]
        .into_iter()
        .filter_map(|(service, href)| {
            // A tool wrote this address: `javascript:` must not reach a link.
            let href = href.as_deref()?;
            (href.starts_with("https://") || href.starts_with("http://"))
                .then_some(Self { service, href })
        })
        .collect()
    }
}

struct ShareTime {
    epoch_ms: u64,
    iso: String,
    /// In the time zone of the server, until the script writes it in the reader's.
    label: String,
}

impl ShareTime {
    fn new(epoch_ms: u64) -> Self {
        Self {
            epoch_ms,
            iso: utc_time(epoch_ms).to_rfc3339(),
            label: human_share_time(epoch_ms),
        }
    }
}

fn identity_name(identity: &antre_config::ResolvedIdentity) -> &str {
    let name = identity.name.trim();
    if name.is_empty() {
        "Antre"
    } else {
        name
    }
}

fn filled(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn session_label(snapshot: &ShareSnapshot) -> Option<&str> {
    filled(snapshot.session_label.as_deref())
}

fn user_name(identity: &antre_config::ResolvedIdentity) -> Option<&str> {
    filled(identity.user_name.as_deref())
}

fn assistant_label(identity: &antre_config::ResolvedIdentity) -> String {
    let name = identity_name(identity);
    match filled(identity.emoji.as_deref()) {
        Some(emoji) => format!("{emoji} {name}"),
        None => name.to_owned(),
    }
}

fn truncate_for_meta(text: &str, max: usize) -> String {
    if text.len() <= max {
        text.to_string()
    } else {
        format!("{}…", &text[..text.floor_char_boundary(max)])
    }
}

fn first_share_message_preview(snapshot: &ShareSnapshot) -> Option<String> {
    let mut out = String::new();
    for msg in &snapshot.messages {
        if msg.content.trim().is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push_str(" — ");
        }
        out.push_str(msg.content.trim());
        if out.len() >= 180 {
            break;
        }
    }
    (!out.is_empty()).then(|| truncate_for_meta(&out, 220))
}

fn utc_time(epoch_ms: u64) -> DateTime<Utc> {
    i64::try_from(epoch_ms)
        .ok()
        .and_then(|millis| Utc.timestamp_millis_opt(millis).single())
        .unwrap_or_default()
}

fn human_share_time(epoch_ms: u64) -> String {
    utc_time(epoch_ms)
        .with_timezone(&Local)
        .format("%Y-%m-%d %H:%M")
        .to_string()
}

fn image_dimensions_from_data_url(data_url: &str) -> Option<(u32, u32)> {
    let (meta, body) = data_url.split_once(',')?;
    if !meta.starts_with("data:image/") || !meta.contains(";base64") {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(body.trim())
        .ok()?;
    let metadata = antre_media::image_ops::get_image_metadata(&bytes).ok()?;
    Some((metadata.width, metadata.height))
}

fn model_label(message: &SharedMessage) -> Option<String> {
    let parts: Vec<&str> = [&message.provider, &message.model]
        .into_iter()
        .filter_map(|part| part.as_deref())
        .collect();
    (!parts.is_empty()).then(|| parts.join(" / "))
}

fn message_views<'a>(
    snapshot: &'a ShareSnapshot,
    identity: &'a antre_config::ResolvedIdentity,
) -> Vec<ShareMessageView<'a>> {
    snapshot
        .messages
        .iter()
        .filter_map(|message| {
            let author = ShareAuthor::of(message, identity)?;
            let is_exec = message.tool_name.as_deref() == Some("exec");
            Some(ShareMessageView {
                command: match author {
                    ShareAuthor::Tool(_) if is_exec => message.tool_command.as_deref(),
                    _ => None,
                },
                model: match author {
                    ShareAuthor::Assistant => model_label(message),
                    ShareAuthor::User(_) | ShareAuthor::Tool(_) => None,
                },
                author,
                content: &message.content,
                reasoning: filled(message.reasoning.as_deref()),
                audio: message.audio_data_url.as_deref(),
                image: ShareImage::of(message),
                map_links: message
                    .map_links
                    .as_ref()
                    .map(MapLink::all)
                    .unwrap_or_default(),
                time: message.created_at.map(ShareTime::new),
            })
        })
        .collect()
}

static SHARE_SOCIAL_BRAND_ICON_DATA_URL: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| {
        let png_bytes = crate::assets::read_asset_bytes("icons/favicon-compact-512.png")
            .unwrap_or_else(|| {
                #[cfg(feature = "embedded-assets")]
                {
                    include_bytes!("assets/icons/favicon-compact-512.png").to_vec()
                }
                #[cfg(not(feature = "embedded-assets"))]
                {
                    Vec::new()
                }
            });
        let encoded = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
        format!("data:image/png;base64,{encoded}")
    });

fn escape_svg_text(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn normalize_share_social_text(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn wrap_share_social_line(text: &str, max_chars: usize) -> Vec<String> {
    if max_chars == 0 {
        return vec![];
    }

    let mut lines = Vec::new();
    let mut current = String::new();
    let mut current_len = 0usize;

    for raw_word in text.split_whitespace() {
        let mut word = raw_word.to_string();
        let mut word_len = word.chars().count();
        if word_len > max_chars {
            word = truncate_for_meta(&word, max_chars.saturating_sub(1));
            word_len = word.chars().count();
        }

        if current.is_empty() {
            current.push_str(&word);
            current_len = word_len;
            continue;
        }

        if current_len + 1 + word_len <= max_chars {
            current.push(' ');
            current.push_str(&word);
            current_len += 1 + word_len;
            continue;
        }

        lines.push(current);
        current = word;
        current_len = word_len;
    }

    if !current.is_empty() {
        lines.push(current);
    }

    lines
}

fn build_share_social_text_lines(
    snapshot: &ShareSnapshot,
    identity: &antre_config::ResolvedIdentity,
    texts: &ShareTexts,
    max_chars: usize,
    max_lines: usize,
) -> Vec<String> {
    let assistant_label = assistant_label(identity);
    let mut lines = Vec::new();
    let mut truncated = false;

    for msg in &snapshot.messages {
        let role = match ShareAuthor::of(msg, identity) {
            Some(ShareAuthor::User(name)) => name.unwrap_or(texts.user),
            Some(ShareAuthor::Assistant) => assistant_label.as_str(),
            Some(ShareAuthor::Tool(_)) => texts.tool,
            None => continue,
        };
        let content = normalize_share_social_text(&msg.content);
        if content.is_empty() {
            continue;
        }
        let snippet = format!("{role}: {content}");
        let wrapped = wrap_share_social_line(&snippet, max_chars);
        for line in wrapped {
            if lines.len() >= max_lines {
                truncated = true;
                break;
            }
            lines.push(line);
        }
        if truncated {
            break;
        }
    }

    if lines.is_empty() {
        lines.push(texts.empty.to_owned());
    } else if truncated && let Some(last) = lines.last_mut() {
        *last = truncate_for_meta(last, max_chars.saturating_sub(1));
    }

    lines
}

fn build_share_social_image_svg(
    snapshot: &ShareSnapshot,
    identity: &antre_config::ResolvedIdentity,
    language: Language,
) -> String {
    const MAX_CHARS_PER_LINE: usize = 64;
    const MAX_LINES: usize = 6;
    const WIDTH: usize = 1200;
    const HEIGHT: usize = 630;

    let agent_name = identity_name(identity);
    let texts = &language.texts().share;
    let title = truncate_for_meta(session_label(snapshot).unwrap_or(texts.conversation), 90);
    let subtitle = format!(
        "{agent_name} • {} • {}",
        language.counted(snapshot.cutoff_message_count.into(), &texts.message),
        human_share_time(snapshot.created_at)
    );
    let lines =
        build_share_social_text_lines(snapshot, identity, texts, MAX_CHARS_PER_LINE, MAX_LINES);

    let mut conversation_lines = String::new();
    for (idx, line) in lines.iter().enumerate() {
        let y = 260 + idx * 48;
        conversation_lines.push_str(&format!(
            "<text x=\"78\" y=\"{y}\" fill=\"#d3dcdf\" font-size=\"29\" font-family=\"Inter, system-ui, sans-serif\">{}</text>",
            escape_svg_text(line)
        ));
    }

    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{WIDTH}\" height=\"{HEIGHT}\" viewBox=\"0 0 {WIDTH} {HEIGHT}\">\
<defs>\
  <linearGradient id=\"bg\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\">\
    <stop offset=\"0%\" stop-color=\"#0d1214\"/>\
    <stop offset=\"100%\" stop-color=\"#090d0f\"/>\
  </linearGradient>\
  <linearGradient id=\"accent\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"0\">\
    <stop offset=\"0%\" stop-color=\"#52c3ce\"/>\
    <stop offset=\"100%\" stop-color=\"#7ad3dc\"/>\
  </linearGradient>\
  <radialGradient id=\"glow\" cx=\"0\" cy=\"0\" r=\"1\" gradientTransform=\"translate(1120 88) rotate(90) scale(240 300)\">\
    <stop offset=\"0%\" stop-color=\"#52c3ce\" stop-opacity=\"0.2\"/>\
    <stop offset=\"100%\" stop-color=\"#52c3ce\" stop-opacity=\"0\"/>\
  </radialGradient>\
  <clipPath id=\"brand-clip\">\
    <circle cx=\"1080\" cy=\"118\" r=\"50\"/>\
  </clipPath>\
</defs>\
<rect width=\"{WIDTH}\" height=\"{HEIGHT}\" fill=\"url(#bg)\"/>\
<rect width=\"{WIDTH}\" height=\"{HEIGHT}\" fill=\"url(#glow)\"/>\
<rect x=\"44\" y=\"40\" width=\"1112\" height=\"550\" rx=\"26\" fill=\"#141a1d\" fill-opacity=\"0.84\" stroke=\"#253035\"/>\
<rect x=\"74\" y=\"76\" width=\"8\" height=\"112\" rx=\"4\" fill=\"url(#accent)\"/>\
<circle cx=\"1080\" cy=\"118\" r=\"58\" fill=\"#0d1214\" stroke=\"#253035\" stroke-width=\"2\"/>\
<image x=\"1030\" y=\"68\" width=\"100\" height=\"100\" href=\"{}\" clip-path=\"url(#brand-clip)\"/>\
<text x=\"98\" y=\"120\" fill=\"#f0f5f6\" font-size=\"46\" font-family=\"Inter, system-ui, sans-serif\" font-weight=\"700\">{}</text>\
<text x=\"98\" y=\"164\" fill=\"#93a1a7\" font-size=\"25\" font-family=\"Inter, system-ui, sans-serif\">{}</text>\
<line x1=\"74\" y1=\"210\" x2=\"1126\" y2=\"210\" stroke=\"#253035\" stroke-width=\"1\"/>\
{}\
<text x=\"1122\" y=\"584\" text-anchor=\"end\" fill=\"#93a1a7\" font-size=\"22\" font-family=\"Inter, system-ui, sans-serif\">By Antre</text>\
</svg>",
        SHARE_SOCIAL_BRAND_ICON_DATA_URL.as_str(),
        escape_svg_text(&title),
        escape_svg_text(&subtitle),
        conversation_lines
    )
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use {
        super::*,
        antre_gateway::share_store::{SharedImageAsset, SharedImageSet, SharedMapLinks},
    };

    fn tester() -> antre_config::ResolvedIdentity {
        antre_config::ResolvedIdentity {
            name: "Antre".to_owned(),
            user_name: Some("Tester".to_owned()),
            emoji: Some("\u{1F916}".to_owned()),
            ..Default::default()
        }
    }

    fn nobody() -> antre_config::ResolvedIdentity {
        antre_config::ResolvedIdentity {
            name: "   ".to_owned(),
            user_name: Some("   ".to_owned()),
            emoji: Some("   ".to_owned()),
            ..Default::default()
        }
    }

    fn shared_msg(role: SharedMessageRole, content: &str) -> SharedMessage {
        SharedMessage {
            role,
            content: content.to_string(),
            reasoning: None,
            audio_data_url: None,
            image: None,
            image_data_url: None,
            map_links: None,
            tool_success: None,
            tool_name: None,
            tool_command: None,
            created_at: None,
            model: None,
            provider: None,
        }
    }

    fn snapshot(label: Option<&str>, messages: Vec<SharedMessage>) -> ShareSnapshot {
        ShareSnapshot {
            session_key: "main".to_string(),
            session_label: label.map(ToOwned::to_owned),
            cutoff_message_count: u32::try_from(messages.len()).unwrap(),
            created_at: 1_700_000_000_000,
            messages,
        }
    }

    fn render_as(
        snapshot: &ShareSnapshot,
        identity: &antre_config::ResolvedIdentity,
        language: Language,
        view_count: u64,
    ) -> String {
        SharePage {
            snapshot,
            identity,
            visibility: ShareVisibility::Public,
            view_count,
            image_url: "https://antre.example/share/abc/og-image.svg",
            asset_prefix: "/assets/v/test/",
            language,
        }
        .render()
        .unwrap()
    }

    fn render(snapshot: &ShareSnapshot) -> String {
        render_as(snapshot, &tester(), Language::English, 42)
    }

    #[test]
    fn page_shows_the_conversation() {
        let mut answer = shared_msg(SharedMessageRole::Assistant, "Hi **there**!");
        answer.provider = Some("openai".to_string());
        answer.model = Some("gpt-4".to_string());
        answer.reasoning = Some("  Step 1\nStep 2  ".to_string());
        answer.created_at = Some(1_770_966_725_000);
        let html = render(&snapshot(Some("My chat"), vec![
            shared_msg(SharedMessageRole::User, "Hello!"),
            answer,
        ]));

        assert!(html.trim_start().starts_with("<!DOCTYPE html>"));
        assert!(html.contains("<title>My chat · Antre</title>"));
        assert!(html.contains("<h1>My chat</h1>"));
        assert!(html.contains(">42 views<"));
        assert!(html.contains(">Public link<"));
        assert!(html.contains("Tester"));
        assert!(html.contains("<div class=\"an-prose\" data-markdown>Hello!</div>"));
        assert!(html.contains("<div class=\"an-prose\" data-markdown>Hi **there**!</div>"));
        assert!(html.contains("openai / gpt-4"));
        assert!(html.contains("<div class=\"an-prose\" data-markdown>Step 1\nStep 2</div>"));
        assert!(html.contains("data-epoch-ms=\"1770966725000\""));
        assert!(html.contains("datetime=\"2026-02-13T07:12:05+00:00\""));
        assert!(html.contains("https://antre.example/share/abc/og-image.svg"));
        assert!(html.contains("href=\"/assets/v/test/dist/share.css\""));
    }

    #[test]
    fn page_speaks_the_language_of_the_reader() {
        let empty = snapshot(None, Vec::new());
        for (language, title, views, locale) in [
            (Language::English, "Shared conversation", "1 view", "en_US"),
            (
                Language::French,
                "Conversation partagée",
                "1\u{a0}vue",
                "fr_FR",
            ),
            (Language::Chinese, "共享的对话", "1 次查看", "zh_CN"),
            (
                Language::TraditionalChinese,
                "分享的對話",
                "1 次瀏覽",
                "zh_TW",
            ),
        ] {
            let html = render_as(&empty, &nobody(), language, 1);
            assert!(html.contains(&format!("<html lang=\"{}\">", language.tag())));
            assert!(html.contains(&format!("<title>{title} · Antre</title>")));
            assert!(html.contains(&format!("<h1 data-text=\"conversation\">{title}</h1>")));
            assert!(html.contains(&format!(">{views}</span>")));
            assert!(html.contains(language.texts().share.empty));
            assert!(html.contains(&format!("property=\"og:locale\" content=\"{locale}\"")));
        }
    }

    #[test]
    fn script_gets_the_texts_of_every_language() {
        let html = render(&snapshot(None, Vec::new()));
        let (_, rest) = html.split_once("id=\"shareTexts\">").unwrap();
        let (json, _) = rest.split_once("</script>").unwrap();
        let languages: serde_json::Value = serde_json::from_str(json).unwrap();

        let script = include_str!("../ui/src/share/texts.ts");
        let (_, rest) = script.split_once("export interface ShareTexts {").unwrap();
        let (fields, _) = rest.split_once('}').unwrap();
        let mut declared: Vec<_> = fields
            .lines()
            .filter_map(|line| line.trim().strip_suffix(": string;"))
            .collect();
        declared.sort_unstable();

        for language in Language::ALL {
            let texts = &languages[language.tag()];
            let mut sent: Vec<_> = texts.as_object().unwrap().keys().collect();
            sent.sort_unstable();
            assert_eq!(sent, declared, "`ShareTexts` of share/texts.ts");
            assert_eq!(texts["copyCode"], language.texts().share.copy_code);
            assert_eq!(texts["visibility"], language.texts().share.public);
            assert!(texts["views"].as_str().unwrap().contains("42"));
        }
    }

    #[test]
    fn content_never_becomes_html() {
        const ATTACK: &str =
            "</div></script><script>alert(1)</script><img src=x onerror=\"alert(1)\">";
        let mut tool = shared_msg(SharedMessageRole::ToolResult, ATTACK);
        tool.tool_name = Some("exec".to_string());
        tool.tool_command = Some(ATTACK.to_string());
        tool.image_data_url = Some(format!("\">{ATTACK}"));
        tool.audio_data_url = Some(format!("\">{ATTACK}"));
        let mut answer = shared_msg(SharedMessageRole::Assistant, ATTACK);
        answer.reasoning = Some(ATTACK.to_string());
        answer.model = Some(ATTACK.to_string());
        let identity = antre_config::ResolvedIdentity {
            name: ATTACK.to_owned(),
            user_name: Some(ATTACK.to_owned()),
            emoji: Some(ATTACK.to_owned()),
            ..Default::default()
        };
        let messages = vec![shared_msg(SharedMessageRole::User, ATTACK), tool, answer];
        let html = render_as(
            &snapshot(Some(ATTACK), messages),
            &identity,
            Language::English,
            1,
        );

        assert!(!html.contains("<script>alert"));
        assert!(!html.contains("<img src=x"));
        assert!(!html.contains("onerror=\""));
    }

    #[test]
    fn page_has_no_inline_script() {
        let html = render(&snapshot(Some("My chat"), Vec::new()));
        for tag in html.split("<script").skip(1) {
            let (attributes, _) = tag.split_once('>').unwrap();
            assert!(
                attributes.contains("src=\"/assets/") || attributes.contains("application/json"),
                "{attributes}"
            );
        }
    }

    #[test]
    fn map_links_only_lead_to_the_web() {
        let links = SharedMapLinks {
            apple_maps: Some("javascript:alert(1)".to_string()),
            google_maps: Some(
                "https://www.google.com/maps/search/?api=1&query=Tartine".to_string(),
            ),
            openstreetmap: None,
        };
        let links = MapLink::all(&links);
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].service, MapService::Google);
    }

    #[test]
    fn views_follow_the_role_of_a_message() {
        let image = SharedImageAsset {
            data_url: "data:image/png;base64,ZmFrZQ==".to_string(),
            width: 600,
            height: 400,
        };
        let mut map = shared_msg(SharedMessageRole::ToolResult, "Tartine Bakery");
        map.image = Some(SharedImageSet {
            preview: image.clone(),
            full: None,
        });
        map.tool_success = Some(true);
        map.tool_name = Some("show_map".to_string());
        map.tool_command = Some("never shown".to_string());
        let mut exec = shared_msg(SharedMessageRole::ToolResult, "");
        exec.tool_success = Some(false);
        exec.tool_name = Some("exec".to_string());
        exec.tool_command = Some("curl -s https://example.com".to_string());
        let snapshot = snapshot(None, vec![
            shared_msg(SharedMessageRole::User, "Where?"),
            map,
            exec,
            shared_msg(SharedMessageRole::System, "hidden"),
            shared_msg(SharedMessageRole::Notice, "hidden"),
        ]);

        let identity = tester();
        let views = message_views(&snapshot, &identity);
        let authors: Vec<_> = views.iter().map(|view| &view.author).collect();
        assert_eq!(authors, [
            &ShareAuthor::User(Some("Tester")),
            &ShareAuthor::Tool(Some(ToolOutcome::Done)),
            &ShareAuthor::Tool(Some(ToolOutcome::Failed)),
        ]);
        let picture = views[1].image.as_ref().unwrap();
        assert_eq!(picture.full, image.data_url);
        assert_eq!(picture.size, Some((600, 400)));
        assert_eq!(views[1].command, None);
        assert_eq!(views[2].command, Some("curl -s https://example.com"));

        let html = render(&snapshot);
        assert!(
            html.contains("$ curl -s https://example.com"),
            "a command without output shows"
        );
        assert!(!html.contains("hidden</"));
    }

    #[test]
    fn names_fall_back_when_the_identity_is_blank() {
        let identity = nobody();
        assert_eq!(user_name(&identity), None);
        assert_eq!(assistant_label(&identity), "Antre");
        assert_eq!(assistant_label(&tester()), "\u{1F916} Antre");
        assert_eq!(user_name(&tester()), Some("Tester"));
    }

    #[test]
    fn social_image_uses_session_content_and_escapes() {
        let snapshot = snapshot(Some("Release checklist"), vec![
            shared_msg(
                SharedMessageRole::User,
                "Need to validate <script>alert(1)</script> path",
            ),
            shared_msg(SharedMessageRole::Assistant, "Run tests, then deploy."),
        ]);
        let svg = render_share_og_svg(&snapshot, &tester(), Language::English);
        assert!(svg.starts_with("<svg"));
        assert!(svg.contains("Release checklist"));
        assert!(svg.contains("2 messages"));
        assert!(svg.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(!svg.contains("<script>"));
        assert!(svg.contains("Tester: Need to validate"));
        assert!(svg.contains("data:image/png;base64,"));
        assert!(svg.contains("By Antre"));
    }

    #[test]
    fn social_image_of_an_empty_share_speaks_the_language() {
        let svg = render_share_og_svg(&snapshot(None, Vec::new()), &tester(), Language::French);
        assert!(svg.contains("Conversation partagée"));
        assert!(svg.contains("aucun message"));
    }
}
