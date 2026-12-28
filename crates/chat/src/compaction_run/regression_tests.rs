//! Characterization tests for compaction losing the state a session needs
//! to resume.
//!
//! Repeated compactions keep the technical results but lose the active
//! thread: (1) an idea the user proposed and nobody decided on yet, (2) the
//! nuance of the answer to it, (3) a decision with an exact value, (4) the
//! agreed next action, (5) the exact current state. The agent then
//! rediscovers its own work and drifts.
//!
//! These tests pass on the current code and document the loss. Invert or
//! remove each one when the fix it describes lands.
//!
//! The scenario is synthetic: the five resumption facts are buried in
//! ordinary technical turns, and the next action is said in French, which
//! the English keyword detection of `deterministic` mode cannot catch.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::{harder, structured::Summary},
    crate::compaction::{
        compress_summary, compute_compaction_summary, get_compact_continuation_message,
    },
    antre_config::{CompactionConfig, CompactionMode},
    serde_json::{Value, json},
};

const IDEA: &str = "rejouer les journaux depuis leurs archives brutes";
const NUANCE: &str = "rejeu incrémental depuis le dernier instantané";
const DECISION: &str = "0x4d2e9a71c03b5f68";
const NEXT_ACTION: &str = "recompiler le lecteur avec les traces activées";
const EXACT_STATE: &str = "lot_8c41d2e";

fn user(text: &str) -> Value {
    json!({"role": "user", "content": text})
}

fn assistant(text: &str) -> Value {
    json!({"role": "assistant", "content": text})
}

/// Ordinary technical work: no idea, no decision, no action.
fn filler_turns(seed: usize, count: usize) -> Vec<Value> {
    (0..count)
        .flat_map(|i| {
            let n = seed * 100 + i;
            [
                user(&format!("regarde out/batches/batch_{n}.json")),
                assistant(&format!(
                    "Le lot {n} se convertit : 2/2 OK, sortie \
                     out/columnar/batch_{n}.parquet (~14 Mio)."
                )),
            ]
        })
        .collect()
}

/// A session whose objective, idea, nuance, decision, exact state and next
/// action are buried in 44 messages of routine work.
fn migration_history() -> Vec<Value> {
    let mut messages = vec![
        user(
            "Objectif : migrer l'ingestion des journaux de facturation vers le \
             format en colonnes, sans perdre une seule ligne, et garder les \
             rapports mensuels identiques.",
        ),
        assistant(
            "Compris. Je lis docs/README.md et docs/MIGRATION.md, les sources \
             de vérité du projet.",
        ),
    ];
    messages.extend(filler_turns(1, 6));
    messages.push(user(&format!(
        "Idée : plutôt que de corriger chaque lot fautif un par un, on pourrait \
         {IDEA} — ça évite de reconstituer l'état exact de chaque lot."
    )));
    messages.push(assistant(&format!(
        "Tout rejouer d'un coup est impossible sans un état cohérent : chaque \
         lot dépend des précédents. Mais ton idée marche par {NUANCE}, dont \
         l'état est connu."
    )));
    messages.extend(filler_turns(2, 6));
    messages.push(assistant(&format!(
        "Vérifié : la somme de contrôle {DECISION} n'est pas perdue à la \
         lecture, elle est dans l'en-tête. Le défaut est dans l'écriture du \
         pied de page."
    )));
    messages.push(assistant(&format!(
        "État actuel : le convertisseur NEXTGEN écrit le lot {EXACT_STATE} \
         vide (0 ligne) ; le pied de page n'est pas relu."
    )));
    messages.push(user(&format!(
        "OK. Alors on instrumente : {NEXT_ACTION} (reader.rs, read_footer) \
         pour voir pourquoi le pied de page n'est pas relu. C'est ça la suite."
    )));
    messages.push(assistant(
        "Je vérifie que l'image de build en cache suffit pour recompiler hors \
         ligne.",
    ));
    messages.extend(filler_turns(3, 6));
    messages
}

/// The next cycle's history: the continuation message of the compressed
/// summary, then new work on top, as `deterministic` produces it.
fn history_after(compressed: &str) -> Vec<Value> {
    let continuation = format!(
        "[Conversation Summary]\n\n{}",
        get_compact_continuation_message(compressed, false)
    );
    let mut next = vec![user(&continuation)];
    next.extend(filler_turns(4, 4));
    next
}

/// One full `deterministic` cycle: summary, compression, continuation
/// message, new work on top.
fn deterministic_cycle(history: &[Value]) -> (String, Vec<Value>) {
    let merged = compute_compaction_summary(history).unwrap();
    let compressed = compress_summary(&merged);
    let next = history_after(&compressed);
    (compressed, next)
}

#[test]
fn characterization_deterministic_loses_active_state_at_cycle_1() {
    let (summary, _) = deterministic_cycle(&migration_history());
    // `compute_compaction_summary` keeps only the last three user messages,
    // cut short, matches English keywords only, and keeps the last assistant
    // message, which is filler here.
    for needle in [IDEA, NUANCE, DECISION, NEXT_ACTION] {
        assert!(
            !summary.contains(needle),
            "this test documents a LOSS: {needle:?} should not survive \
             deterministic mode on the current code; if it does, update the \
             diagnosis"
        );
    }
    // The exact state survives by accident: "NEXTGEN" contains the English
    // keyword "next", which `infer_pending_work` picks up.
    assert!(summary.contains(EXACT_STATE));
}

#[test]
fn characterization_second_cycle_drops_the_old_timeline() {
    let (_, next) = deterministic_cycle(&migration_history());
    // The second cycle's summary before compression, to separate the merge
    // from the budget.
    let raw_second = compute_compaction_summary(&next).unwrap();
    assert!(
        raw_second.contains("Previously compacted context"),
        "the merge carries over the previous cycle's highlights"
    );
    // Only the new timeline survives: the previous cycle's entries are gone.
    assert_eq!(raw_second.matches("- Key timeline:").count(), 1);
    assert!(
        !raw_second.contains("sources de vérité"),
        "the previous cycle's timeline (its opening message) is dropped"
    );
    assert!(raw_second.contains("batch_40"));
    // What the merge keeps from the old summary is its stale "Current work",
    // filler from cycle 1, not the resumption state.
    assert!(raw_second.contains("Current work: Le lot 305 se convertit"));
}

/// Notes a good summary model would write, in the order of the summary
/// template.
fn full_notes() -> String {
    [
        "## Request and Intent\nMigrer l'ingestion des journaux de facturation \
         vers le format en colonnes, rapports mensuels identiques.",
        "## Constraints\nUn seul convertisseur à la fois, lots de ~1 Mio ; \
         preuves strictes : SHA256 exact, nombre de lignes identique.",
        &format!(
            "## Decisions\nLa somme de contrôle {DECISION} n'est pas perdue à \
             la lecture (en-tête). Écarté : corriger chaque lot fautif un par \
             un, impossible sans état cohérent."
        ),
        "## Files\ndocs/MIGRATION.md (source de vérité), \
         out/batches/manifest.json.",
        &format!(
            "## Errors and Fixes\n{}",
            (1..9)
                .map(|i| format!(
                    "- Erreur de build n°{i} : le cache pointait vers un ancien \
                     chemin, corrigé."
                ))
                .collect::<Vec<_>>()
                .join("\n")
        ),
        &format!(
            "## User Messages\nL'utilisateur a proposé de {IDEA} plutôt que de \
             corriger chaque lot fautif."
        ),
        "## Pending Tasks\nCorriger l'écriture du pied de page.",
        &format!(
            "## Current Work\nLe lot {EXACT_STATE} est vide (0 ligne) ; le pied \
             de page n'est pas relu. Nuance : possible par {NUANCE}."
        ),
        &format!("## Next Step\n{NEXT_ACTION} (reader.rs: read_footer)."),
    ]
    .join("\n\n")
}

#[cfg(feature = "llm-compaction")]
#[test]
fn characterization_budget_cut_amputates_the_resumption_tail() {
    let notes = full_notes();
    // `cut_at_line` cuts the end of the string: under pressure, the sections
    // the template writes last, the ones resumption needs most, go first.
    let cut = super::summarize::cut_at_line(&notes, 1_200);
    assert!(
        cut.contains("## Errors and Fixes"),
        "the top of the template survives the cut"
    );
    assert!(
        !cut.contains("## Next Step"),
        "documents the loss of the next step"
    );
    assert!(!cut.contains(NUANCE), "documents the loss of the nuance");
    assert!(cut.contains("[The end of this summary was cut"));
}

#[test]
fn characterization_compress_drops_tail_lines_first() {
    let mut lines = vec!["# Résumé".to_string()];
    for i in 0..20 {
        lines.push(format!(
            "- Ancienne erreur n°{i}, résolue et sans intérêt pour la suite"
        ));
    }
    lines.push(format!("- Prochaine action : {NEXT_ACTION}"));
    lines.push(format!("- État exact : lot {EXACT_STATE} vide"));
    let input = lines.join("\n");
    assert!(input.len() > 1_200);
    let compressed = compress_summary(&input);
    // `compress_summary` drops candidate lines from the end: the last two,
    // the only ones resumption needs, go before twenty resolved errors.
    assert!(!compressed.contains(NEXT_ACTION));
    assert!(!compressed.contains(EXACT_STATE));
    assert!(compressed.contains("Ancienne erreur n°0"));
    assert!(compressed.contains("[... "));
}

fn written_summary(history: &[Value]) -> Summary {
    Summary {
        text: full_notes(),
        covered: history.len(),
        input_tokens: 0,
        output_tokens: 0,
        model: "test::writer".into(),
    }
}

#[test]
fn characterization_harder_can_swap_a_summary_for_the_deterministic_index() {
    let history = migration_history();
    let config = CompactionConfig::default();
    // A tiny window: even the tight switch does not free enough, and the
    // last stage of `harder` is bare deterministic, which drops a summary
    // the model wrote.
    let candidates = harder(&history, &config, 150, Some(&written_summary(&history)));
    let last = candidates.last().unwrap();
    assert_eq!(last.effective_mode, CompactionMode::Deterministic);
    let text = last.history[0]["content"].as_str().unwrap();
    assert!(!text.contains(IDEA));
    assert!(!text.contains(NEXT_ACTION));
    assert!(text.contains("[Conversation Summary]"));
}
