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
		filesystemDesc: "Lit et écrit les fichiers du dossier que vous choisissez",
		filesystemHint:
			"Le dernier argument est le dossier auquel le serveur a accès : mettez le vôtre à la place de /tmp.",
		memoryDesc: "Garde des informations d’une session à l’autre, dans un graphe de connaissances",
		githubDesc: "Dépôts, tickets, pull requests et recherche de code sur GitHub",
		githubHint:
			"Collez un jeton d’accès personnel GitHub après le signe =. GitHub les crée dans Settings › Developer settings.",
		linearDesc: "Tickets et projets de Linear",
		linearHint: "Linear vous demande de vous connecter : votre navigateur s’ouvre une fois le serveur ajouté.",
	},

	// ── Config form ─────────────────────────────────────────
	argumentsLabel: "Arguments",

	// ── Install box (custom server) ─────────────────────────
	addServer: "Ajouter un serveur",
	advanced: "Avancé",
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
	noTools: "Ce serveur n’a aucun outil",
	toolsStopped: "Ses outils s’affichent ici quand le serveur est en marche",
	toolsFailed: "Impossible de lire les outils",
	fromMod: "Vient d’un mod",
	fromModHint: "Ce serveur vient d’un mod : modifiez-le dans <link>Paramètres › Mods</link>.",
	fromModOnly: "Ce serveur vient d’un mod : modifiez-le depuis la page Mods",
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
	timeoutNotSaved: "Impossible d’enregistrer le délai : {{error}}",

	// ── Toast messages ──────────────────────────────────────
	addedServer: "Serveur « {{name}} » ajouté",
	notAdded: "Impossible d’ajouter « {{name}} »",
	addedNotStarted: "« {{name}} » a été ajouté, mais n’a pas démarré",
	editServer: "Modifier le serveur",
	saveFailed: "Impossible d’enregistrer le serveur",
	savedNotStarted: "« {{name}} » a été enregistré, mais n’a pas démarré",
	notDisabled: "Impossible de désactiver le serveur",
	notRestarted: "Impossible de redémarrer le serveur",
	notRemoved: "Impossible de supprimer le serveur",
	restarted: "« {{name}} » redémarré",
	notStarted: "« {{name}} » n’a pas démarré",
	didNotStart: "N’a pas démarré",
	didNotStartTitle: "Le serveur est activé, mais n’a pas démarré",
	updated: "« {{name}} » mis à jour",
	removed: "« {{name}} » supprimé",
	removeConfirm: "Supprimer le serveur « {{name}} » ?",
	removeConfirmText:
		"Le serveur s’arrête, les agents perdent ses outils, et ses réglages et secrets sont supprimés. Cette action est irréversible.",
	removeRemoteConfirmText:
		"Le serveur s’arrête, les agents perdent ses outils, et ses réglages, ses en-têtes et la connexion enregistrée sont supprimés. Cette action est irréversible. S’il demandait une connexion, retirez aussi l’accès d’Antre dans ce service.",
	signInKept:
		"La connexion enregistrée n’a pas pu être supprimée. Un nouveau serveur du même nom pourrait s’en servir.",
	removeServer: "Supprimer le serveur",
	timeoutPositive: "Saisissez un nombre de secondes, 1 au minimum.",
	settingsSaved: "Réglages MCP enregistrés. Redémarrez les serveurs pour les appliquer.",
	urlRequired: "Saisissez l’URL du serveur.",
	envLabel: "Variables d’environnement (une CLÉ=VALEUR par ligne)",
	streamableHttp: "Streamable HTTP",
	sseUrlHint:
		"Si le serveur demande une connexion, votre navigateur s’ouvre une fois le serveur ajouté. Dans l’URL, <code>$NAME</code> ou <code>${NAME}</code> prend sa valeur dans <link>Paramètres › Variables d’environnement</link>.",
	requestHeaders: "En-têtes de requête (facultatif, une CLÉ=VALEUR par ligne)",
	headersHint:
		"Envoyés au serveur avec chaque requête. Une fois enregistrées, les valeurs restent masquées. Elles peuvent être <code>$NAME</code> ou <code>${NAME}</code>.",
	timeoutOverrideOptional: "Délai maximal de ce serveur (secondes, facultatif)",
	useGlobalDefault: "Comme les autres serveurs",
	oauthRequiredFor: "« {{name}} » demande une connexion : terminez-la dans votre navigateur",
	serverDisabled: "« {{name}} » désactivé",
	serverEnabled: "« {{name}} » activé",
	oauthStarted: "Terminez la connexion à « {{name}} » dans votre navigateur",
	reauthFailed: "Impossible de lancer la connexion",
	commandRequired: "Saisissez la commande qui démarre le serveur.",
	toolCountLabel_one: "{{count}} outil",
	toolCountLabel_other: "{{count}} outils",
	authFailed: "La connexion a échoué",
	oauthRequired: "Connexion nécessaire",
	signInNeeded: "Connectez-vous à ce serveur pour que les agents puissent utiliser ses outils.",
	signInAgain:
		"La dernière connexion n’a pas abouti. Connectez-vous à nouveau pour que les agents puissent utiliser ses outils.",
	reauth: "Se connecter",
	transport: "Transport",
	currentUrl: "URL actuelle",
	urlHidden: "Masquée, car elle peut contenir un secret",
	replaceUrl: "Nouvelle URL",
	replaceUrlHint:
		"Laissez vide pour garder l’URL actuelle. Elle peut contenir <code>$NAME</code> ou <code>${NAME}</code>. Si le serveur demande une connexion, sa ligne affiche ensuite le bouton.",
	firstUrlHint:
		"Elle peut contenir <code>$NAME</code> ou <code>${NAME}</code>. Si le serveur demande une connexion, sa ligne affiche ensuite le bouton.",
	currentHeaders: "En-têtes actuels",
	keepHeaders: "Garder les en-têtes enregistrés",
	clearHeaders: "Effacer les en-têtes enregistrés",
	replaceHeaders: "Nouveaux en-têtes (une CLÉ=VALEUR par ligne)",
	clearHeadersWarning: "Si vous enregistrez maintenant, tous les en-têtes enregistrés de ce serveur seront supprimés.",
	replaceHeadersHint:
		"Laissez vide pour garder les en-têtes enregistrés : ce que vous écrivez ici les remplace tous. Les valeurs peuvent être <code>$NAME</code> ou <code>${NAME}</code>.",
	currentEnv: "Variables d’environnement actuelles",
	keepEnv: "Garder les variables enregistrées",
	clearEnv: "Effacer les variables enregistrées",
	replaceEnv: "Nouvelles valeurs (une CLÉ=VALEUR par ligne)",
	clearEnvWarning: "Si vous enregistrez maintenant, toutes les variables enregistrées de ce serveur seront supprimées.",
	envHint:
		"Les valeurs enregistrées sont masquées. Laissez une valeur vide pour la garder, et ne saisissez que celles à remplacer.",
	noneConfigured: "Rien de configuré",
	configuredCount_one: "{{count}} configuré",
	configuredCount_other: "{{count}} configurés",
	namesWithTotal: "{{names}} ({{count}} au total)",
	headersShort: "En-têtes",
	readOnly: "Lecture seule",
	noServers: "Aucun serveur MCP pour l’instant",
	noServersHint: "Ajoutez un serveur populaire ci-dessous, ou le vôtre avec sa commande ou son URL.",
	requestTimeout: "Délai maximal des requêtes",
	requestTimeoutHint: "Durée pendant laquelle Antre attend la réponse d’un serveur MCP.",
	refreshTimeout: "Actualiser le délai",
	timeoutSeconds: "Délai maximal (secondes)",
	flowLocalRemote: "Serveur MCP",
	supportsBoth:
		"Antre démarre lui-même les <strong>serveurs locaux</strong> (stdio) et joint les <strong>serveurs distants</strong> par leur URL (Streamable HTTP ou SSE).",
	trustTitle: "N’ajoutez que des serveurs de confiance",
	trustLocal:
		"Un serveur local (stdio) tourne avec <strong>tous vos droits système</strong> sur la machine qui héberge Antre.",
	trustRemote: "Un serveur distant (SSE ou Streamable HTTP) reçoit ce que les agents envoient à ses outils.",
	policy: {
		readOnly: "Autoriser les outils en lecture seule",
		readOnlyHint:
			"Les outils que le serveur marque en lecture seule s’exécutent sans demander. Les autres demandent, et Antre retient « Toujours autoriser ».",
		remember: "Demander, puis retenir",
		rememberHint: "Chaque outil demande jusqu’à ce que vous choisissiez « Toujours autoriser » pour lui.",
		ask: "Demander à chaque fois",
		askHint: "Chaque appel demande, et Antre ne retient rien.",
		trusted: "Tout autoriser",
		trustedHint: "Les outils s’exécutent sans demander.",
		untrusted: "Non fiable",
		untrustedHint:
			"Chaque appel demande, et son résultat est marqué comme non fiable. Le serveur ne peut ni utiliser votre modèle, ni vous poser de questions, ni voir vos dossiers.",
		title: "Approbation des outils",
		saved: "« {{name}} » : {{policy}}",
		notSaved: "Impossible de modifier l’approbation de « {{name}} » : {{error}}",
		alwaysAllowed: "Outils toujours autorisés",
		alwaysAllowedEmpty:
			"Aucun pour l’instant. Choisissez « Toujours autoriser » quand un outil demande une approbation.",
	},
	forgetTool: "Oublier {{tool}}",
	willAskAgain: "« {{tool}} » demandera à nouveau",
};
