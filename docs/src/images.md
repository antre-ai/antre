# Images

Antre keeps the images you send as you sent them. The chat, session exports and
downloads all use that original. Only what goes to a model is
resized, because vision models gain nothing from very large images and a
full-size phone photo can fill the whole context window.

## What is stored

| Source | Stored in the session |
|---|---|
| Web chat upload or paste | The original (images over 5 MB are attached as files) |
| Telegram, WhatsApp, Discord, Signal photo | The original, up to 10 MB |
| Telegram image sent as a file | The original, up to 10 MB |
| Browser and tool screenshots | The original, in the session media folder |

An inbound channel image over 10 MB is replaced in the conversation by a
reduced copy, because the history keeps images inline. WhatsApp and Telegram
also save the received file in the session media folder, so the original stays
available there.

## What a model receives

Before a request is sent, each image is checked against two limits:

- the longest side is at most **1568 px**, the size where Claude and other
  vision models stop gaining detail;
- the image is at most **5 MB** once decoded, Anthropic's per-image limit.

An image within both limits is sent unchanged. A larger one is resized to fit
(keeping its proportions) and sent as JPEG. If an image cannot be decoded (for
example HEIC), the original is sent: an oversized image is better than a
missing one.

The same rule applies to images in the current message, in earlier messages of
the session, and in tool results.

## Resized copies are cached, not stored

The resized copy is computed when it is first needed and kept in a memory
cache. The cache is keyed by a SHA-256 hash of the original and the target
size, holds up to 64 MB of copies, and drops the least recently used ones
first. After a restart, each image is resized again the first time it is sent.

We chose this over storing one resized copy next to each original:

- **The UI cannot show the copy.** The session history, which the chat,
  exports and downloads read, only ever contains originals. A copy stored
  beside them would be one wrong field away from being displayed.
- **Nothing to migrate.** Changing the size limit, or later sending different
  sizes to different providers, changes the cache key. Stored copies would all
  need to be regenerated.
- **Nothing left behind.** Deleting a session deletes its images. A copy on
  disk, in the session or in a separate cache folder, would need its own
  cleanup, and a missed one keeps a private image around.
- **Same image, same work.** A photo forwarded to several sessions, or kept by
  a fork, is resized once.

The cost is one resize per image after each restart, a fraction of a second
per photo, done on a background thread before the request is built.

## Metrics

- `antre_media_image_cache_lookups_total{status}`, where `status` is `hit` or
  `miss`
- `antre_media_image_resizes_total{format}` and
  `antre_media_image_resize_duration_seconds` for each resized copy produced
