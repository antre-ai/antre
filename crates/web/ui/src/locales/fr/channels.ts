// ── Channels page English strings ────────────────────────────

export default {
	// ── Page & tabs ─────────────────────────────────────────
	title: "Canaux",
	tabs: {
		channels: "Canaux",
		senders: "Expéditeurs",
	},
	addTelegramBot: "+ Ajouter un bot Telegram",

	// ── Channel card ────────────────────────────────────────
	card: {
		defaultName: "Telegram",
		unknownStatus: "inconnu",
		editTitle: "Modifier {{name}}",
		removeTitle: "Retirer {{name}}",
		noActiveSession: "Aucune session active",
		sessionInfo: "{{label}} ({{count}} messages)",
		removeConfirm: "Retirer {{name}} ?",
		fallbackName: "canal",
	},

	// ── Empty states ────────────────────────────────────────
	empty: {
		noBotsConnected: "Aucun bot Telegram connecté.",
		addBotHint:
			"Cliquez sur « + Ajouter un bot Telegram » pour en connecter un avec un jeton obtenu auprès de @BotFather.",
		noChannelsConfigured: "Aucun canal configuré.",
	},

	// ── Senders tab ─────────────────────────────────────────
	senders: {
		accountLabel: "Compte :",
		noMessagesYet: "Aucun message reçu pour ce compte.",
		colSender: "Expéditeur",
		colUsername: "Nom d’utilisateur",
		colMessages: "Messages",
		colLastSeen: "Dernière activité",
		colStatus: "État",
		colAction: "Action",
		otpCopied: "Code OTP copié",
		otpPrefix: "OTP : ",
		allowed: "Autorisé",
		denied: "Refusé",
		approve: "Approuver",
		deny: "Refuser",
	},

	// ── Allowlist input ─────────────────────────────────────
	allowlistPlaceholder: "Saisissez un nom d’utilisateur puis Entrée",

	// ── Add channel modal ───────────────────────────────────
	add: {
		modalTitle: "Ajouter un bot Telegram",
		helpHeading: "Créer un bot Telegram",
		helpStep1: "1. Ouvrez {{link}} dans Telegram",
		helpStep2: "2. Envoyez /newbot et suivez les instructions pour choisir un nom et un nom d’utilisateur",
		helpStep3: "3. Copiez le jeton du bot (du type 123456:ABC-DEF...) et collez-le ci-dessous",
		helpSeeMore: "Voir le {{link}} pour plus de détails.",
		botFather: "@BotFather",
		telegramBotTutorial: "tutoriel des bots Telegram",
		botUsernameLabel: "Nom d’utilisateur du bot",
		botUsernamePlaceholder: "ex. mon_assistant_bot",
		botTokenLabel: "Jeton du bot (fourni par @BotFather)",
		botTokenPlaceholder: "123456:ABC-DEF...",
		connectingBtn: "Connexion…",
		connectBtn: "Connecter le bot",
		failedToConnect: "Impossible de connecter le bot.",
	},

	// ── Edit channel modal ──────────────────────────────────
	edit: {
		modalTitle: "Modifier le bot Telegram",
		saveChangesBtn: "Enregistrer les modifications",
		failedToUpdate: "Impossible de mettre à jour le bot.",
	},

	// ── Shared form labels ──────────────────────────────────
	form: {
		dmPolicyLabel: "Messages privés",
		dmPolicyOpen: "Ouvert (tout le monde)",
		dmPolicyAllowlist: "Liste autorisée uniquement",
		dmPolicyDisabled: "Désactivé",
		mentionModeLabel: "Mentions dans les groupes",
		mentionModeMention: "Le bot doit être @mentionné",
		mentionModeAlways: "Toujours répondre",
		mentionModeNone: "Ne pas répondre dans les groupes",
		defaultModelLabel: "Modèle par défaut",
		modelDefault: "(par défaut : {{model}})",
		modelServerDefault: "(défaut du serveur)",
		dmAllowlistLabel: "Liste autorisée des messages privés",
	},
};
