// ── Images/Sandboxes page Chinese (Simplified) strings ──────

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "沙盒",
	cachedImages: "缓存的镜像",
	noCachedImages: "没有缓存的镜像。",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "清理全部",
	pruning: "清理中\u2026",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "默认镜像",
		description: "用于新会话和项目的基础镜像，除非被覆盖。留空使用内置默认值 (ubuntu:25.10)。",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "删除镜像",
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
		deleteFailed: "删除 {{name}} 失败：{{error}}",
		cleanFailed: "清理容器失败：{{error}}",
		restartFailed: "重启守护进程失败：{{error}}",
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
		macosDockerTip:
			"Apple Container 在 macOS 26+ 上提供更强的 VM 级隔离。安装后会自动使用（antre 优先选择它而非 Docker）。运行：brew install container",
		linuxDockerTip: "Docker 是 Linux 上的好选择。如需更轻量的隔离且无 Docker 开销，也支持 systemd cgroup 沙盒。",
		restrictedHostTip: "使用受限主机执行（环境变量清除、rlimits）。如需更强隔离，请安装 Docker 或 Apple Container。",
		wasmTip: "使用具有文件系统隔离的 WASM 沙盒。如需容器级隔离，请安装 Docker 或 Apple Container。",
	},

	tabContainers: "容器和镜像",
	noRuntimeHint:
		"未检测到本地容器运行时。请安装 Docker、配置远程后端（Vercel 或 Daytona），或部署到装有 Docker 的虚拟机上以启用沙箱。",
	stopContainer: "停止容器",
	deleteContainer: "删除容器",
	diskContainers: "容器：共 {{total}} 个，{{active}} 个活动 · {{size}}（可回收 {{reclaimable}}）",
	diskImages: "镜像：共 {{total}} 个，{{active}} 个活动 · {{size}}",
	runningContainers: "运行中的容器",
	containerState: {
		running: "运行中",
		stopped: "已停止",
		exited: "已退出",
		unknown: "未知",
	},
	restartDaemon: "重启容器守护进程",
	cleanAllTitle: "停止并移除所有容器",
	cleaning: "正在清理……",
	cleanAll: "全部清理",
	noContainers: "未找到容器。",
	availableBackends: "可用后端",
	availableBackendsHint: "可用于沙箱执行的后端。可在聊天面板中为每个会话选择，或在下方设置默认值。",
	activeDefault: "默认",
	notInstalled: "{{name}} 未安装",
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
	daytonaHint: "开源云沙箱。可自托管在你自己的基础设施上（Proxmox、裸机），也可使用托管的 Daytona 服务。",
	daytonaFromEnv: "••••••••（通过 DAYTONA_API_KEY 环境变量设置）",
	daytonaKey: "Daytona API 密钥（DAYTONA_API_KEY）",
	daytonaEnvManaged: "令牌由环境变量管理。从环境中移除 DAYTONA_API_KEY 后可在此配置。",
	daytonaUrl: "API URL（默认：https://app.daytona.io/api）",
	appleContainerShort:
		"Apple Container 提供虚拟机级隔离的执行，但不支持构建镜像。需要同时安装 Docker（或 OrbStack）来构建和缓存自定义镜像。",
};
