// ── Images/Sandboxes page Traditional Chinese (Taiwan) strings ──

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "沙盒",
	cachedImages: "快取的映像檔",
	noCachedImages: "沒有快取的映像檔。",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "清除全部",
	pruning: "清除中\u2026",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "預設映像檔",
		description: "除非另行指定，否則新的工作階段和專案會使用此基底映像檔。留空以使用內建預設值（ubuntu:25.10）。",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "刪除映像檔",
	imageKind: {
		sandbox: "沙盒",
		browser: "瀏覽器",
		tool: "工具",
	},

	// ── Build section ──────────────────────────────────────
	build: {
		title: "建置自訂映像檔",
		imageNameLabel: "映像檔名稱",
		baseImageLabel: "基底映像檔",
		packagesLabel: "套件（以空格或換行分隔）",
		buildButton: "建置",
		building: "建置中\u2026",
		buildingImage: "建置映像檔中\u2026",
		checkingPackages: "檢查基底映像檔中的套件\u2026",
		noPackages: "請至少指定一個套件。",
		builtTag: "已建置：{{tag}}",
		output: "建置輸出",
		allPresent: "所有請求的套件已存在於 {{base}} 中：{{packages}}。無須建置映像檔。",
		partial: "{{base}} 中已有：{{present}}。僅安裝：{{missing}}。",
		deleteFailed: "刪除 {{name}} 失敗：{{error}}",
		cleanFailed: "清理容器失敗：{{error}}",
		restartFailed: "重新啟動常駐程式失敗：{{error}}",
	},

	backends: {
		appleContainer: {
			name: "Apple Container（虛擬機器）",
			installHint: "在 macOS 上，每個沙盒都在輕量虛擬機器中執行，啟動速度遠快於 Docker。",
		},
		daytona: {
			name: "Daytona（雲端）",
		},
		seatbelt: {
			name: "macOS Seatbelt（系統沙盒）",
		},
		bubblewrap: {
			name: "Linux bubblewrap（系統沙盒）",
			installHint: "無需容器的輕量隔離。需要啟用非特權使用者命名空間。",
		},
		wsl: {
			name: "WSL 2 中的 bubblewrap（系統沙盒）",
			installHint:
				"無需容器的輕量隔離。請安裝 WSL 2，在發行版中執行 <code>sudo apt install bubblewrap</code>，然後重新啟動 Antre。",
		},
		appcontainer: {
			name: "Windows AppContainer（系統沙盒）",
		},
		restrictedHost: {
			name: "受限主機（無隔離）",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos:
			"未偵測到容器執行環境。請安裝 Apple Container（macOS 26+）以獲得虛擬機器隔離沙盒功能，或安裝 Docker 作為替代方案。",
		noRuntimeLinux: "未偵測到容器執行環境。請安裝 Docker 以執行沙盒，或確認可以使用 systemd 以啟用 cgroup 隔離。",
		noRuntimeGeneric: "未偵測到容器執行環境。請安裝 Docker 以執行沙盒。",
		macosDockerTip:
			"Apple Container 在 macOS 26+ 上提供更強的虛擬機器層級隔離。安裝後 Antre 會自動優先使用（優先於 Docker）。執行：brew install container",
		linuxDockerTip:
			"Docker 是 Linux 上的良好選擇。若想要更輕量的隔離，並避免 Docker 的額外資源開銷，也可使用 systemd cgroup 沙盒。",
		restrictedHostTip: "目前使用受限主機執行（env 清除、rlimits）。如需更強的隔離，請安裝 Docker 或 Apple Container。",
		wasmTip: "目前使用 WASM 沙盒搭配檔案系統隔離。如需容器等級的隔離，請安裝 Docker 或 Apple Container。",
	},

	tabContainers: "容器和映像",
	noRuntimeHint:
		"未偵測到本機容器執行環境。請安裝 Docker、設定遠端後端（Vercel 或 Daytona），或部署到裝有 Docker 的虛擬機器上以啟用沙箱。",
	stopContainer: "停止容器",
	deleteContainer: "刪除容器",
	diskContainers: "容器：共 {{total}} 個，{{active}} 個活動 · {{size}}（可回收 {{reclaimable}}）",
	diskImages: "映像：共 {{total}} 個，{{active}} 個活動 · {{size}}",
	runningContainers: "執行中的容器",
	containerState: {
		running: "執行中",
		stopped: "已停止",
		exited: "已結束",
		unknown: "未知",
	},
	restartDaemon: "重新啟動容器常駐程式",
	cleanAllTitle: "停止並移除所有容器",
	cleaning: "正在清理……",
	cleanAll: "全部清理",
	noContainers: "未找到容器。",
	availableBackends: "可用後端",
	availableBackendsHint: "可用於沙箱執行的後端。可在聊天面板中為每個工作階段選擇，或在下方設定預設值。",
	activeDefault: "預設",
	notInstalled: "{{name}} 未安裝",
	installBackend: "安裝 {{name}}",
	installCommand: "安裝指令",
	loadingBackends: "正在載入後端……",
	sharedHome: "共用主目錄",
	sharedHomeHint: "控制啟用共用主目錄模式時 <code>/home/sandbox</code> 的保存位置。",
	statusLabel: "狀態",
	sharedEnabled: "已啟用",
	sharedDisabled: "已停用（{{mode}}）",
	enableSharedHome: "啟用共用主目錄",
	sharedLocation: "共用資料夾位置",
	configuredPath: "已設定路徑",
	defaultPath: "預設",
	sharedSaved: "已儲存。重新啟動 Antre 以套用共用資料夾的變更。",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "未設定",
	remoteSaved: "{{name}} 設定已儲存。重新啟動 Antre 以套用。",
	vercelHint: "透過 Vercel API 提供 Firecracker 微虛擬機器。每個工作階段都會獲得一個毫秒級啟動的臨時隔離虛擬機器。",
	vercelFromEnv: "••••••••（透過 VERCEL_TOKEN 環境變數設定）",
	setInConfig: "••••••••（已在設定中設定）",
	vercelToken: "Vercel 權杖（VERCEL_TOKEN）",
	vercelEnvManaged: "權杖由環境變數管理。從環境中移除 VERCEL_TOKEN 後可在此設定。",
	projectId: "專案 ID（必填）",
	teamId: "團隊 ID（選填）",
	daytonaHint: "開源雲端沙箱。可自行託管在你自己的基礎設施上（Proxmox、裸機），也可使用託管的 Daytona 服務。",
	daytonaFromEnv: "••••••••（透過 DAYTONA_API_KEY 環境變數設定）",
	daytonaKey: "Daytona API 金鑰（DAYTONA_API_KEY）",
	daytonaEnvManaged: "權杖由環境變數管理。從環境中移除 DAYTONA_API_KEY 後可在此設定。",
	daytonaUrl: "API URL（預設：https://app.daytona.io/api）",
	appleContainerShort:
		"Apple Container 提供虛擬機器級隔離的執行，但不支援建置映像。需要同時安裝 Docker（或 OrbStack）來建置和快取自訂映像。",
};
