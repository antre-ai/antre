//! Text conversion helpers shared by the llama.cpp backends.

use {
    encoding_rs::Decoder,
    llama_cpp_2::{model::LlamaModel, token::LlamaToken},
};

/// Tokenize a prompt, adding BOS when the model expects it and parsing
/// special tokens written in chat templates.
pub(crate) fn tokenize(model: &LlamaModel, prompt: &str) -> Vec<LlamaToken> {
    model.vocab().tokenize(prompt.as_bytes(), true, true)
}

/// Decode one token through a streaming UTF-8 decoder, so a multi-byte
/// character split across tokens is emitted once it is complete.
pub(crate) fn token_piece(model: &LlamaModel, token: LlamaToken, decoder: &mut Decoder) -> String {
    let bytes = model.vocab().token_to_piece(token, true, None);
    let mut piece = String::with_capacity(
        decoder
            .max_utf8_buffer_length(bytes.len())
            .unwrap_or(bytes.len() * 3),
    );
    let _ = decoder.decode_to_string(&bytes, &mut piece, false);
    piece
}

#[allow(clippy::unwrap_used)]
#[cfg(test)]
mod tests {
    #[test]
    fn decoder_holds_split_multibyte_characters() {
        let mut decoder = encoding_rs::UTF_8.new_decoder();
        let bytes = "é".as_bytes();
        let mut first = String::with_capacity(8);
        let _ = decoder.decode_to_string(&bytes[..1], &mut first, false);
        let mut second = String::with_capacity(8);
        let _ = decoder.decode_to_string(&bytes[1..], &mut second, false);
        assert_eq!(first, "");
        assert_eq!(second, "é");
    }
}
