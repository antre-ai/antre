// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Compétences",
	refresh: "Actualiser",
	emergencyDisable: "Désactivation d’urgence",
	howToWriteSkill: "Comment écrire une compétence ?",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "Échec de la désactivation d’urgence : {{error}}",
	disabledCount: "{{count}} compétences désactivées",

	// ── Connection ──────────────────────────────────────────
	notConnected: "Non connecté à la passerelle.",

	// ── Install ─────────────────────────────────────────────
	installPlaceholder: "propriétaire/dépôt ou URL complète (ex. anthropics/skills)",
	install: "Installer",
	installing: "Installation…",
	failedGeneric: "Échec : {{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "Chargement des compétences…",
	invalid: {
		title_one: "{{count}} compétence n’a pas pu être chargée",
		title_other: "{{count}} compétences n’ont pas pu être chargées",
		hint: "Corrigez l’en-tête du SKILL.md ci-dessous ; la compétence se recharge à la prochaine actualisation.",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "Dépôts à la une",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "Dépôts installés",
	noRepos: "Aucun dépôt installé.",
	remove: "Retirer",
	removing: "Suppression…",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "Compétences activées",
	colName: "Nom",
	colDescription: "Description",
	colSource: "Source",
	deleting: "Suppression…",

	// ── Skill detail panel ──────────────────────────────────
	protected: "Protégée",
	skillMdSource: "Source de SKILL.md",

	// ── Metadata ────────────────────────────────────────────
	commit: "Commit :",

	// ── Badges ──────────────────────────────────────────────
	enabled: "activée",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Catégories de compétences intégrées",
	bundledDescription:
		"Activez ou désactivez les catégories de compétences intégrées. Les catégories désactivées sont exclues du contexte de l'agent.",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "Installé",
	installedReview: "{{source}} installé ({{count}} compétences) — relisez-les et activez celles dont vous avez besoin.",
	exported: "{{source}} exporté",
	quarantineCleared: "Quarantaine levée pour {{source}}",
	installingLabel: "Installation de",
	mayTakeWhile: "Cela peut prendre un moment.",
	recipeHint: "{{title}} — demandez à l’agent : « lance la recette d’installation {{name}} »",
	setupAvailable: "Installation disponible",
	authorLabel: "Auteur :",
	installInProgress: "Une autre installation est en cours, patientez…",
	installSkillFailed: "Impossible d’installer {{name}} : {{error}}",
	installedCount_one: "{{count}} compétence installée",
	installedCount_other: "{{count}} compétences installées",
	installAll: "Tout installer",
	exporting: "Export…",
	export: "Exporter",
	clearQuarantine: "Lever la quarantaine",
	quarantined: "En quarantaine",
	originalSource: "Source d’origine :",
	originalCommit: "Commit d’origine :",
	importedFrom: "Importé depuis :",
	view: "Voir",
	searchSkills: "Rechercher une compétence…",
	categoriesEnabled: "({{enabled}}/{{total}} activées)",
	allCount: "Toutes ({{count}})",
	skillMdBased: "Compétences fondées sur SKILL.md.",
	clawhub: {
		ago: {
			m: "il y a {{count}} min",
			h: "il y a {{count}} h",
			d: "il y a {{count}} j",
			mo: "il y a {{count}} mois",
			y: "il y a {{count}} an(s)",
		},
		securityScan: "Analyse de sécurité : {{status}}",
		benign: "Sans danger",
		unknownStatus: "Inconnu",
		hasWarnings: "(avec avertissements)",
		unknown: "inconnu",
		viewReport: "voir le rapport",
		aiAnalysis: "Analyse IA :",
		loadFailed: "Échec du chargement des informations de la compétence",
		installedToast: "Installé. Vérifiez et activez la compétence dans l’onglet Compétences.",
		installFailed: "Échec de l’installation",
		downloads_one: "{{value}} téléchargement",
		downloads_other: "{{value}} téléchargements",
		installs_one: "{{count}} installation",
		installs_other: "{{count}} installations",
		changelog: "Notes de version (v{{version}})",
		license: "Licence : {{license}}",
		installed: "Installé",
		installing: "Installation…",
		install: "Installer",
		close: "Fermer",
		view: "Voir",
		searchFailed: "Échec de la recherche ClawHub",
		tagline: "Plus de 52 000 compétences de la communauté sur <link>clawhub.ai</link>",
		searchPlaceholder: "Rechercher des compétences ClawHub (ex. csv, weather, github)…",
		searching: "Recherche…",
		search: "Rechercher",
		searchFailedWith: "Échec de la recherche ClawHub : {{error}}",
		noResults: "Aucune compétence trouvée. Essayez un autre terme.",
	},
	extra: {
		deleteConfirm: "Supprimer la compétence « {{name}} » ?",
		deleteConfirmText: "Tout son dossier sera effacé.",
		disableAllConfirm: "Désactiver toutes les compétences tierces maintenant ?",
		disableAll: "Tout désactiver",
		enableAllConfirm_one: "Vous allez activer {{count}} compétence. Continuer ?",
		enableAllConfirm_other: "Vous allez activer {{count}} compétences. Continuer ?",
		clearQuarantineConfirm: "Lever la quarantaine de {{source}} ?",
		searchIn: "Rechercher des compétences dans {{source}}…",
		deleted: "{{name}} supprimée",
		disabled: "{{name}} désactivée",
	},
	repos: {
		anthropic: "Compétences d’agent officielles d’Anthropic",
		vercelAgent: "Collection de compétences d’agent de Vercel",
		vercel: "Boîte à outils de compétences Vercel",
		gbrain: "Graphe de connaissances avec recherche hybride pour la mémoire de l’agent",
	},
	categories: {
		apple: {
			label: "Apple",
			description: "Écosystème Apple (Raccourcis, HomeKit)",
		},
		audio: {
			label: "Audio",
			description: "Traitement audio et musique",
		},
		autonomousAiAgents: {
			label: "Agents IA autonomes",
			description: "Orchestration multi-agents",
		},
		creative: {
			label: "Création",
			description: "Écriture, art et création de contenu",
		},
		dataScience: {
			label: "Science des données",
			description: "Analyse et visualisation de données",
		},
		devops: {
			label: "DevOps",
			description: "Infrastructure, CI/CD et déploiement",
		},
		dogfood: {
			label: "Outillage interne",
			description: "Outils internes et auto-référence",
		},
		email: {
			label: "E-mail",
			description: "Gestion et automatisation des e-mails",
		},
		gaming: {
			label: "Jeux",
			description: "Développement de jeux et outils de jeu",
		},
		github: {
			label: "GitHub",
			description: "Workflows et intégrations GitHub",
		},
		media: {
			label: "Médias",
			description: "Traitement d’images, de vidéos et de médias",
		},
		messaging: {
			label: "Messagerie",
			description: "Plateformes de discussion et messagerie",
		},
		mlops: {
			label: "MLOps",
			description: "Entraînement, ajustement et déploiement de modèles",
		},
		noteTaking: {
			label: "Prise de notes",
			description: "Notes et gestion des connaissances",
		},
		productivity: {
			label: "Productivité",
			description: "Gestion des tâches et workflows",
		},
		research: {
			label: "Recherche",
			description: "Articles scientifiques et recherche web",
		},
		smartHome: {
			label: "Maison connectée",
			description: "Domotique et objets connectés",
		},
		socialMedia: {
			label: "Réseaux sociaux",
			description: "Intégrations aux plateformes sociales",
		},
		softwareDevelopment: {
			label: "Développement logiciel",
			description: "Code, tests et outils de développement",
		},
	},
};
