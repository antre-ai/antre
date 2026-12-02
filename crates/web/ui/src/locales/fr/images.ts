// ── Images/Sandboxes page English strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Sandboxes",
	description:
		"Images de conteneur mises en cache par antre pour la sandbox. Vous pouvez supprimer une image ou tout nettoyer, et construire des images personnalisées à partir d’une base avec des paquets apt.",
	appleContainerNote:
		"Apple Container isole l’exécution dans une VM mais ne sait pas construire d’images. Docker (ou OrbStack) est nécessaire en plus pour construire et mettre en cache des images personnalisées. Les commandes isolées passent par Apple Container ; les constructions d’images par Docker.",
	sandboxDisabledHint:
		"Les sandboxes sont désactivées sur les déploiements cloud sans moteur de conteneurs. Installez antre sur une VM avec Docker ou Apple Container pour en profiter.",
	noCachedImages: "Aucune image en cache.",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "Tout nettoyer",
	pruning: "Nettoyage…",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "Image par défaut",
		description:
			"Image de base utilisée pour les nouvelles sessions et les nouveaux projets, sauf réglage contraire. Laissez vide pour utiliser l’image intégrée (ubuntu:25.10).",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "Supprimer l’image",

	// ── Build section ──────────────────────────────────────
	build: {
		title: "Construire une image personnalisée",
		imageNameLabel: "Nom de l’image",
		baseImageLabel: "Image de base",
		packagesLabel: "Paquets (séparés par des espaces ou des retours à la ligne)",
		buildButton: "Construire",
		building: "Construction…",
		buildingImage: "Construction de l’image…",
		checkingPackages: "Vérification des paquets dans l’image de base…",
		noPackages: "Indiquez au moins un paquet.",
		builtTag: "Construite : {{tag}}",
		errorPrefix: "Erreur : {{message}}",
		allPresent: "Tous les paquets demandés sont déjà dans {{base}} : {{packages}}. Inutile de construire une image.",
		alreadyInBase: "Déjà dans {{base}} : {{present}}. Installation de : {{missing}}.",
	},

	// ── Backend labels ─────────────────────────────────────
	backend: {
		appleContainer: "Apple Container (isolé par VM)",
		docker: "Docker",
		cgroup: "cgroup (systemd-run)",
		restrictedHost: "Hôte restreint (env + rlimits)",
		wasm: "Wasmtime (isolé par WASM)",
		none: "Aucun (exécution sur l'hôte)",
		containerBackendLabel: "Backend de conteneur :",
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"Aucun runtime de conteneur détecté. Installez Apple Container (macOS 26+) pour une isolation par VM, ou installez Docker comme alternative.",
		noRuntimeLinux:
			"Aucun runtime de conteneur détecté. Installez Docker pour l'exécution en sandbox, ou assurez-vous que systemd est disponible pour l'isolation cgroup.",
		noRuntimeGeneric: "Aucun runtime de conteneur détecté. Installez Docker pour l'exécution en sandbox.",
		macosDockerTip:
			"Apple Container offre une isolation VM plus forte sur macOS 26+. Installez-le pour une utilisation automatique (antre le préfère à Docker). Exécutez : brew install container",
		linuxDockerTip:
			"Docker est un bon choix sous Linux. Pour une isolation plus légère sans la surcharge de Docker, le sandboxing cgroup systemd est également supporté.",
		restrictedHostTip:
			"Exécution en hôte restreint (nettoyage d'environnement, rlimits). Pour une isolation plus forte, installez Docker ou Apple Container.",
		wasmTip:
			"Utilisation du bac à sable WASM avec isolation du système de fichiers. Pour une isolation conteneur, installez Docker ou Apple Container.",
	},

	// ── Backends mémoire ────────────────────────────────────
	zvec: "Zvec (vecteurs rapides)",

	// ── Alert labels ───────────────────────────────────────
	alertWarning: "Attention : ",
	alertTip: "Astuce : ",
};
