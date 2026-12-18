// ── Sessions English strings ─────────────────────────────────

export default {
	// Welcome card
	welcome: {
		greeting: "Bonjour !",
		greetingWithName: "Bonjour, {{name}} !",
		noProviders: {
			title: "Aucun fournisseur de LLM configuré",
			description: "Configurez au moins un fournisseur pour commencer à discuter.",
		},
	},

	// Session list tabs
	views: {
		cron: "Exécutions cron",
		cronUnread_one: "Exécutions cron, {{count}} non lue",
		cronUnread_other: "Exécutions cron, {{count}} non lues",
		cronTitle: "Exécutions cron",
		archivedCount_one: "{{count}} session archivée",
		archivedCount_other: "{{count}} sessions archivées",
		archivedTitle: "Archivées",
		back: "Retour aux sessions",
		searchArchived: "Rechercher dans les sessions archivées",
		noCron: "Aucune exécution cron.",
		noArchived: "Aucune session archivée.",
		noArchivedMatch: "Aucune session archivée ne correspond.",
	},

	// Session list
	list: {
		newSession: "Nouvelle session",
		clearAll: "Effacer",
		clearAllConfirm: "Supprimer {{count}} session ? Les sessions principale, Telegram et cron sont conservées.",
		clearAllConfirmPlural: "Supprimer {{count}} sessions ? Les sessions principale, Telegram et cron sont conservées.",
		clearing: "Effacement…",
		waitingApproval: "En attente d’approbation",
		sessionName: "Nom de la session",
		collapse: "Replier les sous-sessions",
		expand: "Déplier les sous-sessions",
		subSessions_one: "{{count}} sous-session",
		subSessions_other: "{{count}} sous-sessions",
		channelActive: "Session {{channel}} active",
		channelInactive: "Session {{channel}} (inactive)",
		bulkDeleteConfirm_one:
			"Supprimer {{count}} session ? Les sessions principales, liées à un canal ou aux crons sont conservées.",
		bulkDeleteConfirm_other:
			"Supprimer {{count}} sessions ? Les sessions principales, liées à un canal ou aux crons sont conservées.",
	},

	// Session list row: state slot and second line
	row: {
		running: "En cours",
		awaitingApproval: "Attend votre accord",
		quotaWait: "Attend la réinitialisation d'un quota",
		failedSlot: "En erreur",
		failed: "Échec : {{reason}}",
		unread: "Non lu",
		unreadReplies_one: "{{count}} réponse non lue",
		unreadReplies_other: "{{count}} réponses non lues",
		tool: "Outil : {{tool}}",
		pr: "PR #{{number}}",
		draft: "Pull request en brouillon",
		merged: "Fusionnée #{{number}}",
		closed: "Fermée #{{number}}",
		ci: "CI",
		ciRunning: "CI en cours",
		ciPassed: "CI réussie",
		ciFailed: "CI en échec",
		approved: "Approuvée",
		changesRequested: "Modifications demandées",
		comments_one: "{{count}} commentaire",
		comments_other: "{{count}} commentaires",
		unpushed_one: "{{count}} commit non poussé",
		unpushed_other: "{{count}} commits non poussés",
		childrenRunning_one: "{{count}} en cours",
		childrenRunning_other: "{{count}} en cours",
		cron: "Tâche planifiée",
		nextRun: "Prochaine : {{when}}",
	},

	// Session header
	header: {
		fork: "Bifurquer",
		forkTooltip: "Bifurquer la session",
		share: "Partager",
		shareTooltip: "Partager un instantané",
		clear: "Effacer",
		clearTooltip: "Effacer la session",
		clearing: "Effacement…",
		delete: "Supprimer",
		deleteTooltip: "Supprimer la session",
		deleteConfirm: "Supprimer cette session ?",
		deleteWorktreeConfirm: "Le worktree contient des modifications non commitées. Forcer la suppression ?",
		renameTooltip: "Cliquez pour renommer",
		renameSessionTooltip: "Renommer la session",
		generateTitleTooltip: "Générer automatiquement un titre à partir de la conversation",
		generateTitleFailed: "Échec de la génération automatique du titre",
		autoTitle: "Titre automatique",
		deleteFailed: "Échec de la suppression de la session",
		stopFailed: "Échec de l'arrêt de la réponse",
		stopTooltip: "Arrêter la génération",
		stopping: "Arrêt en cours\u2026",
		archive: "Archiver",
		archiveTooltip: "Archiver la session",
		unarchive: "Désarchiver",
		unarchiveTooltip: "Désarchiver la session",
		archiveFailed: "Échec de la mise à jour de l'état d'archivage",
		markdownSaved: "Session enregistrée au format Markdown",
		markdownSaveFailed: "Échec de l'enregistrement de la session au format Markdown",
		saveMarkdownTooltip: "Enregistrer au format Markdown",
		saveMarkdownLabel: "Enregistrer en .md",
		releaseChannel: "Détacher du canal",
		releasing: "Détachement en cours\u2026",
		releaseFailed: "Échec du détachement du canal",
		attachedToNamedChannel:
			"Rattachée à {{channel}}. Fonctionne sans outils ni contexte privé tant qu'elle y est rattachée.",
		attachedToChannel: "Rattachée à un canal. Fonctionne sans outils ni contexte privé tant qu'elle y est rattachée.",
		releasedFromNamedChannel:
			"Détachée de {{channel}}. Les outils et le contexte privé sont à nouveau disponibles ici.",
		releasedFromChannel: "Détachée de son canal. Les outils et le contexte privé sont à nouveau disponibles ici.",
		agentSwitchFailed: "Échec du changement d'agent",
		nodeSwitchFailed: "Échec du changement de nœud",
		defaultAgentSuffix: " (par défaut)",
		switching: "Changement en cours\u2026",
		local: "Local",
		sshTarget: "SSH : {{target}}",
		changeAgent: "Agent : {{agent}}. Changer d'agent",
		sessionAgent: "Agent de la session",
		sessionNode: "Nœud de la session",
	},

	// Session item (list)
	item: {
		activeTelegram: "Session Telegram active",
		inactiveTelegram: "Session Telegram (inactive)",
		fork: "fork@{{point}}",
	},

	// Session metadata (footer)
	meta: {
		tokenUsage: "{{inTokens}} en entrée / {{outTokens}} en sortie",
		modelProvider: "{{provider}} / {{model}}",
	},

	// Session actions
	actions: {
		clearFailed: "Échec de l’effacement",
	},

	// Share
	share: {
		linkCopied: "Lien de partage copié",
		privateNotice: "Le lien privé contient une clé : ne le partagez qu’avec des personnes de confiance",
		createFailed: "Impossible de créer le lien de partage",
	},

	// Search
	search: {
		noResults: "Aucun résultat",
		placeholder: "Rechercher une session…",
	},

	// Projects
	projects: {
		allSessions: "Toutes les sessions",
		noMatching: "Aucun projet correspondant",
		filterTooltip: "Filtrer les sessions par projet",
	},
	// ── Context menus ────────────────────────────────────────
	menu: {
		renameFailed: "Échec du renommage",
		moveFailed: "Échec du déplacement",
		movedTo: "Déplacée vers {{project}}",
		removedFromProject: "Retirée de son projet",
		forkFailed: "Échec de la duplication",
		shareFailed: "Impossible de créer le lien de partage",
		shareCopied: "Lien de partage copié",
		archiveFailed: "Échec de l’archivage",
		unarchiveFailed: "Échec du désarchivage",
		mainNotDeletable: "La session principale ne peut pas être supprimée",
		deleted: "« {{name}} » supprimée",
		undo: "Annuler",
		deleteFailed: "Échec de la suppression de la session",
		untitled: "Session",
		rename: "Renommer",
		pin: "Épingler",
		unpin: "Désépingler",
		moveToProject: "Déplacer vers un projet…",
		openInPane: "Ouvrir à côté de cette discussion",
		moveToProjectTitle: "Déplacer vers un projet",
		nestUnder: "Imbriquer sous…",
		nestUnderTitle: "Imbriquer sous",
		moveToTopLevel: "Remonter au premier niveau",
		nestNoCandidates: "Aucune autre session sous laquelle imbriquer",
		nestFailed: "Impossible de changer la session parente",
		noProject: "Aucun projet",
		share: "Partager…",
	},
	groups: {
		pinned: "Épinglées",
		sessions: "Sessions",
		ungrouped: "Aucun groupe",
		new: "Nouveau groupe",
		moveTo: "Déplacer vers un groupe…",
		moveTitle: "Déplacer vers un groupe",
		nameLabel: "Nom du groupe",
		namePlaceholder: "Nom du groupe",
		rename: "Renommer le groupe",
		moveUp: "Monter",
		moveDown: "Descendre",
		delete: "Supprimer le groupe",
		actionsFor: "Actions pour {{name}}",
		failed: "Impossible de mettre à jour la liste des sessions",
		apiKey: "Clé d’API : {{name}}",
		apiKeyFallback: "Clé d’API n° {{id}}",
	},
	filters: {
		status: "Filtrer par état",
		all: "Toutes",
		running: "En cours",
		unread: "Non lues",
		branch: "Filtrer par branche",
		allBranches: "Toutes les branches",
	},
	dates: {
		today: "Aujourd’hui",
		yesterday: "Hier",
		week: "Cette semaine",
		older: "Plus ancien",
	},
	tree: {
		noProject: "Aucun projet",
		newChatHere: "Nouvelle discussion dans ce projet",
	},
};
