#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Cursor;

use {
    antre_agents::{model_images::MAX_IMAGE_EDGE, multimodal::parse_data_uri},
    base64::{Engine as _, engine::general_purpose::STANDARD},
    serde_json::json,
};

use super::*;

const KEY: &str = "telegram:bot:42";

/// A high-entropy PNG, so it stays large like a phone photo.
fn noisy_png(width: u32, height: u32) -> Vec<u8> {
    let buf = image::RgbImage::from_fn(width, height, |x, y| {
        image::Rgb([
            (x.wrapping_mul(73).wrapping_add(y.wrapping_mul(151)) & 0xFF) as u8,
            (x.wrapping_mul(199).wrapping_add(y.wrapping_mul(37)) & 0xFF) as u8,
            (x.wrapping_add(y).wrapping_mul(91) & 0xFF) as u8,
        ])
    });
    let mut out = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgb8(buf)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}

fn media_image(filename: &str) -> MediaImage {
    MediaImage {
        filename: filename.into(),
        media_type: "image/png".into(),
        size_bytes: None,
    }
}

async fn store_with(filename: &str, bytes: &[u8]) -> (tempfile::TempDir, Arc<SessionStore>) {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    store.save_media(KEY, filename, bytes).await.unwrap();
    (dir, store)
}

fn image_dimensions(url: &str) -> (u32, u32) {
    let (_, data) = parse_data_uri(url).unwrap();
    let image = image::load_from_memory(&STANDARD.decode(data).unwrap()).unwrap();
    (image.width(), image.height())
}

#[tokio::test]
async fn content_without_media_images_is_borrowed() {
    let content = MessageContent::Multimodal(vec![ContentBlock::text("hi")]);
    assert!(matches!(
        resolve_content(&content, None, KEY).await,
        Cow::Borrowed(_)
    ));
}

#[tokio::test]
async fn a_media_image_reaches_the_model_as_a_reduced_inline_copy() {
    let original = noisy_png(2400, 1800);
    let (_dir, store) = store_with("photo.png", &original).await;
    let content = MessageContent::Multimodal(vec![
        ContentBlock::text("look"),
        ContentBlock::MediaImage(media_image("photo.png")),
    ]);

    let resolved = resolve_content(&content, Some(&store), KEY).await;

    let MessageContent::Multimodal(blocks) = resolved.as_ref() else {
        panic!("expected multimodal content");
    };
    let ContentBlock::ImageUrl { image_url } = &blocks[1] else {
        panic!("expected an inline image, got {:?}", blocks[1]);
    };
    assert!(image_url.url.starts_with("data:image/jpeg;base64,"));
    assert_eq!(image_dimensions(&image_url.url).0, MAX_IMAGE_EDGE);
    // The file keeps the original.
    assert_eq!(store.read_media(KEY, "photo.png").await.unwrap(), original);
}

#[tokio::test]
async fn a_missing_media_image_becomes_a_placeholder() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(SessionStore::new(dir.path().to_path_buf()));
    let content =
        MessageContent::Multimodal(vec![ContentBlock::MediaImage(media_image("gone.png"))]);

    let resolved = resolve_content(&content, Some(&store), KEY).await;

    let MessageContent::Multimodal(blocks) = resolved.as_ref() else {
        panic!("expected multimodal content");
    };
    assert!(
        matches!(&blocks[0], ContentBlock::Text { text } if text.contains("gone.png")),
        "{:?}",
        blocks[0]
    );
}

#[tokio::test]
async fn history_media_images_are_resolved_in_a_copy_only() {
    let (_dir, store) = store_with("photo.png", &noisy_png(300, 200)).await;
    let block = json!({
        "type": "media_image",
        "filename": "photo.png",
        "media_type": "image/png",
    });
    let history = vec![
        json!({"role": "user", "content": [{"type": "text", "text": "look"}, block.clone()]}),
        json!({"role": "assistant", "content": "nice"}),
    ];

    let resolved = resolve_history(&history, Some(&store), KEY).await;

    assert!(matches!(resolved, Cow::Owned(_)));
    let image = &resolved[0]["content"][1];
    assert_eq!(image["type"], "image_url");
    assert_eq!(
        image_dimensions(image["image_url"]["url"].as_str().unwrap()),
        (300, 200)
    );
    assert_eq!(history[0]["content"][1], block);
    assert_eq!(resolved[1], history[1]);
}

#[tokio::test]
async fn history_without_media_images_is_borrowed() {
    let history = vec![json!({"role": "user", "content": "hi"})];
    assert!(matches!(
        resolve_history(&history, None, KEY).await,
        Cow::Borrowed(_)
    ));
}
