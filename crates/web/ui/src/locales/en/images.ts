// ── Images/Sandboxes page English strings ────────────────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "Sandboxes",
	description:
		"Container images cached by antre for sandbox execution. You can delete individual images or prune all. Build custom images from a base with apt packages.",
	appleContainerNote:
		"Apple Container provides VM-isolated execution but does not support building images. Docker (or OrbStack) is required alongside Apple Container to build and cache custom images. Sandboxed commands run via Apple Container; image builds use Docker.",
	sandboxDisabledHint:
		"Sandboxes are disabled on cloud deploys without a container runtime. Install on a VM with Docker or Apple Container to enable this feature.",
	noCachedImages: "No cached images.",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "Prune all",
	pruning: "Pruning\u2026",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "Default image",
		description:
			"Base image used for new sessions and projects unless overridden. Leave empty to use the built-in default (ubuntu:25.10).",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "Delete image",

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
		errorPrefix: "Error: {{message}}",
		allPresent: "All requested packages are already present in {{base}}: {{packages}}. No image build needed.",
		alreadyInBase: "Already in {{base}}: {{present}}. Only installing: {{missing}}.",
		partial: "Already in {{base}}: {{present}}. Only installing: {{missing}}.",
		deleteFailed: "Failed to delete {{name}}: {{error}}",
		cleanFailed: "Failed to clean containers: {{error}}",
		restartFailed: "Failed to restart the daemon: {{error}}",
	},

	// ── Backend labels ─────────────────────────────────────
	backend: {
		appleContainer: "Apple Container (VM-isolated)",
		docker: "Docker",
		cgroup: "cgroup (systemd-run)",
		restrictedHost: "Restricted Host (env + rlimits)",
		wasm: "Wasmtime (WASM-isolated)",
		none: "None (host execution)",
		containerBackendLabel: "Container backend:",
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"No container runtime detected. Install Apple Container (macOS 26+) for VM-isolated sandboxing, or install Docker as an alternative.",
		noRuntimeLinux:
			"No container runtime detected. Install Docker for sandboxed execution, or ensure systemd is available for cgroup isolation.",
		noRuntimeGeneric: "No container runtime detected. Install Docker for sandboxed execution.",
		macosDockerTip:
			"Apple Container provides stronger VM-level isolation on macOS 26+. Install it for automatic use (antre prefers it over Docker). Run: brew install container",
		linuxDockerTip:
			"Docker is a good choice on Linux. For lighter-weight isolation without Docker overhead, systemd cgroup sandboxing is also supported.",
		restrictedHostTip:
			"Using restricted host execution (env clearing, rlimits). For stronger isolation, install Docker or Apple Container.",
		wasmTip:
			"Using WASM sandbox with filesystem isolation. For container-level isolation, install Docker or Apple Container.",
	},

	// ── Memory backends ─────────────────────────────────────
	zvec: "Zvec (fast vector)",

	// ── Alert labels ───────────────────────────────────────
	alertWarning: "Warning: ",
	alertTip: "Tip: ",
	tabContainers: "Containers & images",
	noRuntimeHint:
		"No local container runtime detected. Install Docker, configure a remote backend (Vercel or Daytona), or deploy on a VM with Docker to enable sandboxes.",
	stopContainer: "Stop container",
	deleteContainer: "Delete container",
	diskContainers: "Containers: {{total}} total, {{active}} active · {{size}} ({{reclaimable}} reclaimable)",
	diskImages: "Images: {{total}} total, {{active}} active · {{size}}",
	runningContainers: "Running containers",
	restartDaemon: "Restart container daemon",
	cleanAllTitle: "Stop and remove all containers",
	cleaning: "Cleaning…",
	cleanAll: "Clean all",
	noContainers: "No containers found.",
	availableBackends: "Available backends",
	availableBackendsHint:
		"Backends available for sandbox execution. Select one per session in the chat panel, or set a default below.",
	activeDefault: "Active default backend",
	setDefault: "Set {{name}} as default",
	notInstalled: "{{name}} is not installed",
	defaultTag: "(default)",
	installTag: "(install)",
	loadingBackends: "Loading backends…",
	recommendedLabel: "Recommended:",
	sharedHome: "Shared home folder",
	sharedHomeHint: "Controls where <code>/home/sandbox</code> is persisted when shared home mode is enabled.",
	statusLabel: "Status:",
	sharedEnabled: "enabled",
	sharedDisabled: "disabled ({{mode}})",
	enableSharedHome: "Enable shared home folder",
	sharedLocation: "Shared folder location",
	configuredPath: "Configured path:",
	defaultPath: "default",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "not configured",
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
