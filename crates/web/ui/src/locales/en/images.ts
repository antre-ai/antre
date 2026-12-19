// ── Images/Sandboxes page English strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Sandboxes",
	cachedImages: "Images",
	noCachedImages: "No images yet",
	noCachedImagesHint: "Antre builds one the first time a sandbox starts. You can also build your own below.",
	imagesFailed: "Could not list the images: {{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "Delete all images",
	pruning: "Deleting the images…",
	pruneFailed: "Could not delete the images: {{error}}",
	imagesMenu: "More actions on images",
	confirmPruneAll: "Delete all images?",
	confirmPruneAllText:
		"Those of sandboxes are built again when one starts, which can take a few minutes. The custom images you built are lost. Browser images stay.",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "Default image",
		description:
			"Base image used for new sessions and projects unless overridden. Leave empty to use the built-in default (ubuntu:25.10).",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "Delete image",
	confirmDeleteImage: "Delete the image “{{name}}”?",
	confirmDeleteImageText: "It has to be built or downloaded again before a sandbox can use it.",
	imageKind: {
		sandbox: "sandbox",
		browser: "browser",
		tool: "tool",
	},

	// ── Build section ──────────────────────────────────────
	build: {
		title: "Build custom image",
		imageNameLabel: "Image name",
		baseImageLabel: "Base image",
		packagesLabel: "Packages (space or newline separated)",
		buildButton: "Build",
		building: "Building\u2026",
		buildingImage: "Building image\u2026",
		checkingPackages: "Checking packages in base image\u2026",
		noPackages: "Please specify at least one package.",
		builtTag: "Built: {{tag}}",
		output: "Output of the build",
		allPresent: "All requested packages are already present in {{base}}: {{packages}}. No image build needed.",
		partial: "Already in {{base}}: {{present}}. Only installing: {{missing}}.",
		deleteFailed: "Could not delete {{name}}: {{error}}",
		cleanFailed: "Could not delete the containers: {{error}}",
		restartFailed: "Could not restart the container engine: {{error}}",
	},

	backends: {
		appleContainer: {
			name: "Apple Container (virtual machine)",
			installHint: "On macOS, each sandbox runs in a light virtual machine, which starts much faster than Docker.",
		},
		daytona: {
			name: "Daytona (cloud)",
		},
		seatbelt: {
			name: "macOS Seatbelt (system sandbox)",
		},
		bubblewrap: {
			name: "Linux bubblewrap (system sandbox)",
			installHint: "Light isolation without containers. It needs unprivileged user namespaces.",
		},
		wsl: {
			name: "bubblewrap in WSL 2 (system sandbox)",
			installHint:
				"Light isolation without containers. Install WSL 2, run <code>sudo apt install bubblewrap</code> in the distribution, then restart Antre.",
		},
		appcontainer: {
			name: "Windows AppContainer (system sandbox)",
		},
		restrictedHost: {
			name: "Restricted host (no isolation)",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"No container runtime detected. Install Apple Container (macOS 26+) for VM-isolated sandboxing, or install Docker as an alternative.",
		noRuntimeLinux:
			"No container runtime detected. Install Docker for sandboxed execution, or ensure systemd is available for cgroup isolation.",
		noRuntimeGeneric: "No container runtime detected. Install Docker for sandboxed execution.",
		macosDockerTip:
			"Its isolation is stronger than Docker’s (macOS 26 or later), and Antre prefers it to Docker once it is installed.",
		linuxDockerTip:
			"Docker is a good choice on Linux. For lighter-weight isolation without Docker overhead, systemd cgroup sandboxing is also supported.",
		restrictedHostTip:
			"Using restricted host execution (env clearing, rlimits). For stronger isolation, install Docker or Apple Container.",
		wasmTip:
			"Using WASM sandbox with filesystem isolation. For container-level isolation, install Docker or Apple Container.",
	},

	tabContainers: "Containers & images",
	noRuntimeHint:
		"No local container runtime detected. Install Docker, configure a remote backend (Vercel or Daytona), or deploy on a VM with Docker to enable sandboxes.",
	stopContainer: "Stop container",
	stopFailed: "Could not stop {{name}}: {{error}}",
	deleteContainer: "Delete container",
	confirmDeleteContainer: "Delete the container “{{name}}”?",
	confirmDeleteRunning: "It is running: what it does stops now. Files written outside its mounted folders are lost.",
	confirmDeleteStopped: "Files written outside its mounted folders are lost.",
	diskContainers_one:
		"On this machine: {{count}} container, {{active}} running · {{size}} ({{reclaimable}} reclaimable)",
	diskContainers_other:
		"On this machine: {{count}} containers, {{active}} running · {{size}} ({{reclaimable}} reclaimable)",
	diskImages_one: "On this machine: {{count}} image, {{active}} in use · {{size}}",
	diskImages_other: "On this machine: {{count}} images, {{active}} in use · {{size}}",
	runningContainers: "Containers",
	containerState: {
		running: "running",
		stopped: "stopped",
		exited: "exited",
		unknown: "unknown",
	},
	restartDaemon: "Restart the container engine",
	restarting: "Restarting the container engine…",
	confirmRestart: "Restart the container engine?",
	confirmRestartText: "All its containers stop, including the sandboxes in use and those of other programs.",
	cleanStopped: "Delete stopped containers",
	confirmCleanStopped: "Delete all stopped containers?",
	confirmCleanStoppedText:
		"This is for the whole machine: the stopped containers of other programs are deleted too, with the files written in them.",
	containersMenu: "More actions on containers",
	refresh: "Refresh",
	cleaning: "Deleting the containers…",
	cleanAll: "Delete all containers",
	confirmCleanAll: "Delete all containers of Antre?",
	confirmCleanAllText:
		"Those that run are stopped first. Files written outside their mounted folders are lost. A new container starts when a session needs one.",
	noContainers: "No containers yet",
	noContainersHint: "One appears here when a session runs a command in a sandbox.",
	containersFailed: "Could not list the containers: {{error}}",
	availableBackends: "Default backend",
	availableBackendsHint: "What runs the commands of a sandbox, unless a session picks another one in the chat.",
	activeDefault: "default",
	notInstalled: "Not installed, see below",
	runsHere: "On the machine that hosts Antre",
	runsInCloud: "In the cloud",
	backendSaved: "Saved. Restart Antre to use {{name}} by default.",
	backendsFailed: "Could not load the backends",
	installBackend: "Install {{name}}",
	installCommand: "Install command",
	loadingBackends: "Loading backends…",
	sharedHome: "Shared home folder",
	sharedHomeHint: "Controls where <code>/home/sandbox</code> is persisted when shared home mode is enabled.",
	statusLabel: "Status",
	sharedEnabled: "enabled",
	sharedDisabled: "disabled ({{mode}})",
	enableSharedHome: "Enable shared home folder",
	sharedLocation: "Shared folder location",
	configuredPath: "Configured path",
	defaultPath: "default",
	sharedSaved: "Saved. Restart Antre to apply shared folder changes.",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "not configured",
	remoteSaved: "{{name}} configuration saved. Restart Antre to apply.",
	vercelHint:
		"Firecracker microVMs via the Vercel API. Each session gets an ephemeral isolated VM with millisecond boot times.",
	vercelFromEnv: "•••••••• (set via VERCEL_TOKEN env var)",
	setInConfig: "•••••••• (set in config)",
	vercelToken: "Vercel token (VERCEL_TOKEN)",
	vercelEnvManaged:
		"Token managed by an environment variable. Remove VERCEL_TOKEN from the environment to configure it here.",
	projectId: "Project ID (required)",
	teamId: "Team ID (optional)",
	daytonaHint:
		"Open-source cloud sandboxes. Self-hostable on your own infrastructure (Proxmox, bare-metal) or use the managed Daytona service.",
	daytonaFromEnv: "•••••••• (set via DAYTONA_API_KEY env var)",
	daytonaKey: "Daytona API key (DAYTONA_API_KEY)",
	daytonaEnvManaged:
		"Token managed by an environment variable. Remove DAYTONA_API_KEY from the environment to configure it here.",
	daytonaUrl: "API URL (default: https://app.daytona.io/api)",
	appleContainerShort:
		"Apple Container provides VM-isolated execution but does not support building images. Docker (or OrbStack) is required alongside Apple Container to build and cache custom images.",
};
