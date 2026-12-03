//! Screen images: decoded once, scaled down and re-encoded as JPEG, which
//! is several times lighter than the PNG the SDK tools produce.

use std::io::Cursor;

use image::{DynamicImage, ImageFormat, codecs::jpeg::JpegEncoder, imageops::FilterType};

use crate::DeviceError;

/// Longest edge of a live-view frame.
pub const LIVE_MAX_EDGE: u32 = 1280;
/// Longest edge of a screenshot sent to the model.
pub const AGENT_MAX_EDGE: u32 = 1280;
const JPEG_QUALITY: u8 = 72;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    /// JPEG bytes.
    pub jpeg: Vec<u8>,
    /// Size of the JPEG.
    pub width: u32,
    pub height: u32,
    /// Size of the screen it was taken from.
    pub source_width: u32,
    pub source_height: u32,
}

impl Frame {
    #[must_use]
    pub fn data_uri(&self) -> String {
        use base64::Engine;
        format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&self.jpeg)
        )
    }
}

pub fn from_encoded(bytes: &[u8], max_edge: u32) -> Result<Frame, DeviceError> {
    let image =
        image::load_from_memory(bytes).map_err(|error| DeviceError::Image(error.to_string()))?;
    from_image(image, max_edge)
}

pub fn from_image(image: DynamicImage, max_edge: u32) -> Result<Frame, DeviceError> {
    let (source_width, source_height) = (image.width(), image.height());
    if source_width == 0 || source_height == 0 {
        return Err(DeviceError::Image("empty image".into()));
    }
    let scaled = if source_width.max(source_height) > max_edge {
        image.resize(max_edge, max_edge, FilterType::Triangle)
    } else {
        image
    };
    let rgb = scaled.to_rgb8();
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(Cursor::new(&mut jpeg), JPEG_QUALITY)
        .encode_image(&rgb)
        .map_err(|error| DeviceError::Image(error.to_string()))?;
    Ok(Frame {
        width: rgb.width(),
        height: rgb.height(),
        jpeg,
        source_width,
        source_height,
    })
}

/// Whether `bytes` start like an image the decoder knows.
#[must_use]
pub fn looks_like_image(bytes: &[u8]) -> bool {
    matches!(
        image::guess_format(bytes),
        Ok(ImageFormat::Png | ImageFormat::Jpeg)
    )
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
pub(crate) mod tests {
    use {super::*, image::RgbImage};

    pub fn png(width: u32, height: u32) -> Vec<u8> {
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(
            width,
            height,
            image::Rgb([10, 200, 30]),
        ));
        let mut bytes = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .unwrap();
        bytes
    }

    #[test]
    fn large_screens_are_scaled_down_keeping_the_ratio() {
        let frame = from_encoded(&png(1080, 2400), 1280).unwrap();
        assert_eq!((frame.source_width, frame.source_height), (1080, 2400));
        assert_eq!(frame.height, 1280);
        assert_eq!(frame.width, 576);
        assert!(looks_like_image(&frame.jpeg));
        assert!(frame.data_uri().starts_with("data:image/jpeg;base64,/9j/"));
    }

    #[test]
    fn small_screens_keep_their_size() {
        let frame = from_encoded(&png(300, 200), 1280).unwrap();
        assert_eq!((frame.width, frame.height), (300, 200));
    }

    #[test]
    fn garbage_is_an_error() {
        assert!(matches!(
            from_encoded(b"not an image", 100),
            Err(DeviceError::Image(_))
        ));
        assert!(!looks_like_image(b"nope"));
    }
}
