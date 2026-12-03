# Écarts entre la maquette Antre et l'app

Maquettes : canvas « Antre screens » et design system « Antre » (artifacts claude.ai).
Référence de l'app : audit sur `main` local `dea443287` ; corrections intégrées à `main`
(`cff1673e7`). Web UI servie par le gateway en debug (captures en 1440×900 et 375×812,
thèmes sombre et clair).

Classement : du plus visible au moins visible. Chaque écart dit ce que montre
la maquette, ce que montre l'app, et qui a raison. **État** : corrigé (avec le
commit sur `claude/design-gaps`), confié à une autre session, ou reste à faire.

## Bilan

**Fait** (intégré à `main`) : raisonnement avant la réponse et pied de message
unique ; sessions imbriquées dès le chargement ; mode de permission dans
l'en-tête ; menu unique du compte (Paramètres, Apparence, liens, Se
déconnecter), sans roue, bascule de thème ni icône de déconnexion à côté ;
thème seulement dans Paramètres › Apparence ; sidebar redimensionnable ;
session et `/btw` à côté de la discussion ; liens moltis.org remplacés ;
réponse de l'agent sans carte, colonne de 760 px ; titre de session en bouton
et « Nouvelle session » ; une seule barre sur téléphone ; recherche dans
Paramètres ; puces sandbox dans l'en-tête (décision utilisateur) ; doublons retirés (voir le
tableau).

**Fait sur `claude/design-gaps-2`** (un commit par point, specs Playwright) :
- composer : jauge de contexte en anneau `an-meter` avec le nombre de jetons,
  pièce jointe et dictée en tête de barre ; le sélecteur de modèle affiche
  « Chargement des modèles… » puis « Aucun modèle » au lieu de « loading… »
  sans fin (la liste venue de `/api/bootstrap` ne rafraîchissait pas le
  libellé) ; sans fournisseur de voix, la dictée ouvre Paramètres › Voix ;
- chronomètre « En cours · 1m 12s » : dans la barre du composer sur bureau,
  sous le titre sur téléphone. Il part quand le client voit la réponse
  commencer (le serveur n'envoie pas l'heure de début) ;
- Paramètres : casse de phrase, icônes `an-i`, ordre des groupes de la
  maquette (Intégrations commence par LLMs, groupe Système), libellés de
  navigation traduits ;
- cartes d'outils : un libellé d'action stable (Exécuter, Lire, Modifier…)
  au lieu d'un participe passé qui changeait avec l'état ;
- file d'attente `an-queue` au-dessus du composer ;
- recherche de sessions : seulement dans la palette (bouton Rechercher de la
  sidebar ou ⌘K) ; un résultat ouvre la session sur le message trouvé ;
- carte d'accueil, titres des fenêtres de contexte, recherche de modèle et
  nœud « Local » traduits ;
- bouton flottant `#sessionsToggle` supprimé.

**Reste à faire** : anneau de contexte dans la barre du téléphone (la
maquette le met dans l'en-tête, l'app le garde dans le composer) ; libellés
anglais hors de l'écran de discussion (pages de Paramètres, onboarding) ;
casse de phrase des étapes de l'onboarding.

**Confié ailleurs** : réorganisation de la sidebar (groupes, onglet Cron,
lignes de session), onglet des changements non commités, page LLMs.

## Priorité haute

1. **Le raisonnement s'affiche après la réponse, dans la même carte.** Il doit
   venir avant la réponse, dans son propre bloc repliable : ouvert et vivant
   pendant la réflexion, replié dès que la réponse commence (maquette : ligne
   « Thought for 6s » au-dessus du message). À vérifier en streaming, après
   rechargement de l'historique, et quand le raisonnement alterne avec des
   appels d'outils. **Corrigé** (« show reasoning before its step and give
   replies one footer », spec `chat-reasoning-block.spec.js`).
2. **Deux pieds de message sous une réponse de l'assistant.** Il n'en faut
   qu'un : les actions du message (copier, réessayer, bifurquer, plus) suivies
   du modèle et des jetons, comme dans la maquette. **Corrigé** (même commit).

3. **Sessions enfants non imbriquées au chargement de la page** : elles ne
   s'affichent sous leur parent qu'après un changement d'onglet. Cause : la
   pagination de `/api/sessions` et l'instantané `sessions_recent` du gon
   coupent la liste à plat, si bien qu'une page peut contenir un enfant sans
   son parent. Correction : les pages et l'instantané contiennent des arbres
   entiers (une racine et tous ses descendants), placés au rang de leur
   membre le plus récent. **Corrigé** (« page the session list by whole trees… »).

## Décisions de l'utilisateur (priment sur la maquette)

Ces points corrigent la maquette elle-même ; l'app et le canvas doivent les suivre.

1. **Choix du modèle dans le composer**, pas dans l'en-tête. La maquette met une
   puce modèle à côté du titre de session ; elle va dans la barre du composer, à
   côté du mode et de l'effort.
   Déjà le cas dans l'app ; seule la maquette est à corriger.
2. **Sessions groupées par agent, puis par projet, puis par date** dans la
   sidebar. Pas d'entrée « Projets » dans la navigation. _Confié à une autre
   session (organisation des sessions)._
3. **Panneau Changements avec trois onglets** : dernier tour (modifications de
   l'agent), non commités (index et copie de travail), branche vs base.
   _Confié à une autre session (chat/git)._
4. **Sidebars redimensionnables** : la sidebar de gauche comme le panneau de
   droite, largeur mémorisée.
   **Corrigé** pour la sidebar de gauche (poignée, flèches, double-clic, largeur mémorisée ; spec `sidebar-resize.spec.js`) ; celle de droite l'était déjà.
5. **Vue scindée** : plusieurs sessions côte à côte.
   **Corrigé** sous cette forme : une session ouverte à côté prend la moitié de la largeur ; plusieurs sessions s'empilent en onglets dans ce panneau.
6. **Une session dans le panneau de droite**, notamment pour `/btw` (question
   annexe sans quitter la conversation).
   **Corrigé** : « Ouvrir à côté de cette discussion » dans le menu d'une session, et `/btw` ouvre un volet « Questions annexes ».
7. **Mode de permission dans l'en-tête de session** (demander / accepter les
   modifications / plan / auto / tout autoriser), plus dans le composer. La
   maquette le met dans le composer : c'est elle qui change.
   **Corrigé** (« move the permission mode picker to the session header »).
8. **Thème clair/sombre uniquement dans Paramètres › Apparence**, plus de
   bascule visible sur chaque page.
   **Corrigé** : nouvelle section Apparence, plus de bascule ailleurs (spec `theme.spec.js`).
9. **Déconnexion dans le menu de l'utilisateur** (bas de la sidebar), avec
   Paramètres ; plus d'icônes séparées à côté.
   **Corrigé** : la ligne du compte ouvre un menu unique (Paramètres, Apparence, liens, Se déconnecter).
10. **Plus de liens vers moltis.org** : documentation vers
    `antre-ai.github.io/docs/…`, journal des modifications vers les releases
    GitHub d'`antre-ai/antre` (leurs notes viennent du changelog git-cliff).
   **Corrigé** (« point docs and changelog links to antre-ai.github.io »).
11. **Pas d'action en double** dans l'interface : voir la section Doublons.
12. **Puces sandbox et image dans l'en-tête de session**, à côté de la puce de
    branche, même style. La maquette les met dans le composer : c'est elle qui
    change.
    **Corrigé** sur `claude/design-feedback` (« move the sandbox chips back to the session header »).
13. **Plan dans la colonne du chat** : la carte du plan prend la largeur de la
    colonne (760 px) comme les messages et le composer ; elle ne s'élargit,
    avec une petite marge, que quand on la met au premier plan.
    **Corrigé** sur `claude/design-feedback`. **Remplacé** ensuite : l'utilisateur ne veut
    pas de bouton d'élargissement ; la carte reste dans la colonne et gagne un chevron qui la
    replie et la déplie, en plus du clic sur le titre (`claude/chat-ui-feedback`, spec `plan.spec.js`).
14. **Minuteur de session sous le dernier message**, à gauche, et plus dans le
    composer.
    **Corrigé** sur `claude/design-feedback` : un seul emplacement, sur bureau comme sur téléphone (plus dans le composer ni sous le titre ; spec `working-status.spec.js`).
15. **Boutons-icônes dans le bandeau d'objectif** : Pause, Reprendre, Arrêter et Masquer
    sont des `an-btn--icon` avec libellé traduit en `aria-label` et en infobulle. Ajout de
    l'icône `an-i-pause` au jeu d'icônes (`theme/icons.css`), absente de la maquette.
    **Corrigé** sur `claude/chat-ui-feedback` (spec `goal.spec.js`).
16. **Largeur du chat au choix** : un bouton-icône de l'en-tête (bureau seulement) passe la
    colonne de la largeur de lecture centrée (760 px) à toute la largeur de la zone de chat,
    pour le fil, le travail de session et le composer ensemble. Le choix est gardé par
    navigateur, comme le thème. Icônes `an-i-width-full` et `an-i-width-reading` ajoutées.
    **Corrigé** sur `claude/chat-ui-feedback` (spec `chat-thread-width.spec.js`).
17. **Liste d'actions de l'agent allégée**, façon Claude desktop : une ligne de résumé au
    passé (« Exécuté 4 commandes, Message envoyé à l'agent ⌄ ») qui replie le groupe, puis
    un seul conteneur arrondi avec des lignes simples séparées par un filet : description
    courte et petit chevron, sans bordure par ligne, sans icône d'outil ni coche de
    succès, sans compteur dans la ligne (il passe dans le détail). Un échec reste visible
    en texte rouge dans la ligne, avec le détail au dépli ; il ne s'ouvre plus tout seul.
    Un appel isolé est un conteneur d'une seule ligne.
    **Corrigé** sur `claude/chat-ui-feedback` (spec `chat-tool-cards.spec.js`).

## Hors de cette branche

- **Page Paramètres › LLMs (ProvidersPage)** : refonte complète confiée à une
  autre session (boutons icônes, rafraîchissement par fournisseur, étoile au
  lieu du sélecteur de modèle préféré). Ses écarts sont listés plus bas pour
  référence seulement.

## Doublons

Inventaire des actions visibles à plusieurs endroits. Les raccourcis clavier et
les commandes de la palette restent comme alternatives.

| Action | Où elle apparaît | Place retenue | Retiré |
|---|---|---|---|
| Paramètres | ligne du compte (clic direct), menu « ⋮ » du compte, roue dentée `#settingsBtn` | menu du compte, ouvert par un clic sur la ligne ; ⌘, | la roue, le bouton « ⋮ » séparé |
| Thème clair / sombre / système | trois boutons `#themeToggle` en bas de la sidebar, trois entrées du menu du compte | Paramètres › Apparence | les trois boutons, les trois entrées |
| Déconnexion | icône `#logoutBtn`, menu du compte, palette | menu du compte (palette en alternative) | l'icône |
| Palette de commandes | « Rechercher ⌘K » dans la sidebar, entrée du menu du compte | sidebar | l'entrée du menu |
| Nouvelle session | bouton de la sidebar, « + » de la barre du téléphone, ⌘N | bouton de la sidebar (dans le tiroir sur téléphone) | le « + » de la barre du téléphone |
| Mode de permission | composer | en-tête de session (décision de l'utilisateur) | la puce du composer |
| Sandbox et image | deux puces dans l'en-tête | barre du composer (maquette) | déplacées |
| Recherche de sessions | « Rechercher ⌘K » (palette) et champ « Filter sessions… » | à trancher : la palette ne filtre pas la liste en place | gardé tant que la palette ne couvre pas ce cas |
| Renommer la session | clic sur le titre (édition en place), entrée « Renommer » du menu du titre | menu du titre | le clic direct sur le titre |
| Actions de session | menu du titre dans l'en-tête, « ⋮ » de chaque ligne de la sidebar, clic droit | les deux, comme la maquette : le titre agit sur la session ouverte, la ligne sur n'importe laquelle | rien |
| Actions d'un message | barre d'actions, menu « Plus d'actions », clic droit | comme la maquette : la barre montre copier, réessayer, bifurquer, le menu les reprend avec le reste | rien |
| Crons | onglet « Cron » de la sidebar, Paramètres › Crons | Paramètres › Automatisation (maquette) | l'onglet, avec la réorganisation de la sidebar (autre session) |

## Écarts par écran

### Conversation (bureau)

1. **Le message de l'agent est une carte bordée.** Maquette : texte posé sur le
   fond, sans bordure ni fond ; seule la bulle de l'utilisateur est encadrée.
   **Corrigé** (« drop the card around agent replies »). Le fil et le composer partagent aussi la colonne centrée de 760 px de la maquette (« centre the thread and composer »).
2. **Composer** : la puce du mode de permission est tronquée (« s m ») ; le
   sélecteur de modèle affiche « loading… » ; le compteur de contexte est un
   nombre nu (« 0 ») au lieu de l'anneau `an-meter` ; pas de bouton de dictée ;
   le texte d'aide (« Type a message… ») n'est ni celui de la maquette
   (« Reply, or type / for commands and @ for files ») ni traduit.
   **En partie** : la puce de mode est partie dans l'en-tête et le texte d'aide est traduit et repris de la maquette. Restent l'anneau de contexte, le libellé « loading… » et la dictée.
3. **Puces sandbox et image dans l'en-tête** : la maquette les met dans la
   barre du composer, à côté du mode et de l'effort.
   **Corrigé** (« move the sandbox chips from the session header to the composer »).
   **Décision utilisateur, contre la maquette** : les puces « sandboxed » et image reviennent dans l'en-tête de session, à côté de la puce de branche, avec le même style (`header-chip`, état actif en `--lake`). Fait sur `claude/design-feedback` (« move the sandbox chips back to the session header »).
4. **Titre de session** : texte simple suivi de « ⋮ » ; maquette : bouton titre
   avec chevron qui ouvre le menu. Les sessions sans titre affichent leur clé
   brute (`session:a0ff615d-…`) au lieu d'un libellé lisible.
   **Corrigé** : les sessions sans titre affichent « Nouvelle session » et le titre est le bouton qui ouvre le menu (« make the session title the button… »).
5. **Cartes d'outils** : proches de la maquette, mais le verbe est traduit
   (« Exécuté ») alors que l'argument ne l'est pas, et l'en-tête de groupe ne
   montre pas la durée totale (« 4 tool calls · 14.2s »).
   **En partie** : la durée du groupe s'affiche en direct ; après rechargement
   l'historique ne garde pas les heures de début et de fin des appels, donc
   elle manque. Le verbe traduit reste à revoir.
6. **Langues mélangées** : en français, une partie de l'interface reste en
   anglais (« Hello! », « Hatch a new agent », « Show archived sessions »,
   « Filter sessions… », « Sessions », « Cron », libellés des boutons
   d'action des messages).
   **En partie** (texte d'aide du composer). Le reste demande de passer les libellés codés en dur par l'i18n, écran par écran.
7. **Pas de file d'attente visible ni de puce de fichier mentionné** au-dessus
   du composer comme dans la maquette ; la file existe déjà côté app sous une
   autre forme, à aligner sur `an-queue`.
   **Reste à faire.**

### Sidebar

1. **Pied de sidebar surchargé** : ligne du compte, bouton « ⋮ », roue,
   trois boutons de thème, mémoire, déconnexion. Maquette : une seule ligne
   (avatar, nom, machine) qui ouvre le menu du compte.
   **Corrigé** : une seule ligne de compte qui ouvre le menu ; la mémoire reste en petit dessous.
2. **Contrôles absents de la maquette** : champ « Filter sessions… »,
   onglets Sessions / Cron, case « Show archived sessions ».
   **Reste à faire**, avec la réorganisation de la sidebar confiée à une autre session.
3. **Bouton « Nouvelle discussion »** : icône « + » à gauche et pas de
   raccourci ; maquette : « New chat » aligné à gauche avec `⌘N` à droite.
   **Corrigé** : le raccourci réel (⌘⇧O) est affiché à droite ; voir « Maquette à corriger » pour ⌘N.
4. **Lignes de session** : l'heure est toujours affichée et le bouton « ⋮ »
   aussi ; maquette : titre seul, « … » au survol, méta en seconde ligne pour
   les sous-sessions et les canaux.
   **Reste à faire**, avec la réorganisation de la sidebar.
5. **Groupes par date absents** (« Épinglées », « Aujourd'hui », « 7 derniers
   jours ») : confié à la session qui réorganise la sidebar (agent → projet →
   date).
6. **Largeur fixe** : la sidebar ne se redimensionne pas (décision 4).
   **Corrigé** (« sidebar-resize »).

### Paramètres

1. **Pas de section Apparence** : la maquette en a une (badge « new ») ; c'est
   là que va le thème (décision 8).
   **Corrigé.**
2. **Pas de champ « Find a setting »** en tête de la navigation.
   **Corrigé** (« find a setting from the Settings navigation »).
3. « Back to Chats » au lieu de « Back to sessions », titres en Title Case
   (« User Profile ») au lieu de la casse de phrase, icônes de l'ancien jeu au
   lieu des `an-i`.
   **En partie** : « Retour aux sessions », traduit. Restent la casse des titres
   et les icônes.
4. **Ordre des groupes** : la maquette range LLMs dans Intégrations et ajoute
   Système (Terminal, Monitoring, Logs, Instrumentation, GraphQL, Config).
   **Reste à faire** ; à trancher avec la refonte de la page LLMs.

### Téléphone

1. **Deux barres empilées** (barre de l'app avec menu, titre et « + », puis
   en-tête de session). Maquette : une seule barre — menu, titre avec état
   « Working · 1m 12s », anneau de contexte, bouton Changements.
   **Corrigé** (« one bar on the phone chat screen ») ; l'état « Working · … » et l'anneau de contexte restent à ajouter.
2. **Composer** : puces tronquées comme sur bureau ; maquette : pièce jointe,
   dictée, puce modèle, envoi/arrêt en 44 px.
   **En partie** : texte d'aide court de la maquette ; la puce de mode n'est plus dans le composer.
3. Bouton « + » redondant (voir Doublons).
   **Corrigé.**

### Paramètres › LLMs (référence, hors branche)

Maquette : une carte par fournisseur avec boutons icônes, rafraîchissement par
fournisseur et étoile pour le modèle préféré. App : liste de modèles avec
sélecteur du modèle préféré. Confié à la session upstream-picks.

## Deuxième passe de fidélité (conversation, sidebar, composer)

Mesures des styles calculés de l'app (1280×800, thème sombre) comparées aux
valeurs de la maquette (`Main.dc.html`, `Sidebar.dc.html`, bundle du design
system). Le CSS du design system est identique des deux côtés : les écarts
venaient des anciennes classes encore utilisées par l'app. Fait sur
`claude/design-feedback` (« match the chat screen, composer and sidebar to the mockup »).

| Élément | App avant | Maquette | État |
|---|---|---|---|
| En-tête de session | 48 px, fond `raised` | `an-topbar` : 52 px min, fond du sol | **Corrigé** |
| Titre de session | 28 px, graisse 500, marge 6 px | 32 px, display 600, marge 8 px | **Corrigé** |
| Fil | écart 8 px, marge haute 16 px | `an-thread` : écart 20 px, 24 px / 32 px | **Corrigé** |
| Texte des messages | 14,4 px / 23 px | `an-prose` : 15 px / 25 px | **Corrigé** |
| Bulle utilisateur | marge 10 / 14 px, `--user-bg` | 12 / 16 px, `--user-bubble` | **Corrigé** |
| Composer | rayon 18 px, bord `line`, fond `raised-2`, grosse ombre, marge 14 / 16 px | `an-composer` : rayon 12 px, bord `line-strong`, fond `raised`, `elev-1`, marge 12 px | **Corrigé** |
| Bord du composer au focus | `lake` (visible dès l'ouverture, le champ a le focus) | inchangé (`line-strong`) | **Corrigé** : `line-strong` et ombre `elev-2` |
| Champ de saisie | 15,2 px / 24,3 px, 40 px min, texte d'aide estompé | 15 px / 23 px, 44 px min, `ink-faint` | **Corrigé** |
| Barre du composer | écarts 8 et 12 px | `an-composer__bar` : 4 px | **Corrigé** |
| Pièce jointe, dictée | 40 × 40 px, icônes 20 px | `an-btn--ghost --sm --icon` : 34 × 28 px, icônes 16 px | **Corrigé** (40 px gardés sur téléphone) |
| Modèle, effort | pilule 36 px, rayon 14 px, police texte | `an-chip` : 26 px, rayon 5 px, display 12 px, fond `ground-sunken` | **Corrigé** |
| Envoyer | rond 40 px, fond `ink` | `an-send` : 34 px, rayon 8 px, fond `lake` | **Corrigé** |
| Arrêter | rouge `#ef4444` | `an-send--stop` : fond `ink-strong`, icône `ground` | **Corrigé** |
| Raccourcis (`⌘K`, nouvelle discussion) | 10 px, sans relief | `an-kbd` : 11 px, bord bas 2 px, fond `raised` | **Corrigé** |
| Avatar du compte | 28 px, initiales 11 px | `an-avatar` : 32 px, 13 px | **Corrigé** |
| Pied de la sidebar | marge 4 / 8 px | 12 px | **Corrigé** (8 / 12 px) |

Restent, hors de cette passe :
- **Plan** : la maquette (`an-todo`) a une icône « liste » dans l'en-tête et des
  cases à cocher ; l'app garde ses puces ✓ ● ○. À reprendre avec la carte.
- **Logo de la sidebar** : la maquette montre le logo « antre » ; l'app montre
  le nom de l'agent et son état. Choix fonctionnel, à trancher.
- **Ligne du compte** : la maquette ajoute l'hôte (« mac-studio · local ») et
  une roue à droite ; l'app affiche la mémoire sous le nom.
- **Lignes de session** et **onglets du panneau de droite** : confiés à
  d'autres sessions, non touchés ici.

## Maquette à corriger

- Puce modèle dans l'en-tête → composer (décision 1).
- Mode de permission dans le composer → en-tête (décision 7).
- Entrée « Projects » dans la navigation de la sidebar → retirée (décision 2).
- Raccourci « New chat ⌘N » : un navigateur réserve ⌘N à une nouvelle fenêtre ;
  le bouton affiche le raccourci réel de l'app, ⌘⇧O.
- Thème dans le menu du compte (« Appearance » y ouvre une page) : garder
  l'entrée comme raccourci vers Paramètres › Apparence, pas de bascule dans le
  menu.

## Vérifications

- Après rebase sur `main` `7142fc32a` : 245 tests Playwright verts (même
  périmètre, plus les specs touchées par main : composer, `/model`, plugins,
  reconnexion WebSocket).
- Avant rebase : 217 tests verts (`--workers=1`, comme la config du projet) sur
  les specs ajoutées ou modifiées par la branche et leurs voisines (chat,
  sidebar, paramètres, thème, menus, sessions, websocket).
- Non lancés : `auth.spec.js` (projet Playwright à part, avec son propre
  gateway) et les suites complètes, laissés à la CI.
- Rust : tests `session_tree` verts ; binaire de test construit sans les
  fonctions LLM locales (`cmake` absent de la machine), sans effet sur l'UI.
