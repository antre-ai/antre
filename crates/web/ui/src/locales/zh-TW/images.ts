// ── Images/Sandboxes page Traditional Chinese (Taiwan) strings ──

export default {
	// ── Page-level ──────────────────────────────────────────
	title: "沙盒",
	cachedImages: "映像檔",
	noCachedImages: "尚無映像檔",
	noCachedImagesHint: "沙盒首次啟動時，Antre 會建置一個映像檔。你也可以在下方建置自己的映像檔。",
	imagesFailed: "無法載入映像檔：{{error}}",

	// ── Prune ──────────────────────────────────────────────
	pruneAll: "刪除所有映像檔",
	pruning: "正在刪除映像檔…",
	pruneFailed: "無法刪除映像檔：{{error}}",
	imagesMenu: "更多映像檔動作",
	confirmPruneAll: "要刪除所有映像檔嗎？",
	confirmPruneAllText:
		"沙盒映像檔會在下次啟動沙盒時重新建置，可能需要幾分鐘。你建置的映像檔將會遺失。瀏覽器映像檔會保留。",

	// ── Default image selector ─────────────────────────────
	defaultImage: {
		title: "預設映像檔",
		description: "未選擇其他映像檔的工作階段和專案使用此映像檔。留空則使用 Antre 的映像檔（ubuntu:25.10）。",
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
		title: "建置映像檔",
		imageNameLabel: "映像檔名稱",
		baseImageLabel: "基底映像檔",
		packagesLabel: "套件（每行一個，或以空格分隔）",
		buildButton: "建置映像檔",
		building: "正在建置…",
		buildingImage: "正在建置映像檔…",
		checkingPackages: "正在檢查基底映像檔中的套件…",
		noPackages: "請至少輸入一個套件。",
		builtTag: "{{tag}}：映像檔已建置",
		output: "建置輸出",
		allPresent: "{{base}} 已包含所有這些套件：{{packages}}。不需要建置映像檔。",
		partial: "{{base}} 已包含：{{present}}。Antre 只會新增：{{missing}}。",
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
			installHint: "無需容器的輕量隔離。系統必須允許非特權使用者命名空間。",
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
			name: "本機，有限制（無隔離）",
		},
	},

	// ── Recommendations ────────────────────────────────────
	recommendation: {
		noRuntimeMacos: "本機上沒有容器引擎。請安裝隔離性更強的 Apple Container（macOS 26 或更新版本），或安裝 Docker。",
		noRuntimeLinux: "本機上沒有容器引擎。請安裝 Docker，或確認 systemd 可用以進行較輕量的隔離。",
		noRuntimeGeneric: "本機上沒有容器引擎。請安裝 Docker 以使用沙盒。",
		macosDockerTip: "它的隔離性強於 Docker（需 macOS 26 或更新版本），安裝後 Antre 會優先使用它，而非 Docker。",
		linuxDockerTip: "Docker 在 Linux 上是不錯的選擇。Antre 也可以使用更輕量的 systemd 隔離指令。",
		restrictedHostTip:
			"指令在本機上執行，沒有隔離：Antre 僅清除其環境變數並限制其使用的資源。若要隔離指令，請安裝 Docker 或 Apple Container。",
		wasmTip: "指令在 WebAssembly 中執行，只能看到自己的檔案。如需更強的隔離，請安裝 Docker 或 Apple Container。",
	},

	tabContainers: "容器和映像檔",
	noRuntimeHint: "本機上沒有容器引擎，因此沙盒無法啟動。請安裝 Docker，或在相應分頁中設定 Vercel 或 Daytona。",
	stopContainer: "停止容器",
	stopFailed: "無法停止 {{name}}：{{error}}",
	deleteContainer: "刪除容器",
	confirmDeleteContainer: "要刪除容器「{{name}}」嗎？",
	confirmDeleteRunning: "它正在執行：其中的工作會立即停止。寫在與本機共用的資料夾之外的檔案將會遺失。",
	confirmDeleteStopped: "寫在與本機共用的資料夾之外的檔案將會遺失。",
	diskContainers_one: "本機：共 {{count}} 個容器，{{active}} 個執行中 · {{size}}（可釋放 {{reclaimable}}）",
	diskContainers_other: "本機：共 {{count}} 個容器，{{active}} 個執行中 · {{size}}（可釋放 {{reclaimable}}）",
	diskImages_one: "本機：共 {{count}} 個映像檔，{{active}} 個使用中 · {{size}}",
	diskImages_other: "本機：共 {{count}} 個映像檔，{{active}} 個使用中 · {{size}}",
	runningContainers: "容器",
	containerState: {
		running: "執行中",
		stopped: "已停止",
		exited: "已結束",
		unknown: "不明",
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
	confirmCleanAllText: "執行中的容器會先停止。寫在與本機共用的資料夾之外的檔案將會遺失。工作階段需要時會啟動新的容器。",
	noContainers: "尚無容器",
	noContainersHint: "工作階段在沙盒中執行指令時，容器會顯示在這裡。",
	containersFailed: "無法載入容器：{{error}}",
	availableBackends: "預設後端",
	availableBackendsHint: "它執行沙盒中的指令，除非工作階段選擇了其他後端。",
	activeDefault: "預設",
	notInstalled: "未安裝：請參閱下方說明",
	runsHere: "在本機上",
	runsInCloud: "在雲端",
	backendSaved: "已儲存。重新啟動 Antre 後將預設使用 {{name}}。",
	backendsFailed: "無法載入後端。",
	installBackend: "安裝 {{name}}",
	installCommand: "安裝指令",
	loadingBackends: "正在載入後端…",
	sharedHome: "共用主資料夾",
	sharedHomeHint: "啟用後，所有沙盒使用同一個 <code>/home/sandbox</code> 資料夾，其中的檔案會保留。",
	statusLabel: "狀態",
	sharedEnabled: "已啟用",
	sharedDisabled: "已停用",
	enableSharedHome: "啟用共用主資料夾",
	sharedLocation: "資料夾位置",
	configuredPath: "資料夾",
	defaultPath: "預設",
	sharedSaved: "已儲存。重新啟動 Antre 後將使用此資料夾。",
	vercelTitle: "Vercel Sandbox",
	notConfigured: "未設定",
	remoteSaved: "{{name}}：設定已儲存。重新啟動 Antre 後即可使用。",
	vercelHint: "每個工作階段在 Vercel 上都有自己的虛擬機器。它在幾毫秒內啟動，用完後會被刪除。",
	vercelFromEnv: "••••••••（來自變數 VERCEL_TOKEN）",
	setInConfig: "••••••••（已儲存）",
	vercelToken: "Vercel 權杖",
	vercelEnvManaged: "此權杖來自環境變數 VERCEL_TOKEN。移除該變數後即可在此輸入權杖。",
	projectId: "專案 ID",
	teamId: "團隊 ID（選填）",
	daytonaHint: "開源的雲端沙盒。可以使用 Daytona 的服務，也可以在自己的機器上託管。",
	daytonaFromEnv: "••••••••（來自變數 DAYTONA_API_KEY）",
	daytonaKey: "Daytona API 金鑰",
	daytonaEnvManaged: "此金鑰來自環境變數 DAYTONA_API_KEY。移除該變數後即可在此輸入金鑰。",
	daytonaUrl: "API 網址（預設：https://app.daytona.io/api）",
	appleContainerShort: "Apple Container 無法建置映像檔。若要建置自己的映像檔，請同時安裝 Docker（或 OrbStack）。",
};
