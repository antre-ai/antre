// ── Images/Sandboxes page Chinese (Simplified) strings ──────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "沙盒",
	cachedImages: "镜像",
	noCachedImages: "暂无镜像",
	noCachedImagesHint: "沙盒首次启动时，Antre 会构建一个镜像。你也可以在下方构建自己的镜像。",
	imagesFailed: "无法列出镜像：{{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "删除所有镜像",
	pruning: "正在删除镜像…",
	pruneFailed: "无法删除镜像：{{error}}",
	imagesMenu: "更多镜像操作",
	confirmPruneAll: "删除所有镜像？",
	confirmPruneAllText:
		"沙盒镜像会在下次启动沙盒时重新构建，可能需要几分钟。你构建的自定义镜像将会丢失。浏览器镜像会保留。",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "默认镜像",
		description: "用于新会话和项目的基础镜像，除非被覆盖。留空使用内置默认值 (ubuntu:25.10)。",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "删除镜像",
	confirmDeleteImage: "删除镜像“{{name}}”？",
	confirmDeleteImageText: "需要重新构建或下载后，沙盒才能再次使用它。",
	imageKind: {
		sandbox: "沙盒",
		browser: "浏览器",
		tool: "工具",
	},

	// ── Build section ──────────────────────────────────────
	build: {
		title: "构建自定义镜像",
		imageNameLabel: "镜像名称",
		baseImageLabel: "基础镜像",
		packagesLabel: "软件包（以空格或换行分隔）",
		buildButton: "构建",
		building: "构建中\u2026",
		buildingImage: "构建镜像中\u2026",
		checkingPackages: "检查基础镜像中的软件包\u2026",
		noPackages: "请指定至少一个软件包。",
		builtTag: "已构建：{{tag}}",
		output: "构建输出",
		allPresent: "所有请求的软件包已存在于 {{base}} 中：{{packages}}。无需构建镜像。",
		partial: "{{base}} 中已有：{{present}}。仅安装：{{missing}}。",
		deleteFailed: "无法删除 {{name}}：{{error}}",
		cleanFailed: "无法删除容器：{{error}}",
		restartFailed: "无法重启容器引擎：{{error}}",
	},

	backends: {
		appleContainer: {
			name: "Apple Container（虚拟机）",
			installHint: "在 macOS 上，每个沙盒都在轻量虚拟机中运行，启动速度远快于 Docker。",
		},
		daytona: {
			name: "Daytona（云端）",
		},
		seatbelt: {
			name: "macOS Seatbelt（系统沙盒）",
		},
		bubblewrap: {
			name: "Linux bubblewrap（系统沙盒）",
			installHint: "无需容器的轻量隔离。需要启用非特权用户命名空间。",
		},
		wsl: {
			name: "WSL 2 中的 bubblewrap（系统沙盒）",
			installHint:
				"无需容器的轻量隔离。请安装 WSL 2，在发行版中运行 <code>sudo apt install bubblewrap</code>，然后重启 Antre。",
		},
		appcontainer: {
			name: "Windows AppContainer（系统沙盒）",
		},
		restrictedHost: {
			name: "受限主机（无隔离）",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos: "未检测到容器运行时。安装 Apple Container（macOS 26+）以获得 VM 隔离沙盒，或安装 Docker 作为替代。",
		noRuntimeLinux: "未检测到容器运行时。安装 Docker 进行沙盒执行，或确保 systemd 可用以进行 cgroup 隔离。",
		noRuntimeGeneric: "未检测到容器运行时。安装 Docker 进行沙盒执行。",
		macosDockerTip: "它的隔离性强于 Docker（需 macOS 26 或更高版本），安装后 Antre 会优先使用它而非 Docker。",
		linuxDockerTip: "Docker 是 Linux 上的好选择。如需更轻量的隔离且无 Docker 开销，也支持 systemd cgroup 沙盒。",
		restrictedHostTip: "使用受限主机执行（环境变量清除、rlimits）。如需更强隔离，请安装 Docker 或 Apple Container。",
		wasmTip: "使用具有文件系统隔离的 WASM 沙盒。如需容器级隔离，请安装 Docker 或 Apple Container。",
	},

	tabContainers: "容器和镜像",
	noRuntimeHint:
		"未检测到本地容器运行时。请安装 Docker、配置远程后端（Vercel 或 Daytona），或部署到装有 Docker 的虚拟机上以启用沙盒。",
	stopContainer: "停止容器",
	stopFailed: "无法停止 {{name}}：{{error}}",
	deleteContainer: "删除容器",
	confirmDeleteContainer: "删除容器“{{name}}”？",
	confirmDeleteRunning: "它正在运行：其中的任务会立即停止。写在挂载目录之外的文件将会丢失。",
	confirmDeleteStopped: "写在挂载目录之外的文件将会丢失。",
	diskContainers_one: "本机：共 {{count}} 个容器，{{active}} 个运行中 · {{size}}（可回收 {{reclaimable}}）",
	diskContainers_other: "本机：共 {{count}} 个容器，{{active}} 个运行中 · {{size}}（可回收 {{reclaimable}}）",
	diskImages_one: "本机：共 {{count}} 个镜像，{{active}} 个使用中 · {{size}}",
	diskImages_other: "本机：共 {{count}} 个镜像，{{active}} 个使用中 · {{size}}",
	runningContainers: "容器",
	containerState: {
		running: "运行中",
		stopped: "已停止",
		exited: "已退出",
		unknown: "未知",
	},
	restartDaemon: "重启容器引擎",
	restarting: "正在重启容器引擎…",
	confirmRestart: "重启容器引擎？",
	confirmRestartText: "它的所有容器都会停止，包括正在使用的沙盒和其他程序的容器。",
	cleanStopped: "删除已停止的容器",
	confirmCleanStopped: "删除所有已停止的容器？",
	confirmCleanStoppedText: "此操作针对整台机器：其他程序已停止的容器及其中写入的文件也会一并删除。",
	containersMenu: "更多容器操作",
	refresh: "刷新",
	cleaning: "正在删除容器…",
	cleanAll: "删除所有容器",
	confirmCleanAll: "删除 Antre 的所有容器？",
	confirmCleanAllText: "运行中的容器会先停止。写在挂载目录之外的文件将会丢失。会话需要时会启动新的容器。",
	noContainers: "暂无容器",
	noContainersHint: "会话在沙盒中运行命令时，容器会显示在这里。",
	containersFailed: "无法列出容器：{{error}}",
	availableBackends: "默认后端",
	availableBackendsHint: "沙盒中的命令由它运行，除非会话在聊天中选择了其他后端。",
	activeDefault: "默认",
	notInstalled: "未安装，请参阅下方说明",
	runsHere: "在托管 Antre 的机器上",
	runsInCloud: "在云端",
	backendSaved: "已保存。重启 Antre 后将默认使用 {{name}}。",
	backendsFailed: "无法加载后端",
	installBackend: "安装 {{name}}",
	installCommand: "安装命令",
	loadingBackends: "正在加载后端……",
	sharedHome: "共享主目录",
	sharedHomeHint: "控制启用共享主目录模式时 <code>/home/sandbox</code> 的持久化位置。",
	statusLabel: "状态",
	sharedEnabled: "已启用",
	sharedDisabled: "已停用（{{mode}}）",
	enableSharedHome: "启用共享主目录",
	sharedLocation: "共享文件夹位置",
	configuredPath: "已配置路径",
	defaultPath: "默认",
	sharedSaved: "已保存。重启 Antre 以应用共享文件夹的更改。",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "未配置",
	remoteSaved: "{{name}} 配置已保存。重启 Antre 以生效。",
	vercelHint: "通过 Vercel API 提供 Firecracker 微虚拟机。每个会话都会获得一个毫秒级启动的临时隔离虚拟机。",
	vercelFromEnv: "••••••••（通过 VERCEL_TOKEN 环境变量设置）",
	setInConfig: "••••••••（已在配置中设置）",
	vercelToken: "Vercel 令牌（VERCEL_TOKEN）",
	vercelEnvManaged: "令牌由环境变量管理。从环境中移除 VERCEL_TOKEN 后可在此配置。",
	projectId: "项目 ID（必填）",
	teamId: "团队 ID（可选）",
	daytonaHint: "开源云沙盒。可自托管在你自己的基础设施上（Proxmox、裸机），也可使用托管的 Daytona 服务。",
	daytonaFromEnv: "••••••••（通过 DAYTONA_API_KEY 环境变量设置）",
	daytonaKey: "Daytona API 密钥（DAYTONA_API_KEY）",
	daytonaEnvManaged: "令牌由环境变量管理。从环境中移除 DAYTONA_API_KEY 后可在此配置。",
	daytonaUrl: "API URL（默认：https://app.daytona.io/api）",
	appleContainerShort:
		"Apple Container 提供虚拟机级隔离的执行，但不支持构建镜像。需要同时安装 Docker（或 OrbStack）来构建和缓存自定义镜像。",
};
