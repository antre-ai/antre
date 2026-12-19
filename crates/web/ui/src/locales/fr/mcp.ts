// ── MCP page English strings ─────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "MCP",
	refresh: "Actualiser",
	intro:
		"Les serveurs <strong>MCP (Model Context Protocol)</strong> donnent d’autres outils aux agents : vos fichiers, un service en ligne, une base de données.",
	howItWorks: "Comment ça marche",
	flowAgent: "Agent",
	flowAntre: "Antre",
	flowExternalApi: "API externe",

	// ── Featured servers section ─────────────────────────────
	popularTitle: "Serveurs MCP populaires",
	browseAll: "Voir tous les serveurs sur GitHub",
	adding: "Ajout…",
	add: "Ajouter le serveur",

	// ── Featured server descriptions ────────────────────────
	featured: {
		added: "Ajouté",
		filesystemDesc: "Opérations sur les fichiers sécurisées, avec contrôle d’accès configurable",
		filesystemHint:
			"Le dernier argument est le dossier auquel le serveur a accès : mettez le vôtre à la place de /tmp.",
		memoryDesc: "Mémoire persistante fondée sur un graphe de connaissances",
		githubDesc: "Intégration de l’API GitHub — dépôts, tickets, PR, recherche de code",
		githubHint:
			"Collez un jeton d’accès personnel GitHub après le signe =. GitHub les crée dans Settings → Developer settings.",
		linearDesc: "Serveur MCP Linear distant avec OAuth dans le navigateur",
		linearHint: "Linear vous demande de vous connecter : votre navigateur s’ouvre une fois le serveur ajouté.",
	},

	// ── Config form ─────────────────────────────────────────
	argumentsLabel: "Arguments",

	// ── Install box (custom server) ─────────────────────────
	addCustomTitle: "Ajouter un serveur MCP personnalisé",
	nameLabel: "Nom",
	nameOptional: "Nom (facultatif)",
	nameHint: "Nom technique : <code>{{name}}</code>",
	nameFixedHint: "Le nom technique reste <code>{{name}}</code>.",
	stdioLocal: "Stdio (local)",
	sseRemote: "SSE (distant)",
	commandLabel: "Commande",
	serverUrlLabel: "URL du serveur",
	envVars: "Variables d’environnement",

	// ── Server card ─────────────────────────────────────────
	edit: "Modifier",
	restart: "Redémarrer",
	enableFirst: "Activez d’abord le serveur",
	loadingTools: "Chargement des outils…",
	noTools: "Ce serveur n’expose aucun outil.",
	toolsStopped: "Ses outils s’affichent ici quand le serveur est en marche.",
	toolsFailed: "Impossible de lire les outils",
	fromMod: "Vient d’un mod",
	fromModHint: "Ce serveur vient d’un mod : modifiez-le dans Paramètres → Mods.",
	state: {
		running: "En marche",
		connecting: "Connexion en cours",
		authenticating: "En attente de connexion",
		dead: "Ne répond plus",
		stopped: "Arrêté",
	},

	// ── Configured servers section ──────────────────────────
	configuredTitle: "Serveurs MCP configurés",
	loadingServers: "Chargement des serveurs MCP…",
	serversFailed: "Impossible de lire la liste des serveurs",
	timeoutFailed: "Impossible de lire la valeur enregistrée : {{error}}",

	// ── Toast messages ──────────────────────────────────────
	addedServer: "Serveur « {{name}} » ajouté",
	notAdded: "« {{name}} » n’a pas été ajouté",
	addedNotStarted: "« {{name}} » est ajouté mais n’a pas démarré",
	editServer: "Modifier le serveur",
	saveFailed: "L’enregistrement s’est terminé par une erreur",
	savedNotStarted: "« {{name}} » est enregistré mais n’a pas démarré",
	notDisabled: "Le serveur n’a pas été désactivé",
	notRestarted: "Le serveur n’a pas redémarré",
	notRemoved: "Le serveur n’a pas été supprimé",
	restarted: "« {{name}} » redémarré",
	notStarted: "« {{name}} » n’a pas démarré",
	didNotStart: "N’a pas démarré",
	didNotStartTitle: "Le serveur est activé mais n’a pas démarré",
	updated: "« {{name}} » mis à jour",
	removed: "« {{name}} » supprimé",
	removeConfirm: "Supprimer le serveur « {{name}} » ?",
	removeConfirmText:
		"Le serveur s’arrête, les agents perdent ses outils, et ses réglages et secrets sont supprimés. Cette action est irréversible.",
	removeRemoteConfirmText:
		"Le serveur s’arrête, les agents perdent ses outils, et ses réglages et en-têtes sont supprimés. Cette action est irréversible. Si vous vous y êtes connecté, cette connexion reste enregistrée sur la machine d’Antre : pour y mettre fin, retirez l’accès d’Antre auprès de ce service.",
	removeServer: "Supprimer le serveur",
	timeoutPositive: "Saisissez un nombre de secondes, 1 au minimum",
	settingsSaved: "Réglages MCP enregistrés. Redémarrez les serveurs pour les appliquer.",
	urlRequired: "Saisissez l’adresse du serveur",
	envLabel: "Variables d’environnement (une CLE=VALEUR par ligne)",
	streamableHttp: "HTTP en flux",
	sseUrlHint:
		"Si le serveur exige OAuth, votre navigateur s’ouvre pour la connexion une fois le serveur ajouté. Les paramètres de l’URL peuvent utiliser les variables <code>$NAME</code> ou <code>${NAME}</code> de Paramètres → Variables d’environnement.",
	requestHeaders: "En-têtes de requête (facultatif, une CLE=VALEUR par ligne)",
	headersHint:
		"Les en-têtes facultatifs sont envoyés à l’hôte MCP distant. Leurs valeurs restent masquées après l’enregistrement et peuvent utiliser les variables <code>$NAME</code> ou <code>${NAME}</code>.",
	timeoutOverrideOptional: "Délai spécifique (secondes, facultatif)",
	useGlobalDefault: "Utiliser la valeur globale",
	oauthRequiredFor: "« {{name}} » demande une connexion : terminez-la dans votre navigateur",
	serverDisabled: "« {{name}} » désactivé",
	serverEnabled: "« {{name}} » activé",
	oauthStarted: "Terminez la connexion à « {{name}} » dans votre navigateur",
	reauthFailed: "La connexion n’a pas pu commencer",
	commandRequired: "Saisissez la commande qui démarre le serveur",
	toolCountLabel_one: "{{count}} outil",
	toolCountLabel_other: "{{count}} outils",
	authFailed: "Connexion échouée",
	oauthRequired: "Connexion requise",
	signInNeeded: "Connectez-vous à ce serveur pour que les agents puissent utiliser ses outils.",
	signInAgain:
		"La dernière connexion n’a pas abouti. Connectez-vous à nouveau pour que les agents puissent utiliser ses outils.",
	reauth: "Se connecter",
	transport: "Transport",
	currentUrl: "Adresse actuelle",
	urlHidden: "Masquée, car elle peut contenir un secret",
	replaceUrl: "Nouvelle adresse",
	replaceUrlHint:
		"Laissez vide pour garder l’actuelle. Ses valeurs peuvent être <code>$NAME</code> ou <code>${NAME}</code>. Si le serveur demande une connexion, sa ligne affiche ensuite le bouton.",
	firstUrlHint:
		"Ses valeurs peuvent être <code>$NAME</code> ou <code>${NAME}</code>. Si le serveur demande une connexion, sa ligne affiche ensuite le bouton.",
	currentHeaders: "En-têtes actuels",
	keepHeaders: "Garder les en-têtes enregistrés",
	clearHeaders: "Effacer les en-têtes enregistrés",
	replaceHeaders: "Nouveaux en-têtes (une CLE=VALEUR par ligne)",
	clearHeadersWarning: "Enregistrer maintenant supprime tous les en-têtes enregistrés de ce serveur.",
	replaceHeadersHint:
		"Laissez vide pour garder les en-têtes enregistrés : ce que vous écrivez ici les remplace tous. Les valeurs peuvent être <code>$NAME</code> ou <code>${NAME}</code>.",
	currentEnv: "Variables d’environnement actuelles",
	keepEnv: "Garder les variables enregistrées",
	clearEnv: "Effacer les variables enregistrées",
	replaceEnv: "Nouvelles valeurs (une CLE=VALEUR par ligne)",
	clearEnvWarning: "Enregistrer maintenant supprime toutes les variables enregistrées de ce serveur.",
	envHint:
		"Les valeurs enregistrées sont masquées. Laissez vide pour garder les variables existantes ; ne renseignez que les clés à remplacer.",
	hidden: "(masqué)",
	noneConfigured: "Rien de configuré",
	configuredCount_one: "{{count}} configuré",
	configuredCount_other: "{{count}} configurés",
	namesWithTotal: "{{names}} ({{count}} au total)",
	headersShort: "En-têtes",
	readOnly: "Lecture seule",
	noServers: "Aucun serveur MCP pour l’instant",
	noServersHint: "Ajoutez un serveur populaire ci-dessous, ou le vôtre avec sa commande ou son adresse.",
	requestTimeout: "Délai des requêtes",
	requestTimeoutHint: "Durée pendant laquelle Antre attend la réponse d’un serveur MCP.",
	timeoutSeconds: "Délai (secondes)",
	flowLocalRemote: "MCP local / distant",
	supportsBoth:
		"Prend en charge les <strong>processus MCP locaux en stdio</strong> et les <strong>serveurs distants en HTTP en flux ou SSE</strong>.",
	trustTitle: "N’ajoutez que des serveurs de confiance",
	trustLocal: "Un serveur local (stdio) tourne avec <strong>tous vos droits système</strong> sur la machine d’Antre.",
	trustRemote: "Un serveur distant (SSE ou HTTP en flux) reçoit ce que les agents envoient à ses outils.",
	policy: {
		readOnly: "Autoriser les outils en lecture seule",
		readOnlyHint:
			"Les outils marqués en lecture seule s’exécutent ; les autres demandent, et « toujours autoriser » est mémorisé.",
		remember: "Demander, puis mémoriser",
		rememberHint: "Chaque outil demande jusqu’à ce que vous choisissiez « toujours autoriser ».",
		ask: "Demander à chaque fois",
		askHint: "Chaque appel demande. Rien n’est mémorisé.",
		trusted: "Tout autoriser",
		trustedHint: "Les outils s’exécutent sans demander.",
		untrusted: "Non fiable",
		untrustedHint: "Chaque appel demande, les résultats sont signalés, ni échantillonnage ni questions.",
		title: "Approbation des outils",
		saved: "« {{name}} » : {{policy}}",
		alwaysAllowed: "Outils toujours autorisés",
		alwaysAllowedEmpty:
			"Aucun pour l’instant. Choisissez « Toujours autoriser » quand un outil demande une approbation.",
	},
	forgetTool: "Oublier {{tool}}",
	willAskAgain: "« {{tool}} » demandera à nouveau",
};
