// ── MCP page English strings ─────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "MCP",
	refresh: "Actualiser",
	introTitle: "MCP (Model Context Protocol)",
	flowAgent: "Agent",
	flowAntre: "Antre",
	flowExternalApi: "API externe",

	// ── Featured servers section ─────────────────────────────
	popularTitle: "Serveurs MCP populaires",
	browseAll: "Voir tous les serveurs sur GitHub",
	adding: "Ajout…",
	confirm: "Confirmer",

	// ── Featured server descriptions ────────────────────────
	featured: {
		filesystemDesc: "Opérations sur les fichiers sécurisées, avec contrôle d’accès configurable",
		filesystemHint: "Le dernier argument est le dossier autorisé",
		memoryDesc: "Mémoire persistante fondée sur un graphe de connaissances",
		githubDesc: "Intégration de l’API GitHub — dépôts, tickets, PR, recherche de code",
		githubHint: "Nécessite un jeton d’accès personnel GitHub",
		linearDesc: "Serveur MCP Linear distant avec OAuth dans le navigateur",
	},

	// ── Config form ─────────────────────────────────────────
	argumentsLabel: "Arguments",

	// ── Install box (custom server) ─────────────────────────
	addCustomTitle: "Ajouter un serveur MCP personnalisé",
	stdioLocal: "Stdio (local)",
	sseRemote: "SSE (distant)",
	commandLabel: "Commande",
	serverUrlLabel: "URL du serveur",
	envVars: "Variables d’environnement",

	// ── Server card ─────────────────────────────────────────
	edit: "Modifier",
	restart: "Redémarrer",
	loadingTools: "Chargement des outils…",
	noTools: "Ce serveur n’expose aucun outil.",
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

	// ── Toast messages ──────────────────────────────────────
	addedServer: "Outil MCP « {{name}} » ajouté",
	failedToAdd: "Impossible d’ajouter « {{name}} » : {{error}}",
	failedGeneric: "Échec : {{error}}",
	restarted: "« {{name}} » redémarré",
	notStarted: "« {{name}} » n’a pas démarré",
	didNotStart: "N’a pas démarré",
	didNotStartTitle: "Le serveur est activé mais n’a pas démarré",
	updated: "« {{name}} » mis à jour",
	removed: "« {{name}} » retiré",
	removeConfirm: "Retirer « {{name}} » ?",
	removeConfirmText: "L’outil MCP « {{name}} » va être arrêté et retiré. Cette action est irréversible.",
	timeoutPositive: "Le délai doit être un nombre positif",
	requestTimeoutPositive: "Le délai des requêtes MCP doit être un nombre positif",
	settingsSaved: "Réglages MCP enregistrés. Redémarrez les serveurs pour les appliquer.",
	oauthHint: "Après l’ajout, cliquez sur Activer et terminez OAuth",
	urlRequired: "URL obligatoire",
	headersLabel: "En-têtes (CLE=VALEUR, un par ligne)",
	envLabel: "Variables d’environnement (CLE=VALEUR, une par ligne)",
	streamableHttp: "HTTP en flux",
	sseUrlHint:
		"Si le serveur exige OAuth, votre navigateur s’ouvre pour la connexion quand vous l’activez ou le redémarrez. Les paramètres de l’URL peuvent utiliser les variables <code>$NAME</code> ou <code>${NAME}</code> de Paramètres → Variables d’environnement.",
	requestHeaders: "En-têtes de requête (facultatif, CLE=VALEUR, un par ligne)",
	headersHint:
		"Les en-têtes facultatifs sont envoyés à l’hôte MCP distant. Leurs valeurs restent masquées après l’enregistrement et peuvent utiliser les variables <code>$NAME</code> ou <code>${NAME}</code>.",
	timeoutOverrideOptional: "Délai spécifique (secondes, facultatif)",
	useGlobalDefault: "Utiliser la valeur globale",
	oauthRequiredFor: "OAuth requis pour « {{name}} »",
	serverDisabled: "« {{name}} » désactivé",
	serverEnabled: "« {{name}} » activé",
	oauthStarted: "OAuth lancé pour « {{name}} »",
	reauthFailed: "Échec de la réauthentification : {{error}}",
	commandRequired: "Commande obligatoire",
	toolCountLabel_one: "{{count}} outil",
	toolCountLabel_other: "{{count}} outils",
	authFailed: "Échec de l’authentification",
	oauthRequired: "OAuth requis",
	reauth: "Réauthentifier",
	transport: "Transport",
	currentUrl: "URL actuelle",
	urlHidden: "(URL masquée tant que l’API ne renvoie pas de texte nettoyé)",
	replaceUrl: "Remplacer l’URL (laissez vide pour garder l’actuelle)",
	replaceUrlHint:
		"Laissez vide pour garder l’URL enregistrée. Les paramètres peuvent utiliser les variables <code>$NAME</code> ou <code>${NAME}</code>. Si OAuth est requis, il se déroule dans votre navigateur à l’activation du serveur.",
	currentHeaders: "En-têtes actuels",
	keepHeaders: "Garder les en-têtes enregistrés",
	clearHeaders: "Effacer les en-têtes enregistrés",
	replaceHeaders: "Remplacer les en-têtes (facultatif, CLE=VALEUR, un par ligne)",
	clearHeadersWarning: "Enregistrer maintenant supprime tous les en-têtes enregistrés de ce serveur distant.",
	replaceHeadersHint:
		"Laissez vide pour garder les en-têtes enregistrés. Saisissez de nouvelles lignes pour les remplacer, ou cliquez sur <strong>Effacer les en-têtes enregistrés</strong> pour tout supprimer. Utilisez <code>$NAME</code> ou <code>${NAME}</code> pour des valeurs issues de l’environnement.",
	currentEnv: "Variables d’environnement actuelles",
	keepEnv: "Garder les variables enregistrées",
	clearEnv: "Effacer les variables enregistrées",
	replaceEnv: "Remplacer les valeurs (CLE=VALEUR, une par ligne)",
	clearEnvWarning: "Enregistrer maintenant supprime toutes les variables enregistrées de ce serveur stdio.",
	envHint:
		"Les valeurs enregistrées sont masquées. Laissez vide pour garder les variables existantes ; ne renseignez que les clés à remplacer.",
	timeoutOverride: "Délai spécifique (secondes)",
	hidden: "(masqué)",
	noneConfigured: "Rien de configuré",
	configuredCount_one: "{{count}} configuré",
	configuredCount_other: "{{count}} configurés",
	namesWithTotal: "{{names}} ({{count}} au total)",
	headersShort: "En-têtes",
	readOnly: "Lecture seule",
	noServers: "Aucun outil MCP configuré.",
	requestTimeout: "Délai des requêtes",
	requestTimeoutHint: "Durée pendant laquelle Antre attend la réponse d’un serveur MCP.",
	timeoutSeconds: "Délai (secondes)",
	introShort: "étendent l’agent IA avec des capacités externes.",
	flowLocalRemote: "MCP local / distant",
	supportsBoth:
		"Prend en charge les <strong>processus MCP locaux en stdio</strong> et les <strong>serveurs distants en HTTP en flux ou SSE</strong>.",
	trustTitle: "Vérifiez les limites de confiance MCP avant d’activer",
	trustLocal: "Les serveurs stdio locaux tournent avec <strong>tous vos droits système</strong>.",
	trustRemote: "Les serveurs SSE distants reçoivent les entrées de vos outils. N’utilisez que des hôtes de confiance.",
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
