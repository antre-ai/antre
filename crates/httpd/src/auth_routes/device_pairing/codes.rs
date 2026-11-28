//! Short pairing codes: eight Crockford base32 characters (40 bits), shown
//! as `XXXX-XXXX`. Long enough that guessing within the code's lifetime and
//! the failure limits is hopeless, short enough to type on a phone.

/// Crockford base32: no I, L, O or U, so codes read aloud unambiguously.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
pub(crate) const CODE_LEN: usize = 8;

/// A new random code, in canonical form (no dash).
pub(crate) fn generate() -> String {
    let bytes: [u8; CODE_LEN] = rand::random();
    bytes
        .iter()
        .map(|byte| char::from(ALPHABET[usize::from(byte % 32)]))
        .collect()
}

/// The canonical form of what a person typed: case, dashes and spaces
/// ignored, and the letters Crockford folds (O → 0, I/L → 1) folded.
pub(crate) fn normalize(input: &str) -> Option<String> {
    let code: String = input
        .chars()
        .filter(|character| !matches!(character, '-' | ' ' | '\t'))
        .map(|character| match character.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        })
        .collect();
    (code.len() == CODE_LEN && code.bytes().all(|byte| ALPHABET.contains(&byte))).then_some(code)
}

/// `XXXX-XXXX`, for display.
pub(crate) fn display(code: &str) -> String {
    let (head, tail) = code.split_at(code.len() / 2);
    format!("{head}-{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_codes_are_canonical() {
        for _ in 0..200 {
            let code = generate();
            assert_eq!(normalize(&code).as_deref(), Some(code.as_str()));
        }
    }

    #[test]
    fn typing_mistakes_are_forgiven() {
        assert_eq!(normalize("abcd-ef01").as_deref(), Some("ABCDEF01"));
        assert_eq!(normalize(" abcd ef0l ").as_deref(), Some("ABCDEF01"));
        assert_eq!(normalize("ABCDEFOI").as_deref(), Some("ABCDEF01"));
    }

    #[test]
    fn malformed_codes_are_rejected() {
        assert_eq!(normalize(""), None);
        assert_eq!(normalize("ABCDEF0"), None);
        assert_eq!(normalize("ABCDEF012"), None);
        assert_eq!(normalize("ABCDEFU1"), None);
        assert_eq!(normalize("ABCD/EF0"), None);
    }

    #[test]
    fn codes_display_with_a_dash() {
        assert_eq!(display("ABCDEF01"), "ABCD-EF01");
    }
}
