// ── Crons page English strings ───────────────────────────────

export default {
	// ── Sidebar ─────────────────────────────────────────────
	sidebar: {
		cronJobs: "Tâches cron",
		heartbeat: "Heartbeat",
	},

	// ── Heartbeat section ───────────────────────────────────
	heartbeat: {
		title: "Heartbeat",
		enable: "Activer",
		runNow: "Lancer maintenant",
		running: "En cours…",
		description: "Point régulier de l’IA qui surveille votre environnement et rend compte de son état.",
		inactiveLabel: "Heartbeat inactif :",
		blockedDisabled: "Le heartbeat est désactivé. Activez-le pour pouvoir le lancer à la main.",
		blockedNoPrompt:
			"Le heartbeat est inactif faute de prompt. Ajoutez un prompt personnalisé ou écrivez des consignes concrètes dans HEARTBEAT.md.",
		blockedNoJob: "Le heartbeat n’a pas encore de tâche cron active. Enregistrez ses réglages pour la recréer.",
		lastLabel: "Dernier :",
		nextLabel: "Prochain :",
		// Schedule
		scheduleTitle: "Planification",
		intervalLabel: "Intervalle",
		modelLabel: "Modèle",
		modelDefaultPlaceholder: "(par défaut : {{model}})",
		modelServerDefault: "(défaut du serveur)",
		// Prompt
		promptTitle: "Prompt",
		customPromptLabel: "Prompt personnalisé (facultatif)",
		customPromptPlaceholder: "Laissez vide pour utiliser le prompt de heartbeat par défaut",
		customPromptHint:
			"Laissez vide pour utiliser HEARTBEAT.md à la racine de votre espace de travail. Si ce fichier existe mais ne contient rien ou que des commentaires, les exécutions du LLM sont sautées pour économiser des jetons.",
		promptSourceLabel: "Source du prompt utilisée :",
		promptSourceConfig: "prompt personnalisé de la configuration",
		promptSourceMd: "HEARTBEAT.md",
		promptSourceDefault: "aucune (heartbeat inactif)",
		maxResponseCharsLabel: "Nombre maximal de caractères de réponse",
		// Active Hours
		activeHoursTitle: "Heures d’activité",
		activeHoursDescription: "Ne lancer le heartbeat que pendant ces heures.",
		startLabel: "Début",
		endLabel: "Fin",
		timezoneLabel: "Fuseau horaire",
		timezoneLocal: "Heure locale ({{tz}})",
		// Sandbox
		sandboxTitle: "Sandbox",
		sandboxDescription: "Exécuter les commandes du heartbeat dans un conteneur isolé.",
		enableSandbox: "Activer la sandbox",
		sandboxImageLabel: "Image de la sandbox",
		sandboxImagePlaceholder: "Image par défaut",
		sandboxSearchPlaceholder: "Rechercher une image…",
		// Recent Runs
		recentRunsTitle: "Exécutions récentes",
		noRunsYet: "Aucune exécution pour l’instant.",
		// Token display
		tokenIn: "{{count}} en entrée",
		tokenOut: "{{count}} en sortie",
		deliveryHint: "Envoyer les réponses du heartbeat vers un canal ou une discussion.",
		deliverToChannel: "Envoyer vers un canal",
		deliveryRequired:
			"Obligatoire quand l’envoi est activé. Le compte est l’identifiant du compte de canal configuré, l’ID de discussion celui du destinataire ou du groupe.",
		customPromptHintRich:
			"Laissez vide pour utiliser <code>HEARTBEAT.md</code> à la racine de votre espace de travail. Si ce fichier existe mais ne contient rien ou que des commentaires, les exécutions du LLM sont sautées pour économiser des jetons.",
	},

	// ── Cron Jobs section ───────────────────────────────────
	jobs: {
		title: "Tâches cron",
		addJob: "+ Ajouter une tâche",
		noCronJobs: "Aucune tâche cron configurée.",
		// Status bar
		statusRunning: "En cours",
		statusStopped: "Arrêté",
		jobCount: "{{count}} tâche",
		jobCountPlural: "{{count}} tâches",
		enabledCount: "{{count}} activées",
		nextRun: "prochaine : {{time}}",
		// Table headers
		headerName: "Nom",
		headerSchedule: "Planification",
		headerNextRun: "Prochaine exécution",
		headerLastStatus: "Dernier état",
		headerActions: "Actions",
		headerEnabled: "Activée",
		// Actions
		edit: "Modifier",
		run: "Lancer",
		history: "Historique",
		// Schedule formatting
		scheduleAt: "À {{time}}",
		scheduleEveryHours: "Toutes les {{count}} h",
		scheduleEveryMinutes: "Toutes les {{count}} min",
		scheduleEverySeconds: "Toutes les {{count}} s",
		// Run history panel
		runHistoryTitle: "Historique des exécutions : {{name}}",
		noRunsYet: "Aucune exécution pour l’instant.",
		// Delete confirmation
		deleteConfirm: "Supprimer la tâche « {{name}} » ?",
		delivery: "Envoi",
		channelAccount: "Compte du canal",
		chatId: "ID de la discussion",
		execution: "Exécution",
		close: "× Fermer",
		durationMs: "{{ms}} ms",
		runOnce: "Exécuter une fois",
		agentTurnHint:
			"Lance un tour d’agent isolé avec ce prompt. Activez l’envoi vers un canal ci-dessous pour recevoir le résultat dans une discussion.",
		systemEventHint: "Ajoute ce texte à la session principale comme événement système à chaque exécution.",
		promptPlaceholder: "Prompt envoyé à l’agent",
		messagePlaceholder: "Message envoyé à la session principale",
		modelAgentTurn: "Modèle (tour d’agent)",
		modelAgentTurnHint: "Utilisé seulement pour les tâches de type tour d’agent.",
		deliverOutput: "Envoyer le résultat vers un canal",
		selectAccount: "Choisissez le compte du canal",
		chatIdRecipient: "ID de la discussion (destinataire)",
		executionTarget: "Cible d’exécution",
		host: "Hôte",
		sandboxOnly: "Utilisé seulement quand la cible d’exécution est la sandbox.",
	},

	// ── Modal (Add / Edit) ──────────────────────────────────
	modal: {
		addJobTitle: "Ajouter une tâche",
		editJobTitle: "Modifier la tâche",
		nameLabel: "Nom",
		namePlaceholder: "Nom de la tâche",
		scheduleTypeLabel: "Type de planification",
		scheduleAtOption: "À une date (une fois)",
		scheduleEveryOption: "Intervalle régulier",
		scheduleCronOption: "Expression cron",
		everyPlaceholder: "Intervalle en secondes",
		cronPlaceholder: "*/5 * * * *",
		timezonePlaceholder: "Fuseau horaire (facultatif, ex. Europe/Paris)",
		payloadTypeLabel: "Type de contenu",
		systemEventOption: "Événement système",
		agentTurnOption: "Tour de l’agent",
		messageLabel: "Message",
		messagePlaceholder: "Texte du message",
		sessionTargetLabel: "Session cible",
		targetIsolated: "Isolée",
		targetMain: "Principale",
		deleteAfterRun: "Supprimer après exécution",
		create: "Créer",
	},
	search: {
		channels: "Rechercher un canal…",
	},
	status: {
		hbDisabled: "Le heartbeat est désactivé. Activez-le pour permettre les exécutions manuelles.",
		hbNoPrompt:
			"Le heartbeat est inactif car aucun prompt n’est configuré. Ajoutez un prompt personnalisé ou écrivez des consignes dans HEARTBEAT.md.",
		hbNoJob: "Le heartbeat n’a pas encore de tâche cron active. Enregistrez ses réglages pour la recréer.",
		at: "Le {{date}}",
		everyH: "Toutes les {{value}} h",
		everyM: "Toutes les {{value}} min",
		everyS: "Toutes les {{value}} s",
		tzHelp: "Laissez vide pour UTC. Saisissez {{tz}} pour utiliser votre fuseau horaire local.",
		tzHelpGeneric: "Laissez vide pour UTC. Saisissez un fuseau comme Europe/Paris pour utiliser votre heure locale.",
		running: "En marche",
		stopped: "Arrêté",
		jobs_one: "{{count}} tâche",
		jobs_other: "{{count}} tâches",
		enabled_one: "{{count}} activée",
		enabled_other: "{{count}} activées",
		next: "prochaine : {{date}}",
		deleteConfirm: "Supprimer la tâche « {{name}} » ?",
	},
};
