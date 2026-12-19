// ── Projects page French strings ─────────────────────────────

export default {
	description: "Un projet relie des sessions à un dossier de code.",
	about: "Comment fonctionnent les projets",
	context:
		"Dans les sessions d’un projet, Antre donne à l’agent les fichiers d’instructions du dossier (CLAUDE.md, AGENTS.md, .cursorrules et les dossiers de règles). Il y cherche d’abord des instructions dangereuses. Avec un worktree pour chaque session, chacune travaille sur sa propre branche git.",
	empty: "Aucun projet pour l’instant",
	emptyHint: "Ajoutez un dossier ci-dessus, ou laissez Antre trouver vos dépôts git.",
	alreadyAdded: "Ce dossier est déjà dans la liste.",
	confirmRemove: "Retirer le projet « {{name}} » ?",
	confirmRemoveText:
		"Son prompt système, ses commandes et ses réglages de bac à sable sont perdus, et ses sessions ne lui sont plus liées. Le dossier et ses fichiers ne changent pas.",
	confirmRemoveButton: "Retirer le projet",
	confirmClearAll_one: "Retirer d’Antre le seul projet ?",
	confirmClearAll_other: "Retirer d’Antre les {{count}} projets ?",
	confirmClearAllText:
		"Leurs prompts système, leurs commandes et leurs réglages de bac à sable sont perdus. Leurs dossiers et leurs fichiers ne changent pas.",
	moreActions: "Plus d’actions",
	autoDetect: "Trouver mes projets",
	detecting: "Recherche…",
	detected_one: "{{count}} projet ajouté",
	detected_other: "{{count}} projets ajoutés",
	detectedNone: "Aucun nouveau projet trouvé",
	clearAll: "Retirer tous les projets",
	autoDetectTooltip: "Cherche des dépôts git dans les dossiers habituels et les ajoute comme projets",
	pathInput: {
		directory: "Dossier",
		placeholder: "/chemin/du/projet",
	},
	badges: {
		auto: "Trouvé par Antre",
		worktree: "Worktree",
		setup: "Préparation",
		teardown: "Nettoyage",
		image: "Image {{image}}",
		indexed: "Indexé",
	},
	card: {
		systemPromptPrefix: "Prompt système : ",
		editProject: "Modifier le projet",
		removeProject: "Retirer le projet",
	},
	editForm: {
		label: "Nom",
		labelPlaceholder: "Nom du projet",
		directory: "Dossier",
		directoryPlaceholder: "/chemin/du/projet",
		systemPrompt: "Prompt système (facultatif)",
		systemPromptPlaceholder: "Instructions en plus pour l’agent dans ce projet…",
		setupCommand: "Commande de préparation",
		setupCommandPlaceholder: "ex. pnpm install",
		teardownCommand: "Commande de nettoyage",
		teardownCommandPlaceholder: "ex. docker compose down",
		branchPrefix: "Préfixe des branches",
		branchPrefixPlaceholder: "Par défaut : antre",
		sandboxImage: "Image du bac à sable",
		sandboxImagePlaceholder: "Par défaut (ubuntu:25.10)",
		autoWorktree: "Créer un worktree git pour chaque session",
		codeIndex: "Indexer le code, pour que l’agent puisse y chercher par le sens",
	},
	autoDetectHint:
		"<strong>Trouver mes projets</strong> cherche des dépôts git dans les dossiers habituels de votre dossier personnel (<code>~/Projects</code>, <code>~/Developer</code>, <code>~/src</code>, <code>~/code</code>, <code>~/repos</code>, <code>~/workspace</code>, <code>~/dev</code>, <code>~/git</code>) et dans les worktrees de Superset (<code>~/.superset/worktrees</code>), et les ajoute comme projets.",
};
