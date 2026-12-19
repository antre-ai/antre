// ── Skills page English strings ──────────────────────────────

export default {
	// ── Page header ─────────────────────────────────────────
	title: "Compétences",
	refresh: "Actualiser",
	emergencyDisable: "Désactivation d’urgence",
	howToWriteSkill: "Comment écrire une compétence ?",

	// ── Emergency disable ───────────────────────────────────
	emergencyDisableFailed: "Échec de la désactivation d’urgence : {{error}}",
	disabledCount_one: "{{count}} compétence désactivée",
	disabledCount_other: "{{count}} compétences désactivées",

	// ── Install ─────────────────────────────────────────────
	installLabel: "Installer depuis un dépôt",
	installPlaceholder: "propriétaire/dépôt ou URL complète (ex. anthropics/skills)",
	install: "Installer",
	installing: "Installation…",
	installFailed: "{{name}} n’a pas été installé : {{error}}",
	failedGeneric: "Échec : {{error}}",

	// ── Loading ─────────────────────────────────────────────
	loadingSkills: "Chargement des compétences…",
	loadFailed: "Les compétences n’ont pas pu être chargées",
	invalid: {
		title_one: "{{count}} compétence n’a pas pu être chargée",
		title_other: "{{count}} compétences n’ont pas pu être chargées",
		hint: "Corrigez l’en-tête du SKILL.md ci-dessous ; la compétence se recharge à la prochaine actualisation.",
	},

	// ── Featured section ────────────────────────────────────
	featuredTitle: "Dépôts à la une",

	// ── Repos section ───────────────────────────────────────
	reposTitle: "Dépôts installés",
	skillsOf: "Compétences de {{source}}",
	noRepos: "Aucun dépôt installé",
	noSkillsInRepo: "Aucune compétence dans ce dépôt",
	repoUnreadable: "Les compétences de ce dépôt n’ont pas pu être lues",
	orphaned:
		"Ce dossier ne figure pas parmi les dépôts installés : ses compétences ne sont pas utilisées. Retirez-le ou réinstallez le dépôt.",
	actionsFor: "Actions pour {{name}}",
	remove: "Retirer",
	removing: "Suppression…",
	removeFailed: "{{name}} n’a pas été retiré : {{error}}",

	// ── Skills of this machine ────────────────────────────────
	availableTitle: "Compétences disponibles",
	countOf: "{{count}} sur {{total}}",
	enabledOf_one: "{{count}} activée sur {{total}}",
	enabledOf_other: "{{count}} activées sur {{total}}",
	category: "Catégorie",
	noMatch: "Aucune compétence trouvée",
	showAll: "Afficher toutes les compétences",
	noneYet: "Aucune compétence pour l’instant",
	noneYetText: "Installez un dépôt de compétences ou cherchez-en une sur ClawHub.",
	source: {
		personal: "Personnelle",
		project: "Projet",
		plugin: "Plugin",
		registry: "Dépôt",
		bundled: "Intégrée",
	},
	deleting: "Suppression…",

	// ── Skill detail panel ──────────────────────────────────
	protectedCannotDelete: "{{name}} est protégée et ne peut pas être supprimée ici.",
	skillMdSource: "Source de SKILL.md",

	// ── Metadata ────────────────────────────────────────────
	commit: "Commit",

	// ── Badges ──────────────────────────────────────────────
	on: "Activée",
	off: "Désactivée",
	protected: "Protégée",
	trusted: "De confiance",
	trustedOf: "{{count}} de confiance sur {{total}}",

	// ── Bundled categories ──────────────────────────────────
	bundledTitle: "Catégories de compétences intégrées",
	bundledDescription: "Les agents ne voient pas les compétences d’une catégorie désactivée.",
	noCategories: "Aucune compétence intégrée",
	categoriesFailed: "Les catégories n’ont pas pu être chargées",
	categoryFailed: "{{name}} n’a pas changé : {{error}}",

	// ── Featured skill descriptions ─────────────────────────
	installedBadge: "Installé",
	installedReview_one:
		"{{source}} est installé, avec {{count}} compétence. Relisez-la, puis activez-la si elle vous est utile.",
	installedReview_other:
		"{{source}} est installé, avec {{count}} compétences. Relisez-les, puis activez celles dont vous avez besoin.",
	exported: "{{source}} est exporté",
	exportFailed: "{{name}} n’a pas été exporté : {{error}}",
	bundlePath: "Chemin de l’archive",
	quarantineCleared: "{{source}} n’est plus en quarantaine",
	quarantineKept: "{{name}} est toujours en quarantaine : {{error}}",
	installingSource: "Installation de {{source}}…",
	mayTakeWhile: "Cela peut prendre un moment.",
	recipeHint: "{{title}} — demandez à l’agent : « lance la recette d’installation {{name}} »",
	setupAvailable: "Installation disponible",
	author: "Auteur",
	version: "Version",
	homepage: "Site web",
	enableSkillFailed: "{{name}} n’a pas été activée : {{error}}",
	disableSkillFailed: "{{name}} n’a pas été désactivée : {{error}}",
	deleteSkillFailed: "{{name}} n’a pas été supprimée : {{error}}",
	enabledCount_one: "{{count}} compétence activée",
	enabledCount_other: "{{count}} compétences activées",
	enableAll: "Tout activer",
	exporting: "Export…",
	export: "Exporter",
	clearQuarantine: "Lever la quarantaine",
	quarantined: "En quarantaine",
	quarantinedCannotEnable: "Levez d’abord la quarantaine.",
	originalSource: "Source d’origine",
	originalCommit: "Commit d’origine",
	importedFrom: "Importé depuis",
	view: "Voir",
	searchSkills: "Rechercher une compétence…",
	allCount: "Toutes les catégories ({{count}})",
	skillMdBased: "Compétences fondées sur SKILL.md.",
	clawhub: {
		securityScan: "Analyse de sécurité : {{status}}",
		verdict: {
			benign: "Aucune menace",
			clean: "Aucune menace",
			suspicious: "Compétence suspecte",
			malicious: "Compétence malveillante",
			pending: "En cours",
			unknown: "Résultat inconnu",
		},
		hasWarnings: "(avec avertissements)",
		viewReport: "Voir le rapport",
		aiAnalysis: "Analyse IA",
		loadFailed: "Cette compétence n’a pas pu être chargée depuis ClawHub",
		installed: "Installée",
		installFailed: "{{name}} n’a pas été installée : {{error}}",
		installedNews: "{{name}} est installée. Elle reste désactivée tant que vous ne l’activez pas.",
		installedText: "Elle reste désactivée tant que vous ne l’activez pas dans Paramètres › Compétences.",
		openPage: "Voir sur ClawHub",
		usage: "Utilisation",
		stars_one: "{{value}} étoile",
		stars_other: "{{value}} étoiles",
		downloads_one: "{{value}} téléchargement",
		downloads_other: "{{value}} téléchargements",
		installs_one: "{{value}} installation",
		installs_other: "{{value}} installations",
		changelog: "Notes de version (v{{version}})",
		license: "Licence",
		searchFailed: "La recherche sur ClawHub a échoué",
		tagline: "Plus de 52 000 compétences de la communauté sur <link>clawhub.ai</link>",
		searchPlaceholder: "Rechercher des compétences ClawHub (ex. csv, weather, github)…",
		searching: "Recherche…",
		search: "Rechercher",
		tryOther: "Essayez un autre terme.",
	},
	extra: {
		deleteConfirm: "Supprimer la compétence « {{name}} » ?",
		deleteConfirmText: "Tout son dossier sera effacé.",
		disableAllConfirm: "Désactiver toutes les compétences tierces maintenant ?",
		disableAllText:
			"Les compétences des dépôts et de ClawHub s’arrêtent aussitôt. Les compétences intégrées et les vôtres ne changent pas.",
		disableAll: "Tout désactiver",
		enableAllConfirm_one: "Activer {{count}} compétence de {{source}} ?",
		enableAllConfirm_other: "Activer {{count}} compétences de {{source}} ?",
		enableAllText: "Les agents suivront leurs instructions : n’activez que ce qui a votre confiance.",
		clearQuarantineConfirm: "Lever la quarantaine de {{source}} ?",
		clearQuarantineText:
			"Ses compétences pourront alors être activées. Relisez-les d’abord : elles viennent d’une archive importée ou ont changé depuis que vous leur avez fait confiance.",
		removeRepoConfirm: "Retirer {{source}} ?",
		removeRepoText_one: "Sa compétence est supprimée et les agents ne peuvent plus l’utiliser.",
		removeRepoText_other: "Ses {{count}} compétences sont supprimées et les agents ne peuvent plus les utiliser.",
		removeFolderText: "Son dossier est supprimé.",
		removeRepo: "Retirer le dépôt",
		searchIn: "Rechercher des compétences dans {{source}}…",
		deleted: "{{name}} supprimée",
		disabled: "{{name}} désactivée",
		enabled: "{{name}} activée",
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
		other: {
			label: "Autre",
		},
	},
};
