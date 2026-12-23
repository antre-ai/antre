//! Tests de régression pour la perte de contexte de reprise en compaction.
//!
//! Cas de référence : une longue session de reverse engineering où les
//! résumés successifs gardaient les résultats techniques mais perdaient
//! (1) une idée proposée par l'utilisateur (émuler les micro-VM depuis leurs
//! entrées), (2) la nuance de la réponse (impossible au terminal sans
//! contexte cohérent, possible par forward-replay depuis un prédécesseur),
//! (3) la prochaine action décidée, (4) l'état courant exact — l'agent a
//! ensuite redécouvert ses propres artefacts et dérivé.
//!
//! Deux familles de tests :
//!
//! - `characterization_*` : **passent** sur le code actuel et documentent la
//!   perte (voir DIAGNOSTIC.md du projet d'analyse). Ils devront être
//!   inversés ou supprimés quand le correctif correspondant atterrit.
//! - `fix_*` : `#[ignore]`, **rouges** aujourd'hui ; ils décrivent le
//!   comportement attendu. Retirer l'attribut dans la PR du correctif.
//!
//! Le scénario `vanguard_like_history` est synthétique : les cinq éléments
//! de reprise sont noyés dans du travail technique ordinaire, et la prochaine
//! action est dite en français, que la détection par mots-clés anglais
//! (`todo`, `next`, `pending`…) du mode `deterministic` ne peut pas attraper.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use {
    super::{harder, structured::Summary},
    crate::compaction::{
        compress_summary, compute_compaction_summary, get_compact_continuation_message,
    },
    antre_config::{CompactionConfig, CompactionMode},
    serde_json::{Value, json},
};

// ── Le scénario synthétique ──────────────────────────────────────────

const IDEA: &str = "émuler les micro-VM depuis leurs entrées";
const NUANCE: &str = "forward-replay depuis un prédécesseur";
const DECISION: &str = "0xac46e21d67ccace1";
const NEXT_ACTION: &str = "rebuilder retdec avec le decoder instrumenté";
const EXACT_STATE: &str = "tail_177e3e5";

fn user(text: &str) -> Value {
    json!({"role": "user", "content": text})
}

fn assistant(text: &str) -> Value {
    json!({"role": "assistant", "content": text})
}

/// Du travail technique ordinaire : ni idée, ni décision, ni action.
fn filler_turns(seed: usize, count: usize) -> Vec<Value> {
    (0..count)
        .flat_map(|i| {
            let n = seed * 100 + i;
            [
                user(&format!("regarde out/json/vgk_chunk_{n}.json")),
                assistant(&format!(
                    "Le chunk {n} décode : 2/2 OK, sortie \
                     out/decompiled/retdec/vgk_chunk_{n}.c (~14 Mio)."
                )),
            ]
        })
        .collect()
}

/// La session : objectif, idée, nuance, décision, état exact, prochaine
/// action — noyés dans 44 messages de travail courant.
fn vanguard_like_history() -> Vec<Value> {
    let mut messages = vec![
        user(
            "Objectif : dévirtualiser Griffin avec Unicorn + RetDec, produire \
              une décompilation C exploitable de vgk, comprendre l'erreur \
              Vanguard 647 (0xC0000365), faire charger vgk dans la VM Valo.",
        ),
        assistant(
            "Compris. Je lis docs/README.md et docs/ETAT-DECOMPILATION.md, \
                   les sources de vérité du projet.",
        ),
    ];
    messages.extend(filler_turns(1, 6));
    messages.push(user(&format!(
        "Idée : plutôt que de chercher chaque contexte terminal un par un, on \
         pourrait {IDEA} — ça évite de reconstituer l'état exact à chaque point."
    )));
    messages.push(assistant(&format!(
        "Directement au terminal c'est impossible sans contexte cohérent : les \
         registres et la mémoire dépendent de tout le chemin. Mais ton idée \
         marche par {NUANCE} dont l'état est connu."
    )));
    messages.extend(filler_turns(2, 6));
    messages.push(assistant(&format!(
        "Vérifié : la constante K = {DECISION} n'est pas perdue au décodage, \
         elle est dans le LLVM IR en décimal signé. Le défaut est dans la \
         reconstruction du corps/CFG par le provider Griffin."
    )));
    messages.push(assistant(&format!(
        "État actuel : le pilote NEXT28 produit une fonction {EXACT_STATE} \
         essentiellement vide (return result;) ; le jmp rax terminal n'est \
         pas transformé en continuation."
    )));
    messages.push(user(&format!(
        "OK. Alors on instrumente : {NEXT_ACTION} (decoder.cpp, \
         initJumpTargets) pour voir pourquoi le jmp rax n'est pas résolu. \
         C'est ça la suite."
    )));
    messages.push(assistant(
        "Je vérifie que les headers LLVM précompilés de \
                             nixenv/logs/SPILLRUN_install suffisent pour un \
                             rebuild sans /nix.",
    ));
    messages.extend(filler_turns(3, 6));
    messages
}

/// L'historique du cycle suivant : le message de continuation du résumé
/// compressé, puis du travail neuf (comme deterministic.rs:16-39 le produit).
fn history_after(compressed: &str) -> Vec<Value> {
    let continuation = format!(
        "[Conversation Summary]\n\n{}",
        get_compact_continuation_message(compressed, false)
    );
    let mut next = vec![user(&continuation)];
    next.extend(filler_turns(4, 4));
    next
}

/// Un cycle complet du mode `deterministic` : résumé, compression,
/// message de continuation, travail neuf par-dessus.
fn deterministic_cycle(history: &[Value]) -> (String, Vec<Value>) {
    let merged = compute_compaction_summary(history).unwrap();
    let compressed = compress_summary(&merged);
    let next = history_after(&compressed);
    (compressed, next)
}

// ── 1. Characterization : deterministic perd l'actif dès le cycle 1 ──

#[test]
fn characterization_deterministic_loses_active_state_at_cycle_1() {
    let (summary, _) = deterministic_cycle(&vanguard_like_history());
    // compaction.rs:538-550 ne garde que les 3 derniers messages user
    // (160 caractères), :553-570 ne matche que des mots-clés anglais, et
    // :606-614 retient le dernier message assistant — du filler, ici.
    for needle in [IDEA, NUANCE, DECISION, NEXT_ACTION] {
        assert!(
            !summary.contains(needle),
            "ce test documente une PERTE : {needle:?} ne doit pas survivre au \
             mode deterministic sur le code actuel ; s'il survit, le diagnostic \
             est à mettre à jour"
        );
    }
    // L'état exact, lui, survit — par accident : « NEXT28 » contient le
    // mot-clé anglais « next », qui déclenche infer_pending_work. C'est la
    // seule des cinq informations de reprise qui passe, et pas parce que
    // l'algorithme savait qu'elle comptait.
    assert!(summary.contains(EXACT_STATE));
}

// ── 2. Characterization : le merge jette la timeline du cycle précédent ──

#[test]
fn characterization_second_cycle_drops_the_old_timeline() {
    let (_, next) = deterministic_cycle(&vanguard_like_history());
    // Résumé du second cycle AVANT compression, pour isoler le comportement
    // du merge (compaction.rs:98-125) de celui du budget.
    let raw_second = compute_compaction_summary(&next).unwrap();
    assert!(
        raw_second.contains("Previously compacted context"),
        "le merge doit reporter les points hauts du cycle précédent"
    );
    // Une seule timeline survit : la nouvelle. Les entrées du cycle
    // précédent (filler 3xx) ont disparu au profit des nouvelles (4xx).
    assert_eq!(raw_second.matches("- Key timeline:").count(), 1);
    assert!(
        !raw_second.contains("sources de vérité"),
        "la timeline du cycle précédent (head 3 : message d'ouverture) est jetée"
    );
    assert!(raw_second.contains("vgk_chunk_40"));
    // Ce que le merge garde de l'ancien résumé, ce sont ses points hauts —
    // et donc le « Current work » périmé du cycle 1 (du filler), pas l'état
    // de reprise. Le résumé portait du technique, pas de l'actif.
    assert!(raw_second.contains("Current work: Le chunk 305 décode"));
}

// ── 3. Characterization : cut_at_line ampute la fin, où vivent Current Work
//        et Next Step (template summarize.rs:36-65) ──

/// Des notes « idéales » : ce qu'un bon modèle de résumé écrirait, dans
/// l'ordre exact du template (summarize.rs:36-65).
fn full_notes() -> String {
    [
        "## Request and Intent\nDévirtualiser Griffin (Unicorn + RetDec), \
         charger vgk dans la VM Valo, faire tourner Valorant.",
        "## Constraints\nUn seul RetDec à la fois, morceaux ~1 Mio ; preuves \
         strictes : SHA256 exact, replay concordant, aucun zero-fill.",
        &format!(
            "## Decisions\nK = {DECISION} n'est pas perdue au décodage \
                  (LLVM IR, décimal signé). Écarté : chercher chaque contexte \
                  terminal un par un — impossible sans contexte cohérent."
        ),
        "## Files\ndocs/ETAT-DECOMPILATION.md (source de vérité), \
         out/json/vgk_12nov_tailchain.sidecar.json.",
        &format!(
            "## Errors and Fixes\n{}",
            (1..9)
                .map(|i| format!(
                    "- Erreur de build n°{i} : CMakeCache \
                                  pointait vers /nix, corrigé."
                ))
                .collect::<Vec<_>>()
                .join("\n")
        ),
        &format!(
            "## User Messages\nL'utilisateur a proposé d'{IDEA} plutôt \
                  que de chercher chaque contexte terminal."
        ),
        "## Pending Tasks\nCorriger la reconstruction du corps/CFG du provider.",
        &format!(
            "## Current Work\nLa fonction {EXACT_STATE} est vide \
                  (return result;) ; le jmp rax n'est pas transformé. \
                  Nuance : possible par {NUANCE}."
        ),
        &format!("## Next Step\n{NEXT_ACTION} (decoder.cpp: initJumpTargets)."),
    ]
    .join("\n\n")
}

#[cfg(feature = "llm-compaction")]
#[test]
fn characterization_budget_cut_amputates_the_resumption_tail() {
    let notes = full_notes();
    // cut_at_line (summarize.rs) coupe au budget en fin de chaîne : sous pression,
    // les sections les plus critiques pour la reprise — celles que le
    // template écrit en dernier — partent les premières.
    let cut = super::summarize::cut_at_line(&notes, 1_200);
    assert!(
        cut.contains("## Errors and Fixes"),
        "le haut du template survit à la coupe"
    );
    assert!(
        !cut.contains("## Next Step"),
        "documente la perte de la suite"
    );
    assert!(!cut.contains(NUANCE), "documente la perte de la nuance");
    assert!(cut.contains("[The end of this summary was cut"));
}

// ── 4. Characterization : compress_body jette les lignes de fin en premier ──

#[test]
fn characterization_compress_drops_tail_lines_first() {
    let mut lines = vec!["# Résumé".to_string()];
    for i in 0..20 {
        lines.push(format!(
            "- Ancienne erreur n°{i}, résolue et sans intérêt pour la suite"
        ));
    }
    lines.push(format!("- Prochaine action : {NEXT_ACTION}"));
    lines.push(format!("- État exact : fonction {EXACT_STATE} vide"));
    let input = lines.join("\n");
    assert!(input.len() > 1_200);
    let compressed = compress_summary(&input);
    // compaction.rs:354-372 jette les candidats DEPUIS LA FIN : les deux
    // dernières lignes — les seules utiles à la reprise — partent avant
    // les vingt erreurs résolues.
    assert!(!compressed.contains(NEXT_ACTION));
    assert!(!compressed.contains(EXACT_STATE));
    assert!(compressed.contains("Ancienne erreur n°0"));
    assert!(compressed.contains("[... "));
}

// ── 5. Characterization : harder() peut remplacer un résumé de modèle par
//        l'index deterministic de 1 200 caractères (runner.rs:228-248) ──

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
    let history = vanguard_like_history();
    let config = CompactionConfig::default();
    // Fenêtre minuscule : même la version « serrée » du switch ne libère
    // pas assez, et le dernier étage de harder() est deterministic nu.
    let candidates = harder(&history, &config, 150, Some(&written_summary(&history)));
    let last = candidates.last().unwrap();
    assert_eq!(last.effective_mode, CompactionMode::Deterministic);
    let text = last.history[0]["content"].as_str().unwrap();
    assert!(!text.contains(IDEA));
    assert!(!text.contains(NEXT_ACTION));
    assert!(text.contains("[Conversation Summary]"));
}

// ── 6. (correctif F1c) harder() ne doit jamais remplacer un résumé écrit
//        par le modèle tant qu'un résumé existe ──

#[test]
#[ignore = "rouge aujourd'hui — activer avec le correctif F1c (runner.rs:246)"]
fn fix_harder_never_replaces_a_model_summary_with_deterministic() {
    let history = vanguard_like_history();
    let config = CompactionConfig::default();
    for candidate in harder(&history, &config, 150, Some(&written_summary(&history))) {
        assert_ne!(
            candidate.effective_mode,
            CompactionMode::Deterministic,
            "un résumé écrit par un modèle ne doit pas être remplacé par \
             l'index de 1 200 caractères : réduire head et tail, pas le résumé"
        );
    }
    // Sans résumé, deterministic reste le dernier recours légitime.
    let without = harder(&history, &config, 150, None);
    assert_eq!(
        without.last().unwrap().effective_mode,
        CompactionMode::Deterministic
    );
}

// ── 7. (correctif F1b) la coupe au budget doit être consciente des sections :
//        Pending Tasks / Current Work / Next Step survivent, Errors and
//        Fixes fond en premier ──

#[cfg(feature = "llm-compaction")]
#[test]
#[ignore = "rouge aujourd'hui — activer avec le correctif F1b (coupe par section)"]
fn fix_budget_cut_preserves_resumption_sections() {
    let cut = super::summarize::cut_at_line(&full_notes(), 1_200);
    for section in ["## Pending Tasks", "## Current Work", "## Next Step"] {
        assert!(cut.contains(section), "{section} doit survivre à la coupe");
    }
    assert!(cut.contains(NEXT_ACTION));
    assert!(cut.contains(NUANCE));
    assert!(
        cut.matches("Erreur de build").count() < 8,
        "c'est Errors and Fixes qui doit fondre, pas la fin du template"
    );
}

// ── 8. (correctif F1a) le template doit demander les fils ouverts : idées
//        non tranchées, alternatives rejetées avec leur raison, hypothèses ──

#[cfg(feature = "llm-compaction")]
#[test]
#[ignore = "rouge aujourd'hui — activer avec le correctif F1a (SECTIONS)"]
fn fix_template_asks_for_open_threads() {
    let transcript = "<transcript>\n{\"role\":\"user\",\"text\":\"x\"}\n</transcript>";
    let prompt = super::summarize::prompt(
        transcript,
        None,
        None,
        crate::types::SummaryBudget::default(),
    );
    assert!(
        prompt.contains("## Open Threads"),
        "la section doit exister"
    );
    for concept in ["idea", "ruled out", "hypothes"] {
        assert!(
            prompt.to_ascii_lowercase().contains(concept),
            "Open Threads doit couvrir {concept:?}"
        );
    }
}

// ── 9. (correctif F2) un bloc handoff épinglé survit verbatim à 3 cycles de
//        structured, là où les notes se dégradent ──

#[cfg(feature = "llm-compaction")]
#[tokio::test]
#[ignore = "rouge aujourd'hui — dépend du correctif F2 (handoff épinglé)"]
async fn fix_pinned_handoff_survives_recursive_structured_cycles() {
    // Un modèle de résumé qui dégrade : il ne rend qu'une note vide — le
    // pire cas d'un modèle faible ou d'un échec partiel.
    let provider = super::test_support::StubProvider::new_ok("(notes dégradées)");
    let provider: &dyn antre_agents::model::LlmProvider = &provider;
    let mut history = vanguard_like_history();
    let config = CompactionConfig::default();
    for cycle in 0..3 {
        let outcome = super::run_compaction(&history, &config, Some(provider), 150, 1_000)
            .await
            .unwrap();
        history = outcome.history;
        let text: String = history
            .iter()
            .filter_map(|m| m["content"].as_str())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(
            text.contains("[Handoff]"),
            "cycle {cycle} : le message épinglé doit être réémis à chaque switch"
        );
        for needle in [IDEA, NUANCE, NEXT_ACTION, EXACT_STATE] {
            assert!(
                text.contains(needle),
                "cycle {cycle} : le handoff épinglé doit préserver {needle:?}"
            );
        }
    }
}
