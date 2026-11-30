#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;

/// A high-entropy `w`×`h` PNG as base64. High entropy keeps PNG from
/// compressing it away, so the payload clears the skip threshold like a real
/// phone photo.
fn noisy_png(w: u32, h: u32, seed: u32) -> String {
    let buf = image::RgbImage::from_fn(w, h, |x, y| {
        image::Rgb([
            (x.wrapping_mul(73)
                .wrapping_add(y.wrapping_mul(151))
                .wrapping_add(seed)
                & 0xFF) as u8,
            (x.wrapping_mul(199).wrapping_add(y.wrapping_mul(37)) & 0xFF) as u8,
            (x.wrapping_add(y).wrapping_mul(91) & 0xFF) as u8,
        ])
    });
    let mut out = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(buf)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    STANDARD.encode(out.into_inner())
}

fn dims(b64: &str) -> (u32, u32) {
    let image = image::load_from_memory(&STANDARD.decode(b64).unwrap()).unwrap();
    (image.width(), image.height())
}

fn cache() -> DerivativeCache {
    DerivativeCache::new(CACHE_BUDGET_BYTES)
}

#[test]
fn oversized_image_gets_a_jpeg_capped_at_the_max_edge() {
    let original = noisy_png(2400, 1800, 0);
    assert!(original.len() >= SKIP_BELOW_BASE64_LEN);

    let image = cache().image_for("image/png", &original, MODEL_TARGET);

    assert_eq!(image.media_type, "image/jpeg");
    assert!(image.data.len() < original.len());
    assert_eq!(dims(&image.data), (MAX_IMAGE_EDGE, 1176));
}

#[test]
fn the_original_is_never_modified() {
    let original = noisy_png(2400, 1800, 1);
    let before = original.clone();
    let _ = cache().image_for("image/png", &original, MODEL_TARGET);
    assert_eq!(original, before);
    assert_eq!(dims(&original), (2400, 1800));
}

#[test]
fn small_payloads_are_sent_as_they_are_without_a_cache_entry() {
    let cache = cache();
    let small = "A".repeat(1_000);
    let image = cache.image_for("image/png", &small, MODEL_TARGET);
    assert_eq!(image, ModelImage {
        media_type: "image/png".into(),
        data: small,
    });
    assert_eq!(cache.len(), 0);
}

#[test]
fn an_image_within_the_target_is_kept_and_remembered() {
    let cache = cache();
    let within = noisy_png(1200, 1000, 2);
    assert!(within.len() >= SKIP_BELOW_BASE64_LEN);

    let image = cache.image_for("image/png", &within, MODEL_TARGET);

    assert_eq!(image.media_type, "image/png");
    assert_eq!(image.data, within);
    assert_eq!(cache.len(), 1);
    assert_eq!(cache.bytes(), ORIGINAL_ENTRY_BYTES);
}

#[test]
fn a_repeat_request_is_served_from_the_cache() {
    let cache = cache();
    let original = noisy_png(2400, 1800, 3);
    let first = cache.image_for("image/png", &original, MODEL_TARGET);
    let entry_bytes = cache.bytes();
    let second = cache.image_for("image/png", &original, MODEL_TARGET);
    assert_eq!(first, second);
    assert_eq!(cache.len(), 1);
    assert_eq!(cache.bytes(), entry_bytes);
}

#[test]
fn the_key_includes_the_target() {
    let cache = cache();
    let original = noisy_png(2400, 1800, 4);
    let model = cache.image_for("image/png", &original, MODEL_TARGET);
    let thumb = cache.image_for("image/png", &original, Target {
        max_edge: 400,
        max_bytes: MAX_IMAGE_BYTES,
    });
    assert_eq!(cache.len(), 2);
    assert_eq!(dims(&model.data).0, MAX_IMAGE_EDGE);
    assert_eq!(dims(&thumb.data), (400, 300));
}

#[test]
fn an_image_over_the_byte_limit_is_reencoded_at_its_size() {
    let original = noisy_png(1200, 900, 5);
    let image = cache().image_for("image/png", &original, Target {
        max_edge: MAX_IMAGE_EDGE,
        max_bytes: 200 * 1024,
    });
    assert_eq!(image.media_type, "image/jpeg");
    assert_eq!(dims(&image.data), (1200, 900));
    assert!(image.data.len() < original.len());
}

#[test]
fn undecodable_payloads_are_sent_as_they_are() {
    let cache = cache();
    let not_base64 = "!".repeat(SKIP_BELOW_BASE64_LEN);
    let not_an_image = STANDARD.encode(vec![7u8; SKIP_BELOW_BASE64_LEN]);
    for data in [&not_base64, &not_an_image] {
        let image = cache.image_for("image/png", data, MODEL_TARGET);
        assert_eq!(&image.data, data);
        assert_eq!(image.media_type, "image/png");
    }
}

#[test]
fn least_recently_used_entries_are_evicted_first() {
    let first = noisy_png(2400, 1800, 6);
    let second = noisy_png(2400, 1800, 7);
    let third = noisy_png(2400, 1800, 8);
    let probe = cache();
    let entry = {
        let _ = probe.image_for("image/png", &first, MODEL_TARGET);
        probe.bytes()
    };
    // Room for two derivatives (they differ by a few bytes).
    let cache = DerivativeCache::new(entry * 2 + entry / 2);

    let _ = cache.image_for("image/png", &first, MODEL_TARGET);
    let _ = cache.image_for("image/png", &second, MODEL_TARGET);
    // Touch `first`, so `second` is now the oldest.
    let _ = cache.image_for("image/png", &first, MODEL_TARGET);
    let _ = cache.image_for("image/png", &third, MODEL_TARGET);

    assert_eq!(cache.len(), 2);
    assert!(cache.bytes() <= entry * 2 + entry / 2);
    let mut lru = cache.lock();
    let key = |data: &str| -> Key { (Sha256::digest(data.as_bytes()).into(), MODEL_TARGET) };
    assert!(lru.get(&key(&first)).is_some());
    assert!(lru.get(&key(&third)).is_some());
    assert!(lru.get(&key(&second)).is_none());
}

#[test]
fn an_entry_larger_than_the_budget_is_not_cached() {
    let cache = DerivativeCache::new(10);
    let original = noisy_png(2400, 1800, 9);
    let image = cache.image_for("image/png", &original, MODEL_TARGET);
    assert_eq!(image.media_type, "image/jpeg");
    assert_eq!(cache.len(), 0);
    assert_eq!(cache.bytes(), 0);
}

#[test]
fn concurrent_requests_agree_and_leave_one_entry() {
    let cache = Arc::new(cache());
    let original = Arc::new(noisy_png(2400, 1800, 10));
    let results: Vec<ModelImage> = (0..8)
        .map(|_| {
            let cache = Arc::clone(&cache);
            let original = Arc::clone(&original);
            std::thread::spawn(move || cache.image_for("image/png", &original, MODEL_TARGET))
        })
        .collect::<Vec<_>>()
        .into_iter()
        .map(|handle| handle.join().unwrap())
        .collect();
    assert!(results.windows(2).all(|pair| pair[0] == pair[1]));
    assert_eq!(cache.len(), 1);
    assert_eq!(cache.bytes(), results[0].data.len() + "image/jpeg".len());
}

#[test]
fn decode_refuses_images_beyond_the_dimension_limit() {
    let mut out = Cursor::new(Vec::new());
    DynamicImage::ImageLuma8(image::GrayImage::new(32, 32))
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    let png = out.into_inner();
    assert!(decode_with_limits(&png, 32).is_some());
    assert!(decode_with_limits(&png, 31).is_none());
}

#[tokio::test]
async fn prepare_fills_the_global_cache() {
    let original = noisy_png(2400, 1800, 11);
    prepare(vec![original.clone(), "small".into()]).await;
    let key: Key = (Sha256::digest(original.as_bytes()).into(), MODEL_TARGET);
    assert!(DerivativeCache::global().lock().get(&key).is_some());
}

#[test]
fn file_images_are_read_once_and_cached_by_id() {
    let cache = cache();
    let bytes = STANDARD.decode(noisy_png(2400, 1800, 7)).unwrap();
    let reads = std::cell::Cell::new(0);
    let read = || {
        reads.set(reads.get() + 1);
        Some(bytes.clone())
    };

    let first = cache
        .image_for_file("media/s/photo.png", "image/png", MODEL_TARGET, read)
        .unwrap();
    let second = cache
        .image_for_file("media/s/photo.png", "image/png", MODEL_TARGET, || {
            reads.set(reads.get() + 1);
            None
        })
        .unwrap();

    assert_eq!(reads.get(), 1);
    assert_eq!(first, second);
    assert_eq!(first.media_type, "image/jpeg");
    assert_eq!(dims(&first.data), (MAX_IMAGE_EDGE, 1176));
}

#[test]
fn a_small_file_image_is_sent_as_it_is() {
    let bytes = STANDARD.decode(noisy_png(300, 200, 8)).unwrap();
    let image = cache()
        .image_for_file("media/s/small.png", "image/png", MODEL_TARGET, || {
            Some(bytes.clone())
        })
        .unwrap();
    assert_eq!(image.media_type, "image/png");
    assert_eq!(STANDARD.decode(image.data).unwrap(), bytes);
}

#[test]
fn an_unreadable_or_unshrinkable_file_image_has_no_model_copy() {
    let cache = cache();
    assert!(
        cache
            .image_for_file("media/s/gone.png", "image/png", MODEL_TARGET, || None)
            .is_none()
    );
    let undecodable = vec![0u8; MAX_IMAGE_BYTES + 1];
    assert!(
        cache
            .image_for_file("media/s/photo.heic", "image/heic", MODEL_TARGET, || {
                Some(undecodable)
            })
            .is_none()
    );
}
