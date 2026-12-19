// ── Hooks page English strings ───────────────────────────────

export default {
	// ── Page header & intro ─────────────────────────────────
	title: "Hooks",
	reload: "Relire les hooks",
	reloading: "Relecture…",
	intro:
		"Les <strong>hooks</strong> exécutent des commandes shell quand quelque chose se passe : un appel d’outil, un message, le début d’une session. Ils se trouvent dans les dossiers <code>.antre/hooks/</code>.",
	howItWorks: "Comment ça marche",
	howItWorksText:
		"Chaque hook est un dossier avec un fichier <code>HOOK.md</code> : un en-tête TOML (événements, commande, prérequis) et, si vous le souhaitez, sa documentation. Pour modifier ce fichier ici, ouvrez le hook puis son onglet <strong>Source</strong>.",
	flowEvent: "Événement",
	flowHookScript: "Script du hook",
	flowResult: "Continuer, modifier ou bloquer",

	// ── Empty & loading states ──────────────────────────────
	loadingHooks: "Chargement des hooks…",
	listFailed: "Impossible de lire la liste des hooks",

	// ── Status badges ───────────────────────────────────────
	statusIneligible: "Prérequis manquants",
	statusBroken: "Cassé",
	statusNeedsApproval: "À approuver",
	needsApprovalNew:
		"Ce hook est nouveau. Il reste désactivé tant que vous ne l’approuvez pas : lisez d’abord sa commande et ses fichiers.",
	needsApprovalChanged:
		"Les fichiers de ce hook ont changé depuis votre approbation. Il reste désactivé tant que vous ne l’approuvez pas à nouveau : lisez d’abord sa commande et ses fichiers.",
	needsApprovalUnreadable:
		"Antre ne peut pas lire tous les fichiers de ce hook et ne l’exécute donc pas. Vérifiez leurs droits, puis approuvez-le.",
	approve: "Approuver et activer",

	// ── Source badges ───────────────────────────────────────
	sourceProject: "Projet",
	sourceUser: "Utilisateur",
	sourceBuiltin: "Intégré",
	sourceBundled: "Fourni avec Antre",
	sourceConfig: "Vient d’antre.toml",
	sourceMod: "Vient d’un mod",
	sourcePlugin: "Vient d’un plugin",

	// ── Card detail labels ──────────────────────────────────
	eventsLabel: "Événements",
	commandLabel: "Commande",
	priorityLabel: "Priorité",
	timeoutLabel: "Délai maximal",
	pathLabel: "Chemin",

	// ── Card stats ──────────────────────────────────────────
	callCount_one: "{{count}} appel",
	callCount_other: "{{count}} appels",
	failedCount_one: "{{count}} échec",
	failedCount_other: "{{count}} échecs",
	avgLatency: "{{value}} en moyenne",

	// ── Missing requirements ────────────────────────────────
	missingOs: "Ne fonctionne pas sur ce système",
	missingBins: "Programme introuvable : {{bins}}",
	missingEnv: "Variable d’environnement non définie : {{vars}}",
	missingFiles: "Script introuvable : {{files}}",
	brokenReason: "Arrêté : {{reason}}",

	// ── Tabs ────────────────────────────────────────────────
	tabPreview: "Aperçu",
	tabSource: "Source",
	notSaved: "Modification non enregistrée",
	noDocumentation: "Ce hook n’a pas de documentation.",
	configHook: "Ce hook est déclaré dans <code>antre.toml</code> : modifiez-le dans ce fichier, puis relisez les hooks.",
	modHook: "Ce hook vient d’un mod : voir <link>Paramètres › Mods</link>.",
	pluginHook: "Ce hook vient d’un plugin Claude Code : voir <link>Paramètres › Mods</link>.",

	// ── Built-in card ───────────────────────────────────────
	viewSourceOnGitHub: "Voir la source sur GitHub",

	// ── Toasts ──────────────────────────────────────────────
	hookEnabled: "Hook « {{name}} » activé",
	hookDisabled: "Hook « {{name}} » désactivé",
	failedAction: "Impossible de modifier « {{name}} » : {{error}}",
	savedHook: "« {{name}} » enregistré",
	failedToSave: "Impossible d’enregistrer « {{name}} » : {{error}}",
	hooksReloaded: "Hooks relus",
	reloadFailed: "Impossible de relire les hooks : {{error}}",
	emptyTitle: "Aucun hook pour l’instant",
	emptyState:
		"Créez un fichier <code>HOOK.md</code> dans <code>.antre/hooks/my-hook/</code> ou <code>~/.antre/hooks/my-hook/</code> pour commencer.",
};
