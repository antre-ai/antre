#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

const KEY: &str = "whatsapp:acct:chat";

fn store() -> (tempfile::TempDir, SessionStore) {
    let dir = tempfile::tempdir().unwrap();
    let store = SessionStore::new(dir.path().to_path_buf());
    (dir, store)
}

fn attachment(len: usize) -> ChannelAttachment {
    ChannelAttachment {
        media_type: "image/jpeg".into(),
        data: (0..len).map(|i| (i % 251) as u8).collect(),
    }
}

#[tokio::test]
async fn a_small_image_is_inlined() {
    let (_dir, store) = store();
    let part = image_content_part(Some(&store), KEY, &attachment(1_000), &[]).await;
    assert_eq!(part["type"], "image_url");
    assert!(
        part["image_url"]["url"]
            .as_str()
            .unwrap()
            .starts_with("data:image/jpeg;base64,")
    );
}

#[tokio::test]
async fn a_large_image_is_kept_whole_in_session_media() {
    let (_dir, store) = store();
    let image = attachment(MAX_INLINE_IMAGE_BYTES + 1);

    let part = image_content_part(Some(&store), KEY, &image, &[]).await;

    assert_eq!(part["type"], "media_image");
    assert_eq!(part["media_type"], "image/jpeg");
    assert_eq!(part["size_bytes"], MAX_INLINE_IMAGE_BYTES + 1);
    let filename = part["filename"].as_str().unwrap();
    assert!(filename.starts_with("image-") && filename.ends_with(".jpg"));
    assert_eq!(store.read_media(KEY, filename).await.unwrap(), image.data);
}

#[tokio::test]
async fn a_large_image_reuses_the_document_the_channel_saved() {
    let (_dir, store) = store();
    let image = attachment(MAX_INLINE_IMAGE_BYTES + 1);
    store
        .save_media(KEY, "photo-abc.jpg", &image.data)
        .await
        .unwrap();
    // Same size, different bytes: not the same file.
    let mut other = image.data.clone();
    other[0] ^= 0xFF;
    store.save_media(KEY, "other.jpg", &other).await.unwrap();
    let document = |stored_filename: &str| ChannelDocumentFile {
        display_name: stored_filename.into(),
        stored_filename: stored_filename.into(),
        mime_type: "image/jpeg".into(),
        size_bytes: u64::try_from(image.data.len()).ok(),
    };

    let part = image_content_part(Some(&store), KEY, &image, &[
        document("other.jpg"),
        document("photo-abc.jpg"),
    ])
    .await;

    assert_eq!(part["filename"], "photo-abc.jpg");
}

#[tokio::test]
async fn a_large_image_without_a_store_stays_inline_and_whole() {
    let image = attachment(MAX_INLINE_IMAGE_BYTES + 1);
    let part = image_content_part(None, KEY, &image, &[]).await;
    let url = part["image_url"]["url"].as_str().unwrap();
    let (_, data) = url.split_once(',').unwrap();
    let decoded = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, data).unwrap();
    assert_eq!(decoded, image.data);
}
