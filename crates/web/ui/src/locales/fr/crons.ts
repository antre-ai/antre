// ── Crons page English strings ───────────────────────────────

export default {
	// ── Sidebar ─────────────────────────────────────────────
	sidebar: {
		heartbeat: "Heartbeat",
	},

	// ── Heartbeat section ───────────────────────────────────
	heartbeat: {
		runNow: "Lancer maintenant",
		active: "Activé",
		running: "En cours…",
		runFailed: "Impossible de lancer le heartbeat : {{error}}",
		save: "Enregistrer les réglages",
		saveFailed: "Impossible d’enregistrer le heartbeat : {{error}}",
		description:
			"À intervalles réguliers, l’agent vérifie ce que vous lui avez demandé de surveiller, et ne vous écrit que si quelque chose demande votre attention.",
		inactiveLabel: "Le heartbeat ne fonctionne pas",
		lastLabel: "Dernière exécution :",
		nextLabel: "Prochaine exécution :",
		// Schedule
		scheduleTitle: "Planification",
		intervalLabel: "Intervalle",
		intervalHint: "Un nombre et une unité, ex. 90s, 30m ou 2h.",
		intervalWrong: "Saisissez un nombre et une unité, ex. 90s, 30m ou 2h.",
		modelLabel: "Modèle",
		// Prompt
		promptTitle: "Prompt",
		customPromptLabel: "Prompt personnalisé (facultatif)",
		customPromptPlaceholder: "ex. Regarde mes messages et dis-moi ce qui ne peut pas attendre.",
		promptSourceLabel: "Prompt utilisé : <source>{{source}}</source>",
		promptSourceConfig: "le prompt personnalisé",
		promptSourceMd: "HEARTBEAT.md",
		maxResponseCharsLabel: "Nombre maximal de caractères par réponse",
		// Active Hours
		activeHoursTitle: "Heures d’activité",
		activeHoursDescription: "Le heartbeat ne se lance que pendant ces heures.",
		startLabel: "Début",
		endLabel: "Fin",
		timezoneLabel: "Fuseau horaire",
		timezoneLocal: "Heure locale ({{tz}})",
		// Sandbox
		sandboxTitle: "Bac à sable",
		sandboxDescription: "Exécuter les commandes du heartbeat dans un conteneur isolé.",
		enableSandbox: "Utiliser le bac à sable",
		sandboxImageLabel: "Image du bac à sable",
		sandboxImagePlaceholder: "Image par défaut",
		sandboxSearchPlaceholder: "Rechercher une image…",
		// Recent Runs
		recentRunsTitle: "Exécutions récentes",
		noRunsYet: "Aucune exécution pour l’instant",
		// Token display
		deliveryHint: "Envoie les réponses du heartbeat dans une discussion.",
		channelHint: "L’ID d’un compte de canal, ou l’un de la liste.",
		customPromptHintRich:
			"Laissez vide pour utiliser <code>HEARTBEAT.md</code> à la racine de votre espace de travail. Sans l’un ni l’autre, le heartbeat ne se lance pas, pour économiser des tokens.",
	},

	// ── Cron Jobs section ───────────────────────────────────
	jobs: {
		title: "Tâches planifiées",
		addJob: "Ajouter une tâche",
		noCronJobs: "Aucune tâche planifiée pour l’instant",
		noCronJobsHint: "Une tâche envoie un prompt à l’agent aux heures que vous choisissez.",
		loadFailed: "Impossible de charger les tâches : {{error}}",
		// Status bar
		statusRunning: "En cours",
		// Table headers
		headerName: "Nom",
		headerEnabled: "Activée",
		enabledNamed: "{{name}} activée",
		// Actions
		edit: "Modifier",
		runFailed: "Impossible de lancer « {{name}} » : {{error}}",
		updateFailed: "Impossible de modifier « {{name}} » : {{error}}",
		deleteFailed: "Impossible de supprimer « {{name}} » : {{error}}",
		history: "Historique",
		// Run history panel
		runHistoryTitle: "Historique des exécutions : {{name}}",
		// Delete confirmation
		delivery: "Envoi",
		sentTo: "Envoyé à {{channel}}",
		defaultModel: "Modèle par défaut",
		channelAccount: "Compte du canal",
		channelRequired: "Choisissez un compte de canal.",
		chatId: "ID de la discussion",
		chatIdHint: "La personne ou le groupe qui reçoit le message.",
		chatIdRequired: "Saisissez l’ID de la discussion.",
		runOnce: "Une seule fois",
		agentTurnHint:
			"L’agent répond au prompt dans une session créée pour la tâche. Activez « Envoyer le résultat vers un canal » ci-dessous pour recevoir la réponse dans une discussion.",
		systemEventHint: "Ajoute ce message à la session principale, comme événement système, à chaque exécution.",
		promptPlaceholder: "Prompt envoyé à l’agent",
		messagePlaceholder: "Message envoyé à la session principale",
		deliverOutput: "Envoyer le résultat vers un canal",
		selectAccount: "Choisissez un compte de canal",
		executionTarget: "Où s’exécutent les commandes",
		host: "Hôte",
		thisMachine: "Cette machine",
	},

	// ── Modal (Add / Edit) ──────────────────────────────────
	modal: {
		editJobTitle: "Modifier la tâche",
		namePlaceholder: "ex. Résumé du matin",
		nameRequired: "Saisissez un nom.",
		scheduleEveryOption: "À intervalle régulier",
		atLabel: "Date et heure",
		atRequired: "Choisissez une date et une heure.",
		atHint: "Dans votre fuseau horaire, {{tz}}.",
		atPast: "Choisissez une date et une heure à venir.",
		everyLabel: "Intervalle en secondes",
		everyRequired: "Saisissez un nombre de secondes, 1 ou plus.",
		cronLabel: "Expression cron",
		cronRequired: "Saisissez une expression cron.",
		cronHint: "Minute, heure, jour, mois, jour de la semaine, ex. <code>0 8 * * MON-FRI</code>",
		cronWrong: "Saisissez cinq champs séparés par des espaces, ou un mot comme @daily.",
		tzWrong: "Ce fuseau horaire n’existe pas.",
		payloadTypeLabel: "Ce que fait la tâche",
		systemEventOption: "Ajoute un message à la session principale",
		agentTurnOption: "Interroge l’agent",
		messageLabel: "Message",
		messageRequired: "Saisissez le message à envoyer.",
		sessionTargetLabel: "Session",
		targetIsolated: "Session créée pour la tâche",
		targetMain: "Session principale",
		targetNamed: "Session « {{name}} »",
		deleteAfterRun: "Supprimer la tâche après son exécution",
		saveFailed: "Impossible d’enregistrer la tâche : {{error}}",
		saveJob: "Enregistrer la tâche",
		addThisJob: "Ajouter la tâche",
	},
	runs: {
		loadFailed: "Impossible de charger les exécutions : {{error}}",
		tokensIn: "{{value}} tokens en entrée",
		tokensOut: "{{value}} tokens en sortie",
		status: {
			ok: "Réussie",
			error: "Échec",
			skipped: "Ignorée",
		},
	},
	search: {
		channels: "Rechercher un canal…",
	},
	status: {
		hbDisabled: "Il est désactivé. Activez-le pour qu’il se lance, à intervalles réguliers ou à la main.",
		hbNoPrompt: "Ajoutez un prompt ci-dessous, ou écrivez des instructions dans HEARTBEAT.md.",
		hbNoJob: "Il n’a pas encore de planification. Enregistrez les réglages pour lui en donner une.",
		at: "Le {{date}}",
		everyH: "Toutes les {{value}} h",
		everyM: "Toutes les {{value}} min",
		everyS: "Toutes les {{value}} s",
		tzHelp: "Laissez vide pour utiliser UTC. Saisissez {{tz}} pour utiliser votre fuseau horaire.",
		tzHelpGeneric:
			"Laissez vide pour utiliser UTC. Saisissez un fuseau horaire comme Europe/Paris pour utiliser le vôtre.",
		running: "En marche",
		stopped: "Arrêté",
		jobs_one: "{{count}} tâche",
		jobs_other: "{{count}} tâches",
		enabled_one: "{{count}} activée",
		enabled_other: "{{count}} activées",
		next: "prochaine : {{date}}",
		deleteConfirm: "Supprimer la tâche « {{name}} » ?",
		deleteConfirmText: "Elle ne tournera plus, et son historique sera perdu.",
		deleteJob: "Supprimer la tâche",
	},
};
