// ── Images/Sandboxes page Traditional Chinese (Taiwan) strings ──

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "沙盒",
	cachedImages: "映像檔",
	noCachedImages: "尚無映像檔",
	noCachedImagesHint: "沙盒首次啟動時，Antre 會建置一個映像檔。你也可以在下方建置自己的映像檔。",
	imagesFailed: "無法列出映像檔：{{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "刪除所有映像檔",
	pruning: "正在刪除映像檔…",
	pruneFailed: "無法刪除映像檔：{{error}}",
	imagesMenu: "更多映像檔動作",
	confirmPruneAll: "要刪除所有映像檔嗎？",
	confirmPruneAllText:
		"沙盒映像檔會在下次啟動沙盒時重新建置，可能需要幾分鐘。你建置的自訂映像檔將會遺失。瀏覽器映像檔會保留。",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "預設映像檔",
		description: "除非另行指定，否則新的工作階段和專案會使用此基底映像檔。留空以使用內建預設值（ubuntu:25.10）。",
	},

	// ── Image row ──────────────────────────────────────────
	deleteImage: "刪除映像檔",
	confirmDeleteImage: "要刪除映像檔「{{name}}」嗎？",
	confirmDeleteImageText: "必須重新建置或下載後，沙盒才能再次使用它。",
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
		deleteFailed: "無法刪除 {{name}}：{{error}}",
		cleanFailed: "無法刪除容器：{{error}}",
		restartFailed: "無法重新啟動容器引擎：{{error}}",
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
		macosDockerTip: "它的隔離性強於 Docker（需 macOS 26 或更新版本），安裝後 Antre 會優先使用它，而非 Docker。",
		linuxDockerTip:
			"Docker 是 Linux 上的良好選擇。若想要更輕量的隔離，並避免 Docker 的額外資源開銷，也可使用 systemd cgroup 沙盒。",
		restrictedHostTip: "目前使用受限主機執行（env 清除、rlimits）。如需更強的隔離，請安裝 Docker 或 Apple Container。",
		wasmTip: "目前使用 WASM 沙盒搭配檔案系統隔離。如需容器等級的隔離，請安裝 Docker 或 Apple Container。",
	},

	tabContainers: "容器和映像檔",
	noRuntimeHint:
		"未偵測到本機容器執行環境。請安裝 Docker、設定遠端後端（Vercel 或 Daytona），或部署到裝有 Docker 的虛擬機器上以啟用沙盒。",
	stopContainer: "停止容器",
	stopFailed: "無法停止 {{name}}：{{error}}",
	deleteContainer: "刪除容器",
	confirmDeleteContainer: "要刪除容器「{{name}}」嗎？",
	confirmDeleteRunning: "它正在執行：其中的工作會立即停止。寫在掛載目錄之外的檔案將會遺失。",
	confirmDeleteStopped: "寫在掛載目錄之外的檔案將會遺失。",
	diskContainers_one: "本機：共 {{count}} 個容器，{{active}} 個執行中 · {{size}}（可回收 {{reclaimable}}）",
	diskContainers_other: "本機：共 {{count}} 個容器，{{active}} 個執行中 · {{size}}（可回收 {{reclaimable}}）",
	diskImages_one: "本機：共 {{count}} 個映像檔，{{active}} 個使用中 · {{size}}",
	diskImages_other: "本機：共 {{count}} 個映像檔，{{active}} 個使用中 · {{size}}",
	runningContainers: "容器",
	containerState: {
		running: "執行中",
		stopped: "已停止",
		exited: "已結束",
		unknown: "未知",
	},
	restartDaemon: "重新啟動容器引擎",
	restarting: "正在重新啟動容器引擎…",
	confirmRestart: "要重新啟動容器引擎嗎？",
	confirmRestartText: "它的所有容器都會停止，包括正在使用的沙盒和其他程式的容器。",
	cleanStopped: "刪除已停止的容器",
	confirmCleanStopped: "要刪除所有已停止的容器嗎？",
	confirmCleanStoppedText: "此操作針對整台機器：其他程式已停止的容器及其中寫入的檔案也會一併刪除。",
	containersMenu: "更多容器動作",
	refresh: "重新整理",
	cleaning: "正在刪除容器…",
	cleanAll: "刪除所有容器",
	confirmCleanAll: "要刪除 Antre 的所有容器嗎？",
	confirmCleanAllText: "執行中的容器會先停止。寫在掛載目錄之外的檔案將會遺失。工作階段需要時會啟動新的容器。",
	noContainers: "尚無容器",
	noContainersHint: "工作階段在沙盒中執行指令時，容器會顯示在這裡。",
	containersFailed: "無法列出容器：{{error}}",
	availableBackends: "預設後端",
	availableBackendsHint: "沙盒中的指令由它執行，除非工作階段在聊天中選擇了其他後端。",
	activeDefault: "預設",
	notInstalled: "未安裝，請參閱下方說明",
	runsHere: "在託管 Antre 的機器上",
	runsInCloud: "在雲端",
	backendSaved: "已儲存。重新啟動 Antre 後將預設使用 {{name}}。",
	backendsFailed: "無法載入後端",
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
	daytonaHint: "開源雲端沙盒。可自行託管在你自己的基礎設施上（Proxmox、裸機），也可使用託管的 Daytona 服務。",
	daytonaFromEnv: "••••••••（透過 DAYTONA_API_KEY 環境變數設定）",
	daytonaKey: "Daytona API 金鑰（DAYTONA_API_KEY）",
	daytonaEnvManaged: "權杖由環境變數管理。從環境中移除 DAYTONA_API_KEY 後可在此設定。",
	daytonaUrl: "API URL（預設：https://app.daytona.io/api）",
	appleContainerShort:
		"Apple Container 提供虛擬機器級隔離的執行，但不支援建置映像檔。需要同時安裝 Docker（或 OrbStack）來建置和快取自訂映像檔。",
};
