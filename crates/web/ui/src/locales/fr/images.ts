// ── Images/Sandboxes page French strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Bacs à sable",
	cachedImages: "Images",
	noCachedImages: "Aucune image pour l’instant",
	noCachedImagesHint:
		"Antre en construit une au premier démarrage d’un bac à sable. Vous pouvez aussi construire la vôtre ci-dessous.",
	imagesFailed: "Impossible de charger les images : {{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "Supprimer toutes les images",
	pruning: "Suppression des images…",
	pruneFailed: "Impossible de supprimer les images : {{error}}",
	imagesMenu: "Plus d’actions sur les images",
	confirmPruneAll: "Supprimer toutes les images ?",
	confirmPruneAllText:
		"Les images des bacs à sable sont reconstruites quand l’un d’eux démarre, ce qui peut prendre quelques minutes. Les images que vous avez construites sont perdues. Celles du navigateur restent.",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "Image par défaut",
		description:
			"L’image des sessions et des projets qui n’en choisissent pas d’autre. Laissez vide pour utiliser celle d’Antre (ubuntu:25.10).",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "Supprimer l’image",
	confirmDeleteImage: "Supprimer l’image « {{name}} » ?",
	confirmDeleteImageText:
		"Il faudra la construire ou la télécharger de nouveau avant qu’un bac à sable puisse l’utiliser.",
	imageKind: {
		sandbox: "Bac à sable",
		browser: "Navigateur",
		tool: "Outil",
	},

	// ── Build section ──────────────────────────────────────
	build: {
		title: "Construire une image",
		imageNameLabel: "Nom de l’image",
		nameRequired: "Saisissez un nom pour l’image.",
		baseImageLabel: "Image de base",
		packagesLabel: "Paquets (un par ligne, ou séparés par des espaces)",
		buildButton: "Construire l’image",
		building: "Construction…",
		buildingImage: "Construction de l’image…",
		checkingPackages: "Vérification des paquets de l’image de base…",
		noPackages: "Saisissez au moins un paquet.",
		builtTag: "{{tag}} : image construite",
		output: "Sortie de la construction",
		allPresent: "{{base}} a déjà tous ces paquets : {{packages}}. Il n’y a pas d’image à construire.",
		partial: "{{base}} a déjà : {{present}}. Antre ajoute seulement : {{missing}}.",
		deleteFailed: "Impossible de supprimer {{name}} : {{error}}",
		cleanFailed: "Impossible de supprimer les conteneurs : {{error}}",
		restartFailed: "Impossible de redémarrer le moteur de conteneurs : {{error}}",
	},

	backends: {
		appleContainer: {
			name: "Apple Container (machine virtuelle)",
			installHint:
				"Sur macOS, chaque bac à sable tourne dans une machine virtuelle légère, qui démarre bien plus vite que Docker.",
		},
		daytona: {
			name: "Daytona (cloud)",
		},
		seatbelt: {
			name: "macOS Seatbelt (bac à sable du système)",
		},
		bubblewrap: {
			name: "Linux bubblewrap (bac à sable du système)",
			installHint:
				"Isolation légère, sans conteneur. Le système doit autoriser les espaces de noms utilisateur sans privilège.",
		},
		wsl: {
			name: "bubblewrap dans WSL 2 (bac à sable du système)",
			installHint:
				"Isolation légère, sans conteneur. Installez WSL 2, lancez <code>sudo apt install bubblewrap</code> dans la distribution, puis redémarrez Antre.",
		},
		appcontainer: {
			name: "Windows AppContainer (bac à sable du système)",
		},
		restrictedHost: {
			name: "Cette machine, avec des limites (sans isolation)",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"Il n’y a pas de moteur de conteneurs sur cette machine. Installez Apple Container (macOS 26 ou plus récent), qui isole mieux, ou Docker.",
		noRuntimeLinux:
			"Il n’y a pas de moteur de conteneurs sur cette machine. Installez Docker, ou vérifiez que systemd est disponible pour une isolation plus légère.",
		noRuntimeGeneric:
			"Il n’y a pas de moteur de conteneurs sur cette machine. Installez Docker pour utiliser les bacs à sable.",
		macosDockerTip:
			"Il isole mieux que Docker (macOS 26 ou plus récent), et Antre le préfère à Docker une fois installé.",
		linuxDockerTip:
			"Docker est un bon choix sous Linux. Antre peut aussi isoler les commandes avec systemd, plus léger.",
		restrictedHostTip:
			"Les commandes s’exécutent sur cette machine sans isolation : Antre efface seulement leurs variables d’environnement et limite les ressources qu’elles utilisent. Pour les isoler, installez Docker ou Apple Container.",
		wasmTip:
			"Les commandes s’exécutent dans WebAssembly et ne voient que leurs propres fichiers. Pour une isolation plus forte, installez Docker ou Apple Container.",
	},

	tabContainers: "Conteneurs et images",
	noRuntimeHint:
		"Il n’y a pas de moteur de conteneurs sur cette machine : les bacs à sable ne peuvent pas démarrer. Installez Docker, ou configurez Vercel ou Daytona dans leur onglet.",
	stopContainer: "Arrêter le conteneur",
	stopFailed: "Impossible d’arrêter {{name}} : {{error}}",
	deleteContainer: "Supprimer le conteneur",
	confirmDeleteContainer: "Supprimer le conteneur « {{name}} » ?",
	confirmDeleteRunning:
		"Il tourne : ce qu’il fait s’arrête tout de suite. Les fichiers écrits hors des dossiers qu’il partage avec cette machine sont perdus.",
	confirmDeleteStopped: "Les fichiers écrits hors des dossiers qu’il partage avec cette machine sont perdus.",
	diskContainers_one:
		"Sur cette machine : {{count}} conteneur, {{active}} en marche · {{size}} ({{reclaimable}} à libérer)",
	diskContainers_other:
		"Sur cette machine : {{count}} conteneurs, {{active}} en marche · {{size}} ({{reclaimable}} à libérer)",
	diskImages_one: "Sur cette machine : {{count}} image, {{active}} en cours d’utilisation · {{size}}",
	diskImages_other: "Sur cette machine : {{count}} images, {{active}} en cours d’utilisation · {{size}}",
	runningContainers: "Conteneurs",
	containerState: {
		running: "En marche",
		stopped: "Arrêté",
		exited: "Terminé",
		unknown: "Inconnu",
	},
	restartDaemon: "Redémarrer le moteur de conteneurs",
	restarting: "Redémarrage du moteur de conteneurs…",
	confirmRestart: "Redémarrer le moteur de conteneurs ?",
	confirmRestartText:
		"Tous ses conteneurs s’arrêtent, y compris les bacs à sable utilisés et les conteneurs d’autres programmes.",
	cleanStopped: "Supprimer les conteneurs arrêtés",
	confirmCleanStopped: "Supprimer les conteneurs arrêtés d’Antre ?",
	confirmCleanStoppedText:
		"Les fichiers écrits hors des dossiers qu’ils partagent avec cette machine sont perdus. Un nouveau conteneur démarre quand une session en a besoin.",
	containersMenu: "Plus d’actions sur les conteneurs",
	refresh: "Actualiser",
	cleaning: "Suppression des conteneurs…",
	cleanAll: "Supprimer tous les conteneurs",
	confirmCleanAll: "Supprimer tous les conteneurs d’Antre ?",
	confirmCleanAllText:
		"Ceux qui tournent sont d’abord arrêtés. Les fichiers écrits hors des dossiers qu’ils partagent avec cette machine sont perdus. Un nouveau conteneur démarre quand une session en a besoin.",
	noContainers: "Aucun conteneur pour l’instant",
	noContainersHint: "Il en apparaît un ici quand une session exécute une commande dans un bac à sable.",
	containersFailed: "Impossible de charger les conteneurs : {{error}}",
	availableBackends: "Moteur par défaut",
	availableBackendsHint: "Il exécute les commandes des bacs à sable, sauf si une session choisit un autre moteur.",
	activeDefault: "Par défaut",
	notInstalled: "Non installé : voir ci-dessous",
	runsHere: "Sur cette machine",
	runsInCloud: "Dans le cloud",
	automatic: "Automatique",
	automaticToday: "Automatique (aujourd’hui {{name}})",
	automaticHint: "Antre prend le meilleur moteur de cette machine.",
	backendSavedAutomatic: "Enregistré. Redémarrez Antre pour qu’il choisisse le moteur.",
	backendSaved: "Enregistré. Redémarrez Antre pour utiliser {{name}} par défaut.",
	backendsFailed: "Impossible de charger les moteurs",
	installBackend: "Installer {{name}}",
	installCommand: "Commande pour l’installer",
	loadingBackends: "Chargement des moteurs…",
	sharedHome: "Dossier personnel partagé",
	sharedHomeHint:
		"Quand il est activé, tous les bacs à sable utilisent le même dossier <code>/home/sandbox</code>, et ses fichiers sont gardés.",
	statusLabel: "État",
	sharedEnabled: "Activé",
	sharedDisabled: "Désactivé",
	enableSharedHome: "Activer le dossier personnel partagé",
	sharedLocation: "Emplacement du dossier",
	configuredPath: "Dossier",
	defaultPath: "Celui par défaut",
	sharedSaved: "Enregistré. Redémarrez Antre pour utiliser ce dossier.",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "Non configuré",
	remoteSaved: "{{name}} : réglages enregistrés. Redémarrez Antre pour l’utiliser.",
	vercelHint:
		"Chaque session a sa propre machine virtuelle chez Vercel. Elle démarre en quelques millisecondes et est supprimée ensuite.",
	vercelFromEnv: "•••••••• (de la variable VERCEL_TOKEN)",
	setInConfig: "•••••••• (déjà enregistré)",
	vercelToken: "Jeton Vercel",
	vercelTokenRequired: "Saisissez le jeton Vercel.",
	vercelEnvManaged:
		"Ce jeton vient de la variable d’environnement VERCEL_TOKEN. Retirez la variable pour saisir un jeton ici.",
	projectId: "ID du projet",
	projectIdRequired: "Saisissez l’ID du projet.",
	teamId: "ID de l’équipe (facultatif)",
	daytonaHint:
		"Des bacs à sable open source dans le cloud. Utilisez le service de Daytona, ou hébergez-le sur vos propres machines.",
	daytonaFromEnv: "•••••••• (de la variable DAYTONA_API_KEY)",
	daytonaKey: "Clé API Daytona",
	daytonaKeyRequired: "Saisissez la clé API Daytona.",
	daytonaEnvManaged:
		"Cette clé vient de la variable d’environnement DAYTONA_API_KEY. Retirez la variable pour saisir une clé ici.",
	daytonaUrl: "Adresse de l’API (par défaut : https://app.daytona.io/api)",
	appleContainerShort:
		"Apple Container ne sait pas construire d’images. Pour construire les vôtres, installez aussi Docker (ou OrbStack).",
};
