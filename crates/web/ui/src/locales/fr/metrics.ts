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
	metricsDisabled: "Les métriques ne sont pas activées",
	metricsDisabledHint: "Pour les activer, ajoutez ceci dans antre.toml, puis redémarrez Antre.",

	// ── Empty states ───────────────────────────────────────
	noActivityTitle: "Aucune activité pour l’instant",
	noActivityDescription:
		"Les métriques apparaîtront ici dès que vous utiliserez Antre. Envoyez un message ou lancez un outil pour voir des données.",
	collectingTitle: "Collecte des données…",
	collectingDescription:
		"Les graphiques historiques apparaîtront après quelques points de mesure, en général au bout de 20 à 30 secondes.",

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
		llmUsage: "Utilisation des LLM",
		toolsMcp: "Outils et MCP",
		byProvider: "Par fournisseur",
		prometheus: "Point de terminaison Prometheus",
	},

	// ── Metric card titles ─────────────────────────────────
	cards: {
		uptime: "En marche depuis",
		connectedClients: "Clients connectés",
		activeSessions: "Sessions actives",
		httpRequests: "Requêtes HTTP",
		processMemory: "Mémoire du processus",
		completions: "Complétions",
		inputTokens: "Jetons en entrée",
		outputTokens: "Jetons en sortie",
		cacheTokens: "Jetons en cache",
		toolExecutions: "Exécutions d’outils",
		toolsActive: "Outils actifs",
		mcpToolCalls: "Appels d’outils MCP",
		mcpServers: "Serveurs MCP",
	},

	// ── Metric card subtitles (interpolated) ───────────────
	errorsCount_one: "{{count}} erreur",
	errorsCount_other: "{{count}} erreurs",
	cacheRead: "lus : {{value}}",

	// ── Chart titles ───────────────────────────────────────
	charts: {
		tokenUsageTotal: "Utilisation des jetons (total)",
		inputTokensByProvider: "Jetons en entrée par fournisseur",
		outputTokensByProvider: "Jetons en sortie par fournisseur",
		requests: "Requêtes",
		connections: "Connexions",
		memoryUsage: "Utilisation mémoire (Mio)",
		toolActivity: "Activité des outils",
	},

	// ── Chart series labels ────────────────────────────────
	series: {
		time: "Temps",
		inputTokens: "Jetons en entrée",
		outputTokens: "Jetons en sortie",
		httpRequests: "Requêtes HTTP",
		llmCompletions: "Complétions LLM",
		wsActive: "WebSocket actifs",
		activeSessions: "Sessions actives",
		processMemory: "Mémoire du processus",
		localLlamaCpp: "llama.cpp local",
		toolExecutions: "Exécutions d’outils",
		mcpCalls: "Appels MCP",
	},

	// ── Provider table headers ─────────────────────────────
	table: {
		provider: "Fournisseur",
		completions: "Complétions",
		inputTokens: "Jetons en entrée",
		outputTokens: "Jetons en sortie",
		errors: "Erreurs",
	},

	// ── Prometheus section ─────────────────────────────────
	prometheusDescription:
		"Interrogez ce point de terminaison avec Prometheus ou importez-le dans Grafana pour des visualisations avancées.",
	insights: {
		loading: "Chargement des statistiques…",
		empty: "Aucune donnée d’utilisation pour l’instant",
		emptyHint: "Les métriques sont collectées pendant que la passerelle tourne.",
		loadFailed: "Impossible de charger les chiffres d’utilisation",
		totalTokens: "Total des jetons",
		completionsPerHour: "Complétions/heure",
		llmErrors: "Erreurs LLM",
		toolErrors: "Erreurs d’outils",
		byProvider: "Utilisation par fournisseur",
		total: "Total",
		basedOn: "Sur la base de {{points}} points de mesure sur {{hours}} heures.",
		tab: "Statistiques",
	},
};
