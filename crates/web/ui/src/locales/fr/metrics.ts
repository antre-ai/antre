// ── Metrics page English strings ─────────────────────────

export default {
	// ── Page chrome ────────────────────────────────────────
	title: "Supervision",
	tabs: {
		overview: "Vue d’ensemble",
		charts: "Graphiques",
	},

	// ── Live indicator ─────────────────────────────────────
	live: "En direct",

	// ── Loading & error states ─────────────────────────────
	loadingMetrics: "Chargement des métriques…",
	loadFailed: "Impossible de charger les métriques",
	historyFailed: "Impossible de charger les données des graphiques",
	metricsDisabled: "Les métriques ne sont pas activées",
	metricsDisabledHint: "Pour les activer, ajoutez ceci dans antre.toml, puis redémarrez Antre.",

	// ── Empty states ───────────────────────────────────────
	noActivityTitle: "Aucune activité pour l’instant",
	noActivityDescription:
		"Les métriques apparaissent ici dès que vous utilisez Antre. Envoyez un message dans une session pour voir les premières.",
	collectingTitle: "Collecte des données…",
	collectingDescription: "Les graphiques apparaissent après les premières mesures, dans 20 à 30 secondes.",

	// ── Time range selector ────────────────────────────────
	timeRange: {
		fiveMin: "5 min",
		oneHour: "1 heure",
		twentyFourHours: "24 heures",
		sevenDays: "7 jours",
		thirtyDays: "30 jours",
		ninetyDays: "90 jours",
		label: "Période",
	},

	// ── Section headings ───────────────────────────────────
	sections: {
		system: "Système",
		llmUsage: "Modèles",
		toolsMcp: "Outils et MCP",
		byProvider: "Par fournisseur",
		prometheus: "Point de terminaison Prometheus",
	},

	// ── Metric card titles ─────────────────────────────────
	cards: {
		uptime: "En marche depuis",
		connectedClients: "Connexions ouvertes",
		activeSessions: "Sessions actives",
		httpRequests: "Requêtes HTTP",
		processMemory: "Mémoire utilisée par Antre",
		completions: "Appels aux modèles",
		inputTokens: "Tokens en entrée",
		outputTokens: "Tokens en sortie",
		cacheTokens: "Tokens en cache",
		toolExecutions: "Appels d’outils",
		toolsActive: "Outils en cours d’exécution",
		mcpToolCalls: "Appels d’outils MCP",
		mcpServers: "Serveurs MCP",
	},

	// ── Metric card subtitles (interpolated) ───────────────
	errorsCount_one: "{{count}} erreur",
	errorsCount_other: "{{count}} erreurs",
	cacheRead: "lus : {{value}}",

	// ── Chart titles ───────────────────────────────────────
	charts: {
		tokenUsageTotal: "Utilisation des tokens (total)",
		inputTokensByProvider: "Tokens en entrée par fournisseur",
		outputTokensByProvider: "Tokens en sortie par fournisseur",
		requests: "Requêtes",
		connections: "Connexions",
		memoryUsage: "Mémoire utilisée (Mo)",
		toolActivity: "Activité des outils",
	},

	// ── Chart series labels ────────────────────────────────
	series: {
		time: "Temps",
		inputTokens: "Tokens en entrée",
		outputTokens: "Tokens en sortie",
		httpRequests: "Requêtes HTTP",
		llmCompletions: "Appels aux modèles",
		wsActive: "Connexions ouvertes",
		activeSessions: "Sessions actives",
		processMemory: "Mémoire utilisée par Antre",
		localLlamaCpp: "Mémoire utilisée par llama.cpp",
		toolExecutions: "Appels d’outils",
		mcpCalls: "Appels d’outils MCP",
	},

	// ── Provider table headers ─────────────────────────────
	table: {
		provider: "Fournisseur",
		completions: "Appels aux modèles",
		inputTokens: "Tokens en entrée",
		outputTokens: "Tokens en sortie",
		errors: "Erreurs",
	},

	// ── Prometheus section ─────────────────────────────────
	prometheusDescription: "Prometheus lit les métriques à cette adresse. Grafana peut ensuite les afficher.",
	insights: {
		loading: "Chargement des statistiques…",
		empty: "Aucune utilisation pour l’instant",
		emptyHint: "Les statistiques se font pendant qu’Antre tourne.",
		loadFailed: "Impossible de charger les statistiques",
		totalTokens: "Total des tokens",
		completionsPerHour: "Appels aux modèles par heure",
		llmErrors: "Erreurs des modèles",
		toolErrors: "Erreurs des outils",
		byProvider: "Utilisation par fournisseur",
		total: "Total",
		basedOn: "Mesures : {{points}}, sur {{hours}} h.",
		tab: "Statistiques",
	},
};
