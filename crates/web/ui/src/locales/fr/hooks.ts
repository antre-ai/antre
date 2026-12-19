// ── Hooks page English strings ───────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "Hooks",
	reloading: "Rechargement…",
	introDescriptionBody:
		"exécutent des commandes shell en réponse aux événements du cycle de vie (appels d’outils, messages, sessions, etc.). Ils se trouvent dans les dossiers",
	introDescriptionSuffix: ".",
	introHookMdPrefix: "Chaque hook est un dossier contenant un fichier",
	introHookMdMiddle:
		"avec un en-tête TOML (événements, commande, prérequis) et une documentation facultative. Modifiez le contenu ci-dessous et cliquez sur",
	introHookMdSuffix: "pour l’enregistrer.",
	flowEvent: "Événement",
	flowHookScript: "Script du hook",
	flowResult: "Continuer / modifier / bloquer",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "Chargement des hooks…",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "Inéligible",
	statusBroken: "Cassé",
	statusActive: "Actif",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "Projet",
	sourceUser: "Utilisateur",
	sourceBuiltin: "Intégré",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "Événements",
	commandLabel: "Commande",
	priorityLabel: "Priorité",
	timeoutLabel: "Délai",
	pathLabel: "Chemin",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} appel",
	callCount_other: "{{count}} appels",
	failedCount: "{{count}} échecs",
	avgLatency: "{{value}} en moyenne",

	// ── Missing requirements ────────────────────────────────
	missingOs: "Système non pris en charge",
	missingBins: "Manquant : {{bins}}",
	missingEnv: "Environnement : {{vars}}",
	missingFiles: "Script introuvable : {{files}}",
	brokenReason: "Arrêté : {{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "Aperçu",
	tabSource: "Source",
	noDocumentation: "Ce hook n’a pas de documentation.",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "Voir la source sur GitHub",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: "Hook « {{name}} » activé",
	hookDisabled: "Hook « {{name}} » désactivé",
	failedAction: "Échec : {{error}}",
	savedHook: "« {{name}} » enregistré",
	failedToSave: "Échec de l’enregistrement : {{error}}",
	hooksReloaded: "Hooks rechargés",
	reloadFailed: "Échec du rechargement : {{error}}",
	unknownError: "erreur inconnue",
	emptyTitle: "Aucun hook pour l’instant",
	emptyState:
		"Créez un fichier <code>HOOK.md</code> dans <code>.antre/hooks/my-hook/</code> ou <code>~/.antre/hooks/my-hook/</code> pour commencer.",
};
