// ── MCP page English strings ─────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "MCP",
	refresh: "Actualiser",
	introTitle: "MCP (Model Context Protocol)",
	introDescription:
		"Les outils étendent l’agent avec des capacités externes — accès aux fichiers, récupération web, requêtes en base, recherche de code, etc.",
	flowAgent: "Agent",
	flowAntre: "Antre",
	flowLocalProcess: "Processus MCP local",
	flowExternalApi: "API externe",
	introDetail:
		"Chaque outil tourne comme un <strong>processus local</strong> sur votre machine (lancé via npm ou uvx). Antre s’y connecte par stdio et le processus appelle les API externes pour vous avec vos jetons. Aucune donnée n’est envoyée à des hébergeurs MCP tiers.",

	// ── Security warning ────────────────────────────────────
	securityTitle: "⚠️ Les serveurs MCP tournent comme des processus locaux — vérifiez-les avant de les activer",
	securityPrivileges:
		"Chaque serveur MCP tourne avec <strong>tous vos droits système</strong>. Un serveur malveillant ou compromis peut lire vos fichiers, exfiltrer des identifiants ou exécuter n’importe quelle commande — comme tout processus local.",
	securityReview:
		"<strong>Vérifiez trois fois le code source</strong> de chaque serveur MCP avant de l’activer. N’installez que des serveurs d’auteurs de confiance et tenez-les à jour.",
	securityTokens:
		"Chaque serveur activé ajoute aussi ses définitions d’outils au contexte de chaque session, ce qui consomme des jetons. N’activez que ceux dont vous avez besoin.",

	// ── Featured servers section ─────────────────────────────
	popularTitle: "Serveurs MCP populaires",
	browseAll: "Voir tous les serveurs sur GitHub →",
	configRequired: "configuration requise",
	adding: "Ajout…",
	confirm: "Confirmer",

	// ── Featured server descriptions ────────────────────────
	featured: {
		filesystemDesc: "Opérations sur les fichiers sécurisées, avec contrôle d’accès configurable",
		filesystemHint: "Le dernier argument est le dossier autorisé",
		memoryDesc: "Mémoire persistante fondée sur un graphe de connaissances",
		githubDesc: "Intégration de l’API GitHub — dépôts, tickets, PR, recherche de code",
		githubHint: "Nécessite un jeton d’accès personnel GitHub",
	},

	// ── Config form ─────────────────────────────────────────
	argumentsLabel: "Arguments",
	envVarsLabel: "Variables d’environnement (CLE=VALEUR, une par ligne)",

	// ── Install box (custom server) ─────────────────────────
	addCustomTitle: "Ajouter un serveur MCP personnalisé",
	stdioLocal: "Stdio (local)",
	sseRemote: "SSE (distant)",
	commandLabel: "Commande",
	commandPlaceholder: "npx -y mcp-remote https://mcp.example.com/mcp",
	serverUrlLabel: "URL du serveur",
	serverUrlPlaceholder: "https://mcp.example.com/mcp",
	nameLabel: "Nom :",
	editableAfterAdding: "(modifiable après l’ajout)",
	hideEnvVars: "Masquer les variables d’environnement",
	showEnvVars: "+ Variables d’environnement",
	envVarsPlaceholder: "API_KEY=sk-...",

	// ── Server card ─────────────────────────────────────────
	edit: "Modifier",
	restart: "Redémarrer",
	toolCount: "{{count}} outil",
	toolCountPlural: "{{count}} outils",
	tokenEstimate: "~{{tokens}} jetons",
	loadingTools: "Chargement des outils…",
	noTools: "Ce serveur n’expose aucun outil.",

	// ── Configured servers section ──────────────────────────
	configuredTitle: "Serveurs MCP configurés",
	noServersConfigured:
		"Aucun outil MCP configuré. Ajoutez-en un depuis la liste ci-dessus ou saisissez une commande personnalisée.",
	loadingServers: "Chargement des serveurs MCP…",

	// ── Toast messages ──────────────────────────────────────
	addedServer: "Outil MCP « {{name}} » ajouté",
	failedToAdd: "Impossible d’ajouter « {{name}} » : {{error}}",
	failedGeneric: "Échec : {{error}}",
	restarted: "« {{name}} » redémarré",
	updated: "« {{name}} » mis à jour",
	failedToUpdate: "Échec de la mise à jour : {{error}}",
	removed: "« {{name}} » retiré",
	removeConfirm: "L’outil MCP « {{name}} » va être arrêté et retiré. Cette action est irréversible.",
};
