# Liens restants vers `moltis-org/moltis`

État de `main` local au commit `01d9158c7` (rebranding intégré). Recensement
de tous les liens vers un élément précis du dépôt amont (issue, PR,
discussion, commit, tag de release), hors historique (`CHANGELOG.md`,
`docs/src/changelog.md`, `plans/`, `prompts/`, `.beads/`).

## Pourquoi ils sont restés

Le script `scripts/rebrand.py` redirige tous les liens génériques vers
`antre-ai/antre`. Il garde volontairement ceux qui visent un numéro précis :
l'issue 657 ou la PR 567 n'existeront pas dans `antre-ai/antre`, donc un lien
réécrit mènerait vers une page vide ou, plus tard, vers une issue Antre sans
rapport qui porterait le même numéro. Garder ces liens tels quels était donc le
seul choix sûr pour un renommage mécanique. Décider s'il faut les garder relève
d'un choix au cas par cas, d'où ce tableau.

## Recommandation

1. **À corriger en priorité** (ce ne sont pas des liens mais des données en
   service) : la vérification de mises à jour lit
   `https://www.moltis.org/releases.json`. Toute build Antre en `0.1.0`
   annonce donc la dernière release Moltis comme mise à jour, avec un lien
   vers Moltis. Le manifeste d'installation `stable.json` décrit encore
   Moltis 0.9.10. Voir le groupe 1.
2. **Les citations du site sont faussées** : le script a remplacé « Moltis »
   par « Antre » dans trois témoignages d'utilisateurs réels, sur les onze
   pages de langue. Il faut rétablir leurs mots, ou retirer les témoignages.
   Voir le groupe 5.
3. **Commentaires de code** (22 liens) : retirer les liens. Le commentaire
   explique déjà le pourquoi, et un numéro d'issue amont n'aide pas un lecteur
   d'Antre. Là où l'explication est longue, la déplacer dans une section de
   doc Antre et y pointer en une ligne (groupes 2 et 3).
4. **Historique** : garder les 402 liens de PR du changelog du site et la
   source des témoignages, à titre de crédit (groupe 5). Exclure
   `website/changelog/` du script, qui y a réécrit onze mentions historiques.
5. **Rien à recréer comme issue** dans `antre-ai/antre` : aucun lien ne pointe
   vers du travail encore ouvert. Le seul candidat est une limite connue que
   le code documente déjà, sans lien amont (groupe 6).

Ensuite : un commit `docs`/`chore` par groupe, puis une règle dans
`scripts/rebrand.py` pour que `--check` signale tout nouveau lien amont précis
apparu dans du code non historique.

## 1. Données en service : remplacer (urgent)

| Emplacement | URL | Rôle | Toujours exact ? | Proposition |
|---|---|---|---|---|
| `crates/gateway/src/update_check.rs:28` (`DEFAULT_RELEASES_URL`, pas un lien d'issue mais la cause) | `https://www.moltis.org/releases.json` | Source de la bannière « mise à jour disponible » du web UI | Non : c'est le flux de Moltis. Une build `0.1.0` le compare à `20261023.01` et affiche la mise à jour Moltis | Tant qu'Antre ne publie rien : désactiver la vérification par défaut, ou pointer vers l'API releases de `antre-ai/antre` (liste vide = pas de bannière). Ensuite, pointer vers le `releases.json` du domaine Antre (`REBRAND_DOMAIN`) |
| `website/releases.json:4` | `…/moltis/releases/tag/20261023.01` | Fichier que la CI de release met à jour (`release.yml:2036`) | Non : dernière release Moltis | Vider ou réinitialiser à la première release Antre ; la CI le réécrira ensuite |
| `website/.well-known/antre-install/channels/stable.json:7` | `…/moltis/releases/tag/v0.9.10` | Manifeste du canal stable de l'installeur (renommé par le script, contenu inchangé) | Non : décrit Moltis 0.9.10 avec un manifeste de release sur moltis.org | Supprimer avec `releases/0.9.10.json` et les régénérer à la première release Antre |
| `crates/gateway/src/update_check.rs:274, 282, 290, 312, 318` | `…/moltis/releases/tag/20260311.01`, `20260312.01`, `v0.11.0-rc.2` | Données d'exemple dans les tests unitaires de la vérification de mises à jour | Oui pour le test, mais l'exemple cite le mauvais dépôt | Remplacer par `https://github.com/antre-ai/antre/releases/tag/…` : les tests ne dépendent que de la forme de l'URL |

## 2. Commentaires de code : déplacer l'explication dans la doc Antre

| Emplacement | URL | Ce que le lien explique | Toujours exact ? | Proposition |
|---|---|---|---|---|
| `crates/config/src/schema/tools.rs:18` | `moltis-org/moltis#657` | Origine des outils fichiers natifs (Read/Write/Edit/MultiEdit/Glob/Grep) | Oui | Remplacer par « See docs/src/tools-fs.md. » |
| `crates/config/src/schema/tools.rs:104` | `moltis-org/moltis#657` | Section `[tools.fs]`, valeurs par défaut prudentes | Oui | Idem |
| `crates/tools/Cargo.toml:24` | `moltis-org/moltis#657` | Feature `fs-tools` | Oui | Idem |
| `crates/tools/src/fs/mod.rs:7` | `moltis-org/moltis#657` | Contexte du module | **Non** : le paragraphe suivant dit que la phase 1 ne couvre que l'hôte et que le routage sandbox et `[tools.fs]` viendront plus tard ; `sandbox_bridge.rs` et `FsToolsConfig` existent déjà | Pointer vers `docs/src/tools-fs.md` et supprimer le paragraphe des phases, devenu faux |
| `crates/tools/src/fs/shared.rs:108` | `moltis-org/moltis#657` | Erreurs typées (binaire, inexistant, permission refusée) | Oui | Retirer la référence à l'issue, garder la phrase. Ajouter une section « Erreurs structurées » à `docs/src/tools-fs.md` si elle manque |
| `docs/src/tools-fs.md:6` | `…/moltis/issues/657` | « See GitHub #657 for background » | Le fond est exact, mais le lien envoie chez Moltis | Supprimer la phrase : la page est elle-même le contexte |
| `crates/tools/src/approval.rs:151, 224, 419, 476, 659` | `moltis-org/moltis#814` | Défense contre l'injection par variable d'environnement (`LD_PRELOAD=… cat`) aux deux couches, regex et sémantique | Oui : la logique n'a pas bougé cette nuit (le commit `4c34cf491` ajoute « toujours autoriser », sans toucher ces couches) | Nouvelle sous-section de `docs/src/security.md` › « Command Execution Approval » : **« Dangerous environment variables »**. Dans le code, garder une ligne de pourquoi et retirer le numéro |
| `crates/tools/src/approval.rs:636, 698` | `moltis-org/moltis#654` | En mode `Off`, une commande dangereuse ou hors allowlist est refusée plutôt que mise en attente d'un humain qui n'existe pas | Oui. Le nouveau fichier « toujours autoriser » est une seconde liste dont la doc devra préciser le rôle en mode `Off` | Nouvelle sous-section de `docs/src/security.md` : **« Headless deployments (approval off) »**, qui décrit aussi cette liste. Retirer le numéro du code |
| `crates/tools/src/approval.rs:915, 928, 1200` | `moltis-org/moltis#654` | Mêmes règles, dans les commentaires de tests | Oui | Retirer le numéro ; le nom du test et sa phrase suffisent |

## 3. Commentaires de tests de non-régression : retirer le lien

Le commentaire décrit déjà le bug ; le numéro amont n'ajoute rien.

| Emplacement | URL | Ce que le lien explique | Toujours exact ? | Proposition |
|---|---|---|---|---|
| `crates/nostr/src/plugin.rs:426` | `…/moltis/issues/736` | `account_config_json` paniquait avec `blocking_read()` d'un `RwLock` tokio | Oui (le plugin utilise `std::sync::RwLock`) | Retirer le lien |
| `crates/slack/src/webhook.rs:770, 808` | `…/moltis/issues/798` | Slack envoie `/new` avec la barre oblique, ce qui donnait « unknown command: //new » | Oui | Retirer le lien |
| `crates/telegram/src/handlers/tests/voice.rs:324` | `…/moltis/issues/632` | Transcription vide : répondre directement, sans envoyer de texte factice au LLM | Oui | Retirer le lien |
| `crates/telegram/src/outbound/tests.rs:976` | `…/moltis/issues/947` | teloxide-core 0.10.1 paniquait en sérialisant `ThreadId` en multipart | En partie : la dépendance est en 0.13.0, mais le test reste utile comme garde-fou | Retirer le lien et préciser « fixed upstream since; kept as a guard » |
| `crates/providers/src/openai_codex/catalog.rs:15` | `…/moltis/issues/354` | `CODEX_MODELS_CLIENT_VERSION` doit rester ≥ 0.98.0, sinon l'API Codex masque des modèles | Oui | Retirer le lien, l'explication y est déjà |
| `crates/providers/src/openai_codex.rs:1386` (et le message d'assertion juste dessous, « See issue #354 ») | `…/moltis/issues/354` | Même règle, dans le test qui fige la constante | Oui | Retirer le lien et renvoyer au commentaire de `catalog.rs` |

## 4. Documentation : réécrire

| Emplacement | URL | Rôle | Toujours exact ? | Proposition |
|---|---|---|---|---|
| `docs/src/comparison.md:11` | `…/moltis/commit/5d044c6…` | Version de référence de la comparaison avec OpenClaw et Hermes | **Non** : le script a remplacé le nom par « Antre », alors que la comparaison porte sur Moltis au 2026-04-22, avant le fork et sans les fonctions de cette nuit (catalogue, MCP complet, sandbox OS, canvas, mods, apprentissage, livraison fiable) | À court terme : écrire « Moltis `5d044c6` (pre-fork baseline) ». Ensuite, refaire la comparaison à partir de `plans/research/compare-*.md` et citer un commit `antre-ai/antre` |
| `docs/src/webhooks.md:322` | `…/moltis/pull/567` | Exemple de sortie (résumé d'un événement de PR GitHub) | Incohérent : l'exemple affiche « Repository: antre-ai/antre » mais un lien vers une PR Moltis | Mettre une URL fictive cohérente (`https://github.com/antre-ai/antre/pull/567`) ; c'est un exemple, pas une référence |

## 5. Site web : garder comme crédit historique, en corrigeant le texte

| Emplacement | URL | Rôle | Toujours exact ? | Proposition |
|---|---|---|---|---|
| `website/index.{en,fr,de,es,it,ja,ko,pt,ru,zh,zh-TW}.html` (vers la ligne 358 de chaque page) | `…/moltis/discussions/680` | Source du témoignage de Cstewart-HC | Le lien oui, **la citation non** : « I do my Antre contributions in Antre » au lieu de Moltis | Garder le lien, rétablir « Moltis » dans la citation (`<!-- rebrand:keep -->`) et l'introduire comme un avis sur Moltis. Ou retirer le bloc tant qu'Antre n'a pas ses propres retours |
| idem (vers la ligne 1261) | `…/moltis/discussions/929` | Source du témoignage de bashrusakh | Idem : « Antre feels exactly how… » | Idem |
| idem (vers la ligne 340, sans lien amont : liens Discord) | — | Témoignage de Noita (« Antre worked in 1 command… ») | Idem | Idem |
| `website/changelog/index.html` (402 liens) | `…/moltis/pull/N` | Changelog HTML régénéré par la CI de release | Oui, c'est de l'historique | Garder. Exclure `website/changelog/*` du script (il y a remplacé 11 « Moltis » historiques) et restaurer ces mentions |

## 6. À recréer comme issue dans `antre-ai/antre`

Aucun lien ne vise du travail ouvert : chaque issue citée a déjà son correctif
et son test dans le code. Je n'ai pas vérifié l'état des issues sur GitHub.

Seul candidat, sans lien amont : la limite notée à `crates/tools/src/approval.rs`
(vers la ligne 421) : `"LD_PRELOAD=/evil.so" cat /file`, entre guillemets,
n'est attrapé par aucune des deux couches. Le code la juge non exploitable,
mais elle mérite une issue de suivi une fois le dépôt créé.

## Hors périmètre, relevé au passage

- `crates/model-catalog` : l'URL du miroir pointe encore sur
  `clement-songis/antre`, pas sur `antre-ai/antre` (question ouverte de la
  session catalogue).
- 304 liens vers `moltis.org`, `www.moltis.org` et `docs.moltis.org`
  attendent le choix du domaine (`REBRAND_DOMAIN` / `REBRAND_DOCS_HOST`),
  dont le `curl … www.moltis.org/install.sh` du README.
