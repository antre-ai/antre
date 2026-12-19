// ── Images/Sandboxes page French strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Sandboxes",
	cachedImages: "Images",
	noCachedImages: "Aucune image pour l’instant",
	noCachedImagesHint:
		"Antre en construit une au premier démarrage d’une sandbox. Vous pouvez aussi construire la vôtre ci-dessous.",
	imagesFailed: "Impossible de lister les images : {{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "Supprimer toutes les images",
	pruning: "Suppression des images…",
	pruneFailed: "Impossible de supprimer les images : {{error}}",
	imagesMenu: "Plus d’actions sur les images",
	confirmPruneAll: "Supprimer toutes les images ?",
	confirmPruneAllText:
		"Celles des sandboxes sont reconstruites au prochain démarrage, ce qui peut prendre quelques minutes. Les images personnalisées que vous avez construites sont perdues. Celles du navigateur restent.",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "Image par défaut",
		description:
			"Image de base utilisée pour les nouvelles sessions et les nouveaux projets, sauf réglage contraire. Laissez vide pour utiliser l’image intégrée (ubuntu:25.10).",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "Supprimer l’image",
	confirmDeleteImage: "Supprimer l’image « {{name}} » ?",
	confirmDeleteImageText: "Il faudra la construire ou la télécharger à nouveau avant qu’une sandbox puisse l’utiliser.",
	imageKind: {
		sandbox: "sandbox",
		browser: "navigateur",
		tool: "outil",
	},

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
		builtTag: "Construite : {{tag}}",
		output: "Sortie de la construction",
		allPresent: "Tous les paquets demandés sont déjà dans {{base}} : {{packages}}. Inutile de construire une image.",
		partial: "Déjà dans {{base}} : {{present}}. Installation uniquement de : {{missing}}.",
		deleteFailed: "Impossible de supprimer {{name}} : {{error}}",
		cleanFailed: "Impossible de supprimer les conteneurs : {{error}}",
		restartFailed: "Impossible de redémarrer le moteur de conteneurs : {{error}}",
	},

	backends: {
		appleContainer: {
			name: "Apple Container (machine virtuelle)",
			installHint:
				"Sur macOS, chaque sandbox tourne dans une machine virtuelle légère, qui démarre bien plus vite que Docker.",
		},
		daytona: {
			name: "Daytona (cloud)",
		},
		seatbelt: {
			name: "macOS Seatbelt (sandbox du système)",
		},
		bubblewrap: {
			name: "Linux bubblewrap (sandbox du système)",
			installHint: "Isolation légère, sans conteneur. Nécessite les espaces de noms utilisateur non privilégiés.",
		},
		wsl: {
			name: "bubblewrap dans WSL 2 (sandbox du système)",
			installHint:
				"Isolation légère, sans conteneur. Installez WSL 2, lancez <code>sudo apt install bubblewrap</code> dans la distribution, puis redémarrez Antre.",
		},
		appcontainer: {
			name: "Windows AppContainer (sandbox du système)",
		},
		restrictedHost: {
			name: "Hôte restreint (sans isolation)",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"Aucun moteur de conteneurs détecté. Installez Apple Container (macOS 26+) pour une isolation par machine virtuelle, ou Docker à défaut.",
		noRuntimeLinux:
			"Aucun moteur de conteneurs détecté. Installez Docker pour l’exécution en sandbox, ou vérifiez que systemd est disponible pour l’isolation par cgroup.",
		noRuntimeGeneric: "Aucun moteur de conteneurs détecté. Installez Docker pour l’exécution en sandbox.",
		macosDockerTip:
			"Son isolation est plus forte que celle de Docker (macOS 26 ou plus récent), et Antre le préfère à Docker une fois installé.",
		linuxDockerTip:
			"Docker est un bon choix sous Linux. Pour une isolation plus légère, sans le coût de Docker, les sandboxes systemd par cgroup sont aussi prises en charge.",
		restrictedHostTip:
			"Exécution en hôte restreint (variables d’environnement effacées, rlimits). Pour une isolation plus forte, installez Docker ou Apple Container.",
		wasmTip:
			"Sandbox WASM avec isolation du système de fichiers. Pour une isolation par conteneur, installez Docker ou Apple Container.",
	},

	tabContainers: "Conteneurs et images",
	noRuntimeHint:
		"Aucun moteur de conteneurs local détecté. Installez Docker, configurez un moteur distant (Vercel ou Daytona) ou déployez sur une VM avec Docker pour activer les sandboxes.",
	stopContainer: "Arrêter le conteneur",
	stopFailed: "Impossible d’arrêter {{name}} : {{error}}",
	deleteContainer: "Supprimer le conteneur",
	confirmDeleteContainer: "Supprimer le conteneur « {{name}} » ?",
	confirmDeleteRunning:
		"Il est en cours : ce qu’il fait s’arrête tout de suite. Les fichiers écrits hors de ses dossiers montés sont perdus.",
	confirmDeleteStopped: "Les fichiers écrits hors de ses dossiers montés sont perdus.",
	diskContainers_one:
		"Sur cette machine : {{count}} conteneur, {{active}} en cours · {{size}} ({{reclaimable}} à récupérer)",
	diskContainers_other:
		"Sur cette machine : {{count}} conteneurs, {{active}} en cours · {{size}} ({{reclaimable}} à récupérer)",
	diskImages_one: "Sur cette machine : {{count}} image, {{active}} en cours d’utilisation · {{size}}",
	diskImages_other: "Sur cette machine : {{count}} images, {{active}} en cours d’utilisation · {{size}}",
	runningContainers: "Conteneurs",
	containerState: {
		running: "en cours",
		stopped: "arrêté",
		exited: "terminé",
		unknown: "état inconnu",
	},
	restartDaemon: "Redémarrer le moteur de conteneurs",
	restarting: "Redémarrage du moteur de conteneurs…",
	confirmRestart: "Redémarrer le moteur de conteneurs ?",
	confirmRestartText:
		"Tous ses conteneurs s’arrêtent, y compris les sandboxes en cours d’utilisation et ceux d’autres programmes.",
	cleanStopped: "Supprimer les conteneurs arrêtés",
	confirmCleanStopped: "Supprimer tous les conteneurs arrêtés ?",
	confirmCleanStoppedText:
		"Cela vaut pour toute la machine : les conteneurs arrêtés d’autres programmes sont supprimés aussi, avec les fichiers écrits dedans.",
	containersMenu: "Plus d’actions sur les conteneurs",
	refresh: "Actualiser",
	cleaning: "Suppression des conteneurs…",
	cleanAll: "Supprimer tous les conteneurs",
	confirmCleanAll: "Supprimer tous les conteneurs d’Antre ?",
	confirmCleanAllText:
		"Ceux qui tournent sont d’abord arrêtés. Les fichiers écrits hors de leurs dossiers montés sont perdus. Un nouveau conteneur démarre quand une session en a besoin.",
	noContainers: "Aucun conteneur pour l’instant",
	noContainersHint: "Il en apparaît un ici quand une session lance une commande dans une sandbox.",
	containersFailed: "Impossible de lister les conteneurs : {{error}}",
	availableBackends: "Moteur par défaut",
	availableBackendsHint:
		"Ce qui exécute les commandes d’une sandbox, sauf si une session en choisit un autre dans la discussion.",
	activeDefault: "par défaut",
	notInstalled: "Non installé, voir ci-dessous",
	runsHere: "Sur la machine qui héberge Antre",
	runsInCloud: "Dans le cloud",
	backendSaved: "Enregistré. Redémarrez Antre pour utiliser {{name}} par défaut.",
	backendsFailed: "Impossible de charger les moteurs",
	installBackend: "Installer {{name}}",
	installCommand: "Commande d’installation",
	loadingBackends: "Chargement des moteurs…",
	sharedHome: "Dossier personnel partagé",
	sharedHomeHint:
		"Emplacement où <code>/home/sandbox</code> est conservé quand le dossier personnel partagé est activé.",
	statusLabel: "État",
	sharedEnabled: "activé",
	sharedDisabled: "désactivé ({{mode}})",
	enableSharedHome: "Activer le dossier personnel partagé",
	sharedLocation: "Emplacement du dossier partagé",
	configuredPath: "Chemin configuré",
	defaultPath: "par défaut",
	sharedSaved: "Enregistré. Redémarrez Antre pour appliquer les changements du dossier partagé.",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "non configuré",
	remoteSaved: "Configuration de {{name}} enregistrée. Redémarrez Antre pour l’appliquer.",
	vercelHint:
		"MicroVM Firecracker via l’API Vercel. Chaque session obtient une VM isolée éphémère qui démarre en quelques millisecondes.",
	vercelFromEnv: "•••••••• (défini par la variable VERCEL_TOKEN)",
	setInConfig: "•••••••• (défini dans la configuration)",
	vercelToken: "Jeton Vercel (VERCEL_TOKEN)",
	vercelEnvManaged:
		"Jeton géré par une variable d’environnement. Retirez VERCEL_TOKEN de l’environnement pour le configurer ici.",
	projectId: "ID du projet (obligatoire)",
	teamId: "ID de l’équipe (facultatif)",
	daytonaHint:
		"Sandboxes cloud open source. Hébergeables sur votre propre infrastructure (Proxmox, serveur nu) ou via le service géré Daytona.",
	daytonaFromEnv: "•••••••• (défini par la variable DAYTONA_API_KEY)",
	daytonaKey: "Clé API Daytona (DAYTONA_API_KEY)",
	daytonaEnvManaged:
		"Jeton géré par une variable d’environnement. Retirez DAYTONA_API_KEY de l’environnement pour le configurer ici.",
	daytonaUrl: "URL de l’API (par défaut : https://app.daytona.io/api)",
	appleContainerShort:
		"Apple Container isole l’exécution dans une VM mais ne sait pas construire d’images. Docker (ou OrbStack) est nécessaire en plus pour construire et mettre en cache des images personnalisées.",
};
