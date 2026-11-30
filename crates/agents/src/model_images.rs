//! Model-sized copies of images.
//!
//! Sessions keep the original image: the UI, exports and downloads read it
//! from the history. Only requests to a model use a smaller copy, derived on
//! demand and kept in a bounded in-memory cache keyed by the original's hash
//! and the target size. See `docs/src/images.md` for why derivatives are not
//! stored.

use std::{
    collections::{BTreeMap, HashMap},
    io::Cursor,
    sync::{Arc, Mutex, MutexGuard, OnceLock},
};

use {
    base64::{Engine as _, engine::general_purpose::STANDARD},
    image::{DynamicImage, ImageReader, codecs::jpeg::JpegEncoder, imageops::FilterType},
    sha2::{Digest, Sha256},
};

#[cfg(feature = "metrics")]
use antre_metrics::{counter, histogram, labels, media as media_metrics};

/// Longest-edge pixel cap for images sent to a model.
///
/// Vision models downsample internally (Claude effectively caps the long edge
/// near ~1568px / ~1.15 MP), so a 4032×3024 phone photo sent at full
/// resolution only wastes tokens: as base64 a single such image can exceed the
/// whole context budget.
pub const MAX_IMAGE_EDGE: u32 = 1568;

/// Largest decoded image Anthropic accepts per image.
pub const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;

/// What model requests get: images within [`MAX_IMAGE_EDGE`] and
/// [`MAX_IMAGE_BYTES`].
pub const MODEL_TARGET: Target = Target {
    max_edge: MAX_IMAGE_EDGE,
    max_bytes: MAX_IMAGE_BYTES,
};

/// Payloads this small (~64K tokens) are sent as they are, without hashing or
/// decoding.
const SKIP_BELOW_BASE64_LEN: usize = 256 * 1024;

/// Image data is untrusted (channel uploads, tool output): a tiny file
/// declaring huge dimensions must not make the decoder allocate gigabytes.
const MAX_DECODE_EDGE: u32 = 16_384;
const MAX_DECODE_ALLOC: u64 = 256 * 1024 * 1024;

const JPEG_QUALITIES: [u8; 4] = [85, 70, 55, 40];

/// Derivatives kept in memory. A 1568 px JPEG is a few hundred KB of base64,
/// so this holds a couple of hundred images.
const CACHE_BUDGET_BYTES: usize = 64 * 1024 * 1024;

/// Accounted size of an entry that records "send the original".
const ORIGINAL_ENTRY_BYTES: usize = 64;

/// The size a derivative must fit. Derivatives are always JPEG.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Target {
    pub max_edge: u32,
    pub max_bytes: usize,
}

/// An image as sent to a model: media type and base64 data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModelImage {
    pub media_type: String,
    pub data: String,
}

#[derive(Debug, Clone)]
enum Derived {
    /// The original already fits, or cannot be shrunk: send it as is.
    Original,
    Copy(Arc<ModelImage>),
}

impl Derived {
    fn cost(&self) -> usize {
        match self {
            Self::Original => ORIGINAL_ENTRY_BYTES,
            Self::Copy(image) => image.data.len() + image.media_type.len(),
        }
    }
}

type Key = ([u8; 32], Target);

struct Entry {
    derived: Derived,
    tick: u64,
}

#[derive(Default)]
struct Lru {
    entries: HashMap<Key, Entry>,
    order: BTreeMap<u64, Key>,
    bytes: usize,
    tick: u64,
}

impl Lru {
    fn get(&mut self, key: &Key) -> Option<Derived> {
        self.tick += 1;
        let tick = self.tick;
        let entry = self.entries.get_mut(key)?;
        self.order.remove(&entry.tick);
        entry.tick = tick;
        self.order.insert(tick, *key);
        Some(entry.derived.clone())
    }

    fn insert(&mut self, key: Key, derived: Derived, budget: usize) {
        let cost = derived.cost();
        if cost > budget {
            return;
        }
        self.remove(&key);
        self.tick += 1;
        self.order.insert(self.tick, key);
        self.entries.insert(key, Entry {
            derived,
            tick: self.tick,
        });
        self.bytes += cost;
        while self.bytes > budget {
            let Some((_, oldest)) = self.order.pop_first() else {
                break;
            };
            if let Some(entry) = self.entries.remove(&oldest) {
                self.bytes -= entry.derived.cost();
            }
        }
    }

    fn remove(&mut self, key: &Key) {
        if let Some(entry) = self.entries.remove(key) {
            self.order.remove(&entry.tick);
            self.bytes -= entry.derived.cost();
        }
    }
}

/// Content-addressed cache of model-sized image copies.
pub struct DerivativeCache {
    lru: Mutex<Lru>,
    budget: usize,
}

impl DerivativeCache {
    #[must_use]
    pub fn new(budget: usize) -> Self {
        Self {
            lru: Mutex::new(Lru::default()),
            budget,
        }
    }

    /// The process-wide cache used by model requests.
    pub fn global() -> &'static Self {
        static CACHE: OnceLock<DerivativeCache> = OnceLock::new();
        CACHE.get_or_init(|| Self::new(CACHE_BUDGET_BYTES))
    }

    /// The image to send in place of `data`, derived once per original and
    /// target. A failed derivation sends the original: an oversized image is
    /// better than a dropped one.
    #[must_use]
    pub fn image_for(&self, media_type: &str, data: &str, target: Target) -> ModelImage {
        match self.derived(data, target) {
            Derived::Original => ModelImage {
                media_type: media_type.to_string(),
                data: data.to_string(),
            },
            Derived::Copy(image) => (*image).clone(),
        }
    }

    fn derived(&self, data: &str, target: Target) -> Derived {
        if data.len() < SKIP_BELOW_BASE64_LEN {
            return Derived::Original;
        }
        let key: Key = (Sha256::digest(data.as_bytes()).into(), target);
        let cached = self.lock().get(&key);
        #[cfg(feature = "metrics")]
        counter!(
            media_metrics::IMAGE_CACHE_LOOKUPS_TOTAL,
            labels::STATUS => if cached.is_some() { "hit" } else { "miss" }
        )
        .increment(1);
        if let Some(derived) = cached {
            return derived;
        }
        // Derived outside the lock: decoding a photo takes tens of
        // milliseconds. Two callers racing on the same image both derive it.
        let derived = derive(data, target);
        self.lock().insert(key, derived.clone(), self.budget);
        derived
    }

    /// The image to send for an original stored as a file, cached under `id`:
    /// a name that never points to other bytes, such as a session media
    /// reference. `read` loads the file only on a cache miss. `None` when the
    /// file cannot be read or cannot be brought within `target`: a model
    /// rejects an oversized image, so the caller sends a placeholder instead.
    #[must_use]
    pub fn image_for_file(
        &self,
        id: &str,
        media_type: &str,
        target: Target,
        read: impl FnOnce() -> Option<Vec<u8>>,
    ) -> Option<ModelImage> {
        let key: Key = (
            Sha256::digest(format!("file:{id}").as_bytes()).into(),
            target,
        );
        let cached = self.lock().get(&key);
        #[cfg(feature = "metrics")]
        counter!(
            media_metrics::IMAGE_CACHE_LOOKUPS_TOTAL,
            labels::STATUS => if cached.is_some() { "hit" } else { "miss" }
        )
        .increment(1);
        if let Some(Derived::Copy(image)) = cached {
            return Some((*image).clone());
        }
        let bytes = read()?;
        match derive_bytes(&bytes, target) {
            Derived::Copy(image) => {
                self.lock()
                    .insert(key, Derived::Copy(Arc::clone(&image)), self.budget);
                Some((*image).clone())
            },
            Derived::Original => (bytes.len() <= target.max_bytes).then(|| ModelImage {
                media_type: media_type.to_string(),
                data: STANDARD.encode(&bytes),
            }),
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.lock().entries.len()
    }

    #[cfg(test)]
    fn bytes(&self) -> usize {
        self.lock().bytes
    }

    fn lock(&self) -> MutexGuard<'_, Lru> {
        self.lru.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The image to send to a model in place of an original, from the global
/// cache.
#[must_use]
pub fn model_image(media_type: &str, data: &str) -> ModelImage {
    DerivativeCache::global().image_for(media_type, data, MODEL_TARGET)
}

/// [`DerivativeCache::image_for_file`] from the global cache, for model
/// requests. Blocking: it may read and decode the file.
#[must_use]
pub fn model_image_for_file(
    id: &str,
    media_type: &str,
    read: impl FnOnce() -> Option<Vec<u8>>,
) -> Option<ModelImage> {
    DerivativeCache::global().image_for_file(id, media_type, MODEL_TARGET, read)
}

/// Derive the model copies of `images` (base64 payloads) on the blocking pool,
/// so the request builders that run later on the async runtime only hit the
/// cache.
pub async fn prepare(images: Vec<String>) {
    if images.iter().all(|data| data.len() < SKIP_BELOW_BASE64_LEN) {
        return;
    }
    let _ = tokio::task::spawn_blocking(move || {
        let cache = DerivativeCache::global();
        for data in &images {
            let _ = cache.derived(data, MODEL_TARGET);
        }
    })
    .await;
}

fn derive(b64: &str, target: Target) -> Derived {
    let Ok(bytes) = STANDARD.decode(b64) else {
        return Derived::Original;
    };
    derive_bytes(&bytes, target)
}

fn derive_bytes(bytes: &[u8], target: Target) -> Derived {
    let Some((width, height)) = dimensions(bytes) else {
        return Derived::Original;
    };
    let too_large = width.max(height) > target.max_edge;
    if !too_large && bytes.len() <= target.max_bytes {
        return Derived::Original;
    }
    #[cfg(feature = "metrics")]
    let started = std::time::Instant::now();
    let Some(decoded) = decode_with_limits(bytes, MAX_DECODE_EDGE) else {
        return Derived::Original;
    };
    let resized = if too_large {
        decoded.resize(target.max_edge, target.max_edge, FilterType::Triangle)
    } else {
        decoded
    };
    // JPEG has no alpha channel: flatten to RGB before encoding.
    let rgb = DynamicImage::ImageRgb8(resized.to_rgb8());
    let Some(jpeg) = encode_within(&rgb, target.max_bytes) else {
        return Derived::Original;
    };
    if jpeg.len() >= bytes.len() {
        return Derived::Original;
    }
    #[cfg(feature = "metrics")]
    {
        counter!(media_metrics::IMAGE_RESIZES_TOTAL, labels::FORMAT => "jpeg").increment(1);
        histogram!(media_metrics::IMAGE_RESIZE_DURATION_SECONDS)
            .record(started.elapsed().as_secs_f64());
    }
    Derived::Copy(Arc::new(ModelImage {
        media_type: "image/jpeg".to_string(),
        data: STANDARD.encode(jpeg),
    }))
}

fn encode_within(image: &DynamicImage, max_bytes: usize) -> Option<Vec<u8>> {
    let mut smallest = None;
    for quality in JPEG_QUALITIES {
        let mut out = Vec::new();
        image
            .write_with_encoder(JpegEncoder::new_with_quality(&mut out, quality))
            .ok()?;
        if out.len() <= max_bytes {
            return Some(out);
        }
        smallest = Some(out);
    }
    smallest
}

fn dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()
}

pub(crate) fn decode_with_limits(bytes: &[u8], max_edge: u32) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(max_edge);
    limits.max_image_height = Some(max_edge);
    limits.max_alloc = Some(MAX_DECODE_ALLOC);
    reader.limits(limits);
    reader.decode().ok()
}

#[cfg(test)]
#[path = "model_images_tests.rs"]
mod tests;
