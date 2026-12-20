//! Interactive confirmation for actions that expose Antre beyond the local
//! machine. Factored out so the decision logic is unit-testable without a TTY.

use std::io::{BufRead, Write};

/// Whether a typed answer is an explicit yes. Anything else (including the
/// empty default) is treated as no, so exposure is opt-in.
#[must_use]
pub fn is_affirmative(answer: &str) -> bool {
    matches!(answer.trim().to_ascii_lowercase().as_str(), "y" | "yes")
}

/// Ask the operator to confirm an exposing action.
///
/// `assume_yes` is the `--yes` escape hatch for automation: it skips the
/// prompt and proceeds. Otherwise the prompt is written to `out`, one line is
/// read from `input`, and only an affirmative answer proceeds. End-of-input
/// (a non-interactive pipe with nothing to read) counts as no — fail closed.
pub fn confirm(
    assume_yes: bool,
    prompt: &str,
    input: &mut impl BufRead,
    out: &mut impl Write,
) -> std::io::Result<bool> {
    if assume_yes {
        return Ok(true);
    }
    write!(out, "{prompt} [y/N] ")?;
    out.flush()?;
    let mut line = String::new();
    if input.read_line(&mut line)? == 0 {
        return Ok(false);
    }
    Ok(is_affirmative(&line))
}

/// Confirm against the real stdin/stdout.
pub fn confirm_on_terminal(assume_yes: bool, prompt: &str) -> std::io::Result<bool> {
    let stdin = std::io::stdin();
    let mut reader = stdin.lock();
    let mut out = std::io::stdout();
    confirm(assume_yes, prompt, &mut reader, &mut out)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn only_yes_variants_are_affirmative() {
        for yes in ["y", "Y", "yes", "YES", " Yes ", "yes\n"] {
            assert!(is_affirmative(yes), "{yes:?} should be yes");
        }
        for no in ["", "n", "no", "nope", "sure", "1", "ok"] {
            assert!(!is_affirmative(no), "{no:?} should not be yes");
        }
    }

    #[test]
    fn assume_yes_skips_the_prompt() {
        let mut input = std::io::Cursor::new(b"n\n");
        let mut out = Vec::new();
        assert!(confirm(true, "expose?", &mut input, &mut out).unwrap());
        assert!(
            out.is_empty(),
            "no prompt should be written when --yes is set"
        );
    }

    #[test]
    fn affirmative_answer_proceeds_and_prompt_is_shown() {
        let mut input = std::io::Cursor::new(b"yes\n");
        let mut out = Vec::new();
        assert!(confirm(false, "expose Antre?", &mut input, &mut out).unwrap());
        assert!(String::from_utf8_lossy(&out).contains("expose Antre?"));
    }

    #[test]
    fn negative_and_empty_answers_refuse() {
        for answer in [&b"n\n"[..], b"\n", b"anything\n"] {
            let mut input = std::io::Cursor::new(answer);
            let mut out = Vec::new();
            assert!(!confirm(false, "expose?", &mut input, &mut out).unwrap());
        }
    }

    #[test]
    fn end_of_input_refuses() {
        let mut input = std::io::Cursor::new(b"");
        let mut out = Vec::new();
        assert!(!confirm(false, "expose?", &mut input, &mut out).unwrap());
    }
}
