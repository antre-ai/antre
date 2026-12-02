// ── Projects page English strings ────────────────────────────

export default {
	title: "Dépôts",
	description:
		"Les projets lient des sessions à un dossier de code. Quand une session est liée à un projet, ses fichiers de contexte (CLAUDE.md, AGENTS.md, .cursorrules et dossiers de règles) sont chargés automatiquement, analysés pour repérer les injections de prompt risquées, puis ajoutés au prompt système. Activez le worktree automatique pour donner à chaque session sa propre branche git.",
	autoDetectDescription:
		'<strong class="text-[var(--text)]">Auto-detect</strong> scans common directories under your home folder (<code class="font-mono text-xs">~/Projects</code>, <code class="font-mono text-xs">~/Developer</code>, <code class="font-mono text-xs">~/src</code>, <code class="font-mono text-xs">~/code</code>, <code class="font-mono text-xs">~/repos</code>, <code class="font-mono text-xs">~/workspace</code>, <code class="font-mono text-xs">~/dev</code>, <code class="font-mono text-xs">~/git</code>) and Superset worktrees (<code class="font-mono text-xs">~/.superset/worktrees</code>) for git repositories and adds them as projects.',
	clearAllHint: "Tout effacer ne retire que les dépôts de la liste d’Antre ; rien n’est supprimé du disque.",
	noProjectsConfigured: "Aucun projet configuré. Ajoutez un dossier ci-dessus ou utilisez la détection automatique.",
	confirmClearAll:
		"Retirer tous les dépôts d’Antre ? Ils sont seulement retirés de la liste, aucun fichier n’est supprimé du disque.",
	confirmClearAllButton: "Tout effacer",
	autoDetect: "Détection automatique",
	detecting: "Détection…",
	clearAll: "Tout effacer",
	clearing: "Effacement…",
	autoDetectTooltip: "Chercher des dépôts git aux emplacements habituels et les ajouter comme projets",
	clearAllTooltip: "Retirer tous les dépôts d’Antre sans supprimer de fichiers",
	pathInput: {
		directory: "Dossier",
		placeholder: "/chemin/du/projet",
	},
	badges: {
		auto: "auto",
		worktree: "worktree",
		setup: "setup",
		teardown: "teardown",
		image: "image",
		indexed: "indexé",
	},
	card: {
		systemPromptPrefix: "Prompt système : ",
		editProject: "Modifier le projet",
		edit: "modifier",
		removeProject: "Retirer le projet",
	},
	editForm: {
		label: "Libellé",
		labelPlaceholder: "Nom du projet",
		directory: "Dossier",
		directoryPlaceholder: "/chemin/du/projet",
		systemPrompt: "Prompt système (facultatif)",
		systemPromptPlaceholder: "Consignes supplémentaires pour le LLM sur ce projet…",
		setupCommand: "Commande de préparation",
		setupCommandPlaceholder: "ex. pnpm install",
		teardownCommand: "Commande de nettoyage",
		teardownCommandPlaceholder: "ex. docker compose down",
		branchPrefix: "Préfixe des branches",
		branchPrefixPlaceholder: "par défaut : antre",
		sandboxImage: "Image de la sandbox",
		sandboxImagePlaceholder: "Par défaut (ubuntu:25.10)",
		autoWorktree: "Créer un worktree git par session",
		codeIndex: "Activer l’indexation du code (recherche sémantique)",
	},
	autoDetectHint:
		"<strong>La détection automatique</strong> parcourt les dossiers habituels de votre dossier personnel (<code>~/Projects</code>, <code>~/Developer</code>, <code>~/src</code>, <code>~/code</code>, <code>~/repos</code>, <code>~/workspace</code>, <code>~/dev</code>, <code>~/git</code>) et les worktrees Superset (<code>~/.superset/worktrees</code>) à la recherche de dépôts git, et les ajoute comme projets.",
};
