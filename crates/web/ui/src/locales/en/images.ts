// ── Images/Sandboxes page English strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Sandboxes",
	cachedImages: "Images",
	noCachedImages: "No images yet",
	noCachedImagesHint: "Antre builds one the first time a sandbox starts. You can also build your own below.",
	imagesFailed: "Could not load the images: {{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "Delete all the images",
	pruning: "Deleting the images…",
	pruneFailed: "Could not delete the images: {{error}}",
	imagesMenu: "More actions on the images",
	confirmPruneAll: "Delete all the images?",
	confirmPruneAllText:
		"The images of the sandboxes are built again when one starts, which can take a few minutes. The images that you built are lost. The images of the browser stay.",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "Default image",
		description:
			"The image of the sessions and projects that do not choose another one. Leave empty to use the one of Antre (ubuntu:25.10).",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "Delete the image",
	confirmDeleteImage: "Delete the image “{{name}}”?",
	confirmDeleteImageText: "You will have to build it or download it again before a sandbox can use it.",
	imageKind: {
		sandbox: "Sandbox",
		browser: "Browser",
		tool: "Tool",
	},

	// ── Build section ──────────────────────────────────────
	build: {
		title: "Build an image",
		imageNameLabel: "Name of the image",
		nameRequired: "Enter a name for the image.",
		baseImageLabel: "Base image",
		packagesLabel: "Packages (one per line, or separated by spaces)",
		buildButton: "Build the image",
		building: "Building\u2026",
		buildingImage: "Building the image…",
		checkingPackages: "Checking the packages of the base image…",
		noPackages: "Enter at least one package.",
		builtTag: "{{tag}}: image built",
		output: "Output of the build",
		allPresent: "{{base}} already has all these packages: {{packages}}. There is no image to build.",
		partial: "{{base}} already has: {{present}}. Antre only adds: {{missing}}.",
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
			installHint: "Light isolation without containers. The system must allow unprivileged user namespaces.",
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
			name: "This machine, with limits (no isolation)",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"There is no container engine on this machine. Install Apple Container (macOS 26 or later), which isolates better, or Docker.",
		noRuntimeLinux:
			"There is no container engine on this machine. Install Docker, or make sure that systemd is available for a lighter isolation.",
		noRuntimeGeneric: "There is no container engine on this machine. Install Docker to use the sandboxes.",
		macosDockerTip:
			"It isolates better than Docker (macOS 26 or later), and Antre prefers it to Docker once it is installed.",
		linuxDockerTip:
			"Docker is a good choice on Linux. Antre can also isolate the commands with systemd, which is lighter.",
		restrictedHostTip:
			"The commands run on this machine without isolation: Antre only clears their environment variables and limits the resources they use. To isolate them, install Docker or Apple Container.",
		wasmTip:
			"The commands run in WebAssembly and only see their own files. For a stronger isolation, install Docker or Apple Container.",
	},

	tabContainers: "Containers and images",
	noRuntimeHint:
		"There is no container engine on this machine, so the sandboxes cannot start. Install Docker, or set up Vercel or Daytona in their tab.",
	stopContainer: "Stop the container",
	stopFailed: "Could not stop {{name}}: {{error}}",
	deleteContainer: "Delete the container",
	confirmDeleteContainer: "Delete the container “{{name}}”?",
	confirmDeleteRunning:
		"It is running: what it does stops now. The files written outside the folders that it shares with this machine are lost.",
	confirmDeleteStopped: "The files written outside the folders that it shares with this machine are lost.",
	diskContainers_one:
		"On this machine: {{count}} container, {{active}} running · {{size}} ({{reclaimable}} can be freed)",
	diskContainers_other:
		"On this machine: {{count}} containers, {{active}} running · {{size}} ({{reclaimable}} can be freed)",
	diskImages_one: "On this machine: {{count}} image, {{active}} in use · {{size}}",
	diskImages_other: "On this machine: {{count}} images, {{active}} in use · {{size}}",
	runningContainers: "Containers",
	containerState: {
		running: "Running",
		stopped: "Stopped",
		exited: "Ended",
		unknown: "Unknown",
	},
	restartDaemon: "Restart the container engine",
	restarting: "Restarting the container engine…",
	confirmRestart: "Restart the container engine?",
	confirmRestartText: "All its containers stop, including the sandboxes in use and the containers of other programs.",
	cleanStopped: "Delete the stopped containers",
	confirmCleanStopped: "Delete the stopped containers of Antre?",
	confirmCleanStoppedText:
		"The files written outside the folders that they share with this machine are lost. A new container starts when a session needs one.",
	containersMenu: "More actions on the containers",
	refresh: "Refresh",
	cleaning: "Deleting the containers…",
	cleanAll: "Delete all the containers",
	confirmCleanAll: "Delete all the containers of Antre?",
	confirmCleanAllText:
		"Those that run are stopped first. The files written outside the folders that they share with this machine are lost. A new container starts when a session needs one.",
	noContainers: "No containers yet",
	noContainersHint: "One appears here when a session runs a command in a sandbox.",
	containersFailed: "Could not load the containers: {{error}}",
	availableBackends: "Default backend",
	availableBackendsHint: "It runs the commands of the sandboxes, unless a session chooses another backend.",
	activeDefault: "Default",
	notInstalled: "Not installed: see below",
	runsHere: "On this machine",
	runsInCloud: "In the cloud",
	automatic: "Automatic",
	automaticToday: "Automatic ({{name}} today)",
	automaticHint: "Antre takes the best one this machine has.",
	backendSavedAutomatic: "Saved. Restart Antre to let it choose the backend.",
	backendSaved: "Saved. Restart Antre to use {{name}} by default.",
	backendsFailed: "Could not load the backends",
	installBackend: "Install {{name}}",
	installCommand: "Command to install it",
	loadingBackends: "Loading the backends…",
	sharedHome: "Shared home folder",
	sharedHomeHint:
		"When it is enabled, all the sandboxes use the same <code>/home/sandbox</code> folder, and its files are kept.",
	statusLabel: "Status",
	sharedEnabled: "Enabled",
	sharedDisabled: "Disabled",
	enableSharedHome: "Enable the shared home folder",
	sharedLocation: "Location of the folder",
	configuredPath: "Folder",
	defaultPath: "The default one",
	sharedSaved: "Saved. Restart Antre to use this folder.",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "Not configured",
	remoteSaved: "{{name}}: settings saved. Restart Antre to use it.",
	vercelHint:
		"Each session gets its own virtual machine at Vercel. It starts in a few milliseconds and is deleted afterwards.",
	vercelFromEnv: "•••••••• (from the variable VERCEL_TOKEN)",
	setInConfig: "•••••••• (already saved)",
	vercelToken: "Vercel token",
	vercelTokenRequired: "Enter the Vercel token.",
	vercelEnvManaged:
		"This token comes from the environment variable VERCEL_TOKEN. Remove the variable to enter a token here.",
	projectId: "Project ID",
	projectIdRequired: "Enter the ID of the project.",
	teamId: "Team ID (optional)",
	daytonaHint: "Open-source sandboxes in the cloud. Use the service of Daytona, or host it on your own machines.",
	daytonaFromEnv: "•••••••• (from the variable DAYTONA_API_KEY)",
	daytonaKey: "Daytona API key",
	daytonaKeyRequired: "Enter the Daytona API key.",
	daytonaEnvManaged:
		"This key comes from the environment variable DAYTONA_API_KEY. Remove the variable to enter a key here.",
	daytonaUrl: "Address of the API (default: https://app.daytona.io/api)",
	appleContainerShort: "Apple Container cannot build images. To build your own, also install Docker (or OrbStack).",
};
