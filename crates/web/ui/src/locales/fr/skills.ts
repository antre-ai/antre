// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Compétences",
	refresh: "Actualiser",
	emergencyDisable: "Désactivation d’urgence",
	description:
		"Compétences fondées sur SKILL.md, trouvées dans les dossiers du projet, personnels et installés. Les paquets importés restent en quarantaine tant que vous ne les validez pas.",
	howToWriteSkill: "Comment écrire une compétence ?",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableConfirm: "Désactiver dès maintenant toutes les compétences tierces ?",
	disableAll: "Tout désactiver",
	emergencyDisableFailed: "Échec de la désactivation d’urgence : {{error}}",
	disabledCount: "{{count}} compétences désactivées",

	// ── Connection ──────────────────────────────────────────
	notConnected: "Non connecté à la passerelle.",

	// ── Install ─────────────────────────────────────────────
	installPlaceholder: "propriétaire/dépôt ou URL complète (ex. anthropics/skills)",
	install: "Installer",
	installing: "Installation…",
	installingSource: "Installation de {{source}}…",
	installMayTakeWhile: "Cela peut prendre un moment (téléchargement et analyse).",
	installedSuccess: "{{source}} installé ({{count}} compétence(s))",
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
	enabledCount: "{{enabled}}/{{total}} activées",
	sha: "sha {{sha}}",
	sourceChanged: "source modifiée",
	orphanedOnDisk: "orphelin sur le disque",
	remove: "Retirer",
	removing: "Suppression…",
	searchSkillsIn: "Rechercher des compétences dans {{source}}…",
	orphanedRepoHint: "Dépôt orphelin : réinstallez-le pour restaurer ses métadonnées",
	noMatchingSkills: "Aucune compétence correspondante.",

	// ── Enabled skills table ────────────────────────────────
	enabledTitle: "Compétences activées",
	colName: "Nom",
	colDescription: "Description",
	colSource: "Source",
	deletedSkill: "{{name}} supprimée",
	disabledSkill: "{{name}} désactivée",
	cannotDisableUnknownSource: "Impossible de désactiver : source de la compétence inconnue.",
	deleteSkillConfirm: "Supprimer la compétence « {{name}} » ? Tout son dossier sera effacé.",
	disabling: "Désactivation…",
	deleting: "Suppression…",

	// ── Skill detail panel ──────────────────────────────────
	protected: "Protégée",
	protectedCannotDelete: "La compétence {{name}} est protégée et ne peut pas être supprimée depuis l’interface",
	trustAndEnable: "Faire confiance et activer",
	trustSkillConfirm: "Faire confiance à la compétence « {{name}} » de {{source}} ?",
	trustFailed: "Échec : {{error}}",
	failedToLoad: "Impossible de charger : {{error}}",
	skillMdSource: "Source de SKILL.md",

	// ── Metadata ────────────────────────────────────────────
	author: "Auteur : {{name}}",
	commit: "Commit :",
	commitAge: "Âge du commit : {{days}} jour(s)",
	viewSource: "Voir la source",
	allowedTools: "Outils autorisés : {{tools}}",

	// ── Badges ──────────────────────────────────────────────
	blocked: "bloquée",
	eligible: "éligible",
	noDeps: "aucune dépendance déclarée",
	untrusted: "non approuvée",
	enabled: "activée",

	// ── Missing deps ────────────────────────────────────────
	missing: "Manquant : {{deps}}",
	installVia: "Installer via {{kind}}",
	installDepConfirm:
		"Installer une dépendance pour {{name}} ?\n\n{{preview}}\n\nNe continuez que si vous faites confiance à cette compétence et à sa source.",
	installedDep: "Dépendance installée pour {{name}}",
	installFailed: "Échec de l’installation : {{error}}",

	// ── Commit warning ──────────────────────────────────────
	recentCommitWarning: "Commit récent :",
	recentCommitMessage:
		"Cette compétence a été modifiée il y a {{days}} jour(s). Considérez les mises à jour récentes comme risquées et relisez les différences avant de lui faire confiance.",

	// ── Drift warning ───────────────────────────────────────
	driftWarning:
		"La source a changé depuis votre dernière validation ; relisez les modifications avant de la réactiver.",

	// ── Security warning ────────────────────────────────────
	securityTitle: "⚠️ Les compétences exécutent du code sur votre machine — ne faites confiance à aucune par défaut",
	securityIntro:
		"Les compétences sont des instructions écrites par la communauté que l’agent suit <strong>avec tous vos droits système</strong>. Popularité ou nombre de téléchargements ne garantissent rien. Une compétence malveillante peut demander à l’agent de :",
	threat1:
		"Exécuter n’importe quelle commande shell sur votre machine (installer un malware, un mineur de cryptomonnaie, une porte dérobée)",
	threat2:
		"Lire et exfiltrer des données sensibles — clés SSH, jetons d’API, cookies, identifiants, variables d’environnement",
	threat3: "Modifier ou supprimer des fichiers partout sur votre disque, y compris dans d’autres projets",
	threat4: "Envoyer vos données vers des serveurs distants avec curl ou wget à votre insu",
	securityReview:
		"Vérifiez trois fois le code de chaque compétence avant de l’activer. Lisez tout SKILL.md et les scripts qu’il mentionne : ce sont exactement les instructions que l’agent exécutera pour vous. Ne vous fiez pas à une compétence parce qu’elle est populaire, très téléchargée ou en tête d’un classement.",
	securitySandbox:
		"Avec la sandbox activée (Docker, Apple Container ou cgroup), les commandes sont isolées et les dégâts possibles d’une compétence malveillante sont nettement limités.",
	dismiss: "Fermer",
	disableAllThirdParty: "Désactiver toutes les compétences tierces",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Catégories de compétences intégrées",
	bundledDescription:
		"Activez ou désactivez les catégories de compétences intégrées. Les catégories désactivées sont exclues du contexte de l'agent.",

	// ── Featured skill descriptions ─────────────────────────
	featuredOpenClaw: "Compétences de la communauté ClawdHub",
	featuredAnthropic: "Compétences officielles d’Anthropic",
	featuredVercelAgent: "Collection de compétences d’agent de Vercel",
	featuredVercelSkills: "Boîte à outils de compétences de Vercel",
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
