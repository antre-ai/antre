// ── Images/Sandboxes page English strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Sandboxes",
	cachedImages: "Images en cache",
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
		builtTag: "Construite : {{tag}}",
		output: "Sortie de la construction",
		allPresent: "Tous les paquets demandés sont déjà dans {{base}} : {{packages}}. Inutile de construire une image.",
		partial: "Déjà dans {{base}} : {{present}}. Installation uniquement de : {{missing}}.",
		deleteFailed: "Échec de la suppression de {{name}} : {{error}}",
		cleanFailed: "Échec du nettoyage des conteneurs : {{error}}",
		restartFailed: "Échec du redémarrage du démon : {{error}}",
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
			"Utilisation de la sandbox WASM avec isolation du système de fichiers. Pour une isolation conteneur, installez Docker ou Apple Container.",
	},

	tabContainers: "Conteneurs et images",
	noRuntimeHint:
		"Aucun moteur de conteneurs local détecté. Installez Docker, configurez un moteur distant (Vercel ou Daytona) ou déployez sur une VM avec Docker pour activer les sandboxes.",
	stopContainer: "Arrêter le conteneur",
	deleteContainer: "Supprimer le conteneur",
	diskContainers: "Conteneurs : {{total}} au total, {{active}} actifs · {{size}} ({{reclaimable}} récupérables)",
	diskImages: "Images : {{total}} au total, {{active}} actives · {{size}}",
	runningContainers: "Conteneurs en cours",
	containerState: {
		running: "en cours",
		stopped: "arrêté",
		exited: "terminé",
		unknown: "état inconnu",
	},
	restartDaemon: "Redémarrer le démon de conteneurs",
	cleanAllTitle: "Arrêter et supprimer tous les conteneurs",
	cleaning: "Nettoyage…",
	cleanAll: "Tout nettoyer",
	noContainers: "Aucun conteneur trouvé.",
	availableBackends: "Moteurs disponibles",
	availableBackendsHint:
		"Moteurs disponibles pour l’exécution en sandbox. Choisissez-en un par session dans la discussion, ou définissez une valeur par défaut ci-dessous.",
	activeDefault: "par défaut",
	notInstalled: "{{name}} n’est pas installé",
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
	daytonaUrl: "URL de l’API (par défaut : https://app.daytona.io/api)",
	appleContainerShort:
		"Apple Container isole l’exécution dans une VM mais ne sait pas construire d’images. Docker (ou OrbStack) est nécessaire en plus pour construire et mettre en cache des images personnalisées.",
};
