// ── SSH section ──────────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { RetryNotice } from "../../components/ui/Failures";
import { type FieldErrors, useFormErrors } from "../../components/ui/form-errors";
import { Page } from "../../components/ui/Page";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { confirmAction } from "../../confirm";
import * as gon from "../../gon";
import { t } from "../../i18n";
import { fetchOrThrow, reasonOf } from "../../refusal";
import { showToast } from "../../ui";
import type { Outcome, SshPlace } from "./ssh/outcome";
import { type KeyDrafts, type KeyImport, type SshKeyEntry, SshKeys } from "./ssh/SshKeys";
import { failureReason, type SshTargetEntry, SshTargets, type TargetDraft, type TestResult } from "./ssh/SshTargets";

const NO_IMPORT: KeyImport = { name: "", privateKey: "", passphrase: "" };

interface ScannedHost {
	known_host?: string;
	host?: string;
	port?: number;
}

interface SshAction {
	place: SshPlace;
	/** Names it for the button that shows its progress. */
	busy: string;
	/** Said when it is refused. */
	failed: string;
	/** Gives what to say when it went through, unless something else on the page shows it. */
	run: () => Promise<string | undefined>;
}

function post(url: string, body: object = {}): Promise<Response> {
	return fetchOrThrow(url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

async function scanHost(target: string, port: number | null): Promise<ScannedHost> {
	const response = await post("/api/ssh/host-key/scan", { target, port });
	return response.json();
}

function addressOf({ host, port }: ScannedHost): string {
	return `${host}${port ? `:${port}` : ""}`;
}

/** The port as typed: null when there is none, NaN when it is not a number. */
function readPort(text: string): number | null {
	return text.trim() ? Number.parseInt(text.trim(), 10) : null;
}

export function SshSection(): VNode {
	const [keys, setKeys] = useState<SshKeyEntry[] | null>(null);
	const [targets, setTargets] = useState<SshTargetEntry[] | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [outcome, setOutcome] = useState<Outcome | null>(null);
	const errors = useFormErrors("ssh");
	const [busyAction, setBusyAction] = useState("");
	const [keyDrafts, setKeyDrafts] = useState<KeyDrafts>({ generateName: "", toImport: NO_IMPORT });
	const [draft, setDraft] = useState<TargetDraft>({
		label: "",
		target: "",
		port: "",
		authMode: "managed",
		keyId: "",
		knownHost: "",
		isDefault: true,
	});
	/** The row shows the outcome of a test; a screen reader, whose focus is on the button, hears this. */
	const [testNews, setTestNews] = useState("");
	const [testResults, setTestResults] = useState<Record<number, TestResult>>({});
	const vaultStatus = gon.get("vault_status");

	function changeKeyDrafts(part: Partial<KeyDrafts>): void {
		setKeyDrafts((current) => ({ ...current, ...part }));
	}

	function changeDraft(part: Partial<TargetDraft>): void {
		setDraft((current) => ({ ...current, ...part }));
	}

	/** What was said about a form is no longer true once something is typed in it. */
	function forget(...places: SshPlace[]): void {
		setOutcome((current) => (current && places.includes(current.place) ? null : current));
	}

	async function load(): Promise<void> {
		try {
			const response = await fetchOrThrow("/api/ssh");
			const data: { keys?: SshKeyEntry[]; targets?: SshTargetEntry[] } = await response.json();
			setKeys(data.keys || []);
			setTargets(data.targets || []);
			setLoadError(null);
			const firstKey = data.keys?.[0];
			if (firstKey) setDraft((current) => (current.keyId ? current : { ...current, keyId: String(firstKey.id) }));
		} catch (error) {
			setLoadError(reasonOf(error));
		}
	}

	useEffect(() => {
		void load();
	}, []);

	/** Runs one request. Resolves to whether it went through, and says so where it was started. */
	async function act({ place, busy, failed, run }: SshAction): Promise<boolean> {
		setOutcome(null);
		setTestNews("");
		setBusyAction(busy);
		try {
			const success = await run();
			if (success) setOutcome({ place, success });
			return true;
		} catch (error) {
			setOutcome({ place, refused: { failed, reason: reasonOf(error) } });
			return false;
		} finally {
			setBusyAction((current) => (current === busy ? "" : current));
		}
	}

	function check(wrong: FieldErrors): boolean {
		setOutcome(null);
		return errors.accept(wrong);
	}

	async function onGenerateKey(): Promise<void> {
		const name = keyDrafts.generateName.trim();
		if (!check({ generateName: name ? null : t("settings:ssh.keyNameRequired") })) return;
		const done = await act({
			place: "generate",
			busy: "generate-key",
			failed: t("settings:ssh.actionFailed"),
			run: async () => {
				await post("/api/ssh/keys/generate", { name });
				await load();
				return t("settings:ssh.keyGenerated");
			},
		});
		if (done) changeKeyDrafts({ generateName: "" });
	}

	async function onImportKey(): Promise<void> {
		const { privateKey, passphrase } = keyDrafts.toImport;
		const name = keyDrafts.toImport.name.trim();
		const wrong = {
			importName: name ? null : t("settings:ssh.keyNameRequired"),
			privateKey: privateKey.trim() ? null : t("settings:ssh.privateKeyRequired"),
		};
		if (!check(wrong)) return;
		const done = await act({
			place: "import",
			busy: "import-key",
			failed: t("settings:ssh.actionFailed"),
			run: async () => {
				await post("/api/ssh/keys/import", {
					name,
					private_key: privateKey,
					passphrase: passphrase.trim() ? passphrase : null,
				});
				await load();
				return t("settings:ssh.keyImported");
			},
		});
		if (done) changeKeyDrafts({ toImport: NO_IMPORT });
	}

	async function onDeleteKey(entry: SshKeyEntry): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:ssh.deleteKeyConfirm", { name: entry.name }),
			text: t("settings:ssh.deleteKeyConfirmText"),
			confirmLabel: t("settings:ssh.deleteKeyAction"),
			tone: "danger",
		});
		if (!answer) return;
		await act({
			place: `key:${entry.id}`,
			busy: `delete-key:${entry.id}`,
			failed: t("settings:ssh.deleteKeyFailed"),
			run: async () => {
				await fetchOrThrow(`/api/ssh/keys/${entry.id}`, { method: "DELETE" });
				showToast(t("settings:ssh.keyDeleted"), "success");
				setKeys((current) => current?.filter((other) => other.id !== entry.id) ?? null);
				await load();
				return undefined;
			},
		});
	}

	async function onCreateTarget(): Promise<void> {
		const label = draft.label.trim();
		const target = draft.target.trim();
		const port = readPort(draft.port);
		const managed = draft.authMode === "managed";
		const keyId = managed && draft.keyId ? Number.parseInt(draft.keyId, 10) : null;
		const wrong = {
			label: label ? null : t("settings:ssh.labelRequired"),
			host: target ? null : t("settings:ssh.targetRequired"),
			port: Number.isNaN(port) ? t("settings:ssh.portInvalid") : null,
			key: managed && !keyId ? t("settings:ssh.chooseKey") : null,
		};
		if (!check(wrong)) return;
		const isFirst = targets?.length === 0;
		const done = await act({
			place: "target",
			busy: "create-target",
			failed: t("settings:ssh.actionFailed"),
			run: async () => {
				await post("/api/ssh/targets", {
					label,
					target,
					port,
					auth_mode: draft.authMode,
					key_id: keyId,
					known_host: draft.knownHost.trim() ? draft.knownHost : null,
					is_default: draft.isDefault,
				});
				await load();
				return t("settings:ssh.targetSaved");
			},
		});
		if (done) changeDraft({ label: "", target: "", port: "", knownHost: "", isDefault: isFirst });
	}

	async function onScanCreateTargetHost(): Promise<void> {
		const target = draft.target.trim();
		const port = readPort(draft.port);
		const wrong = {
			host: target ? null : t("settings:ssh.targetRequiredScan"),
			port: Number.isNaN(port) ? t("settings:ssh.portInvalid") : null,
		};
		if (!check(wrong)) return;
		await act({
			place: "scan",
			busy: "scan-create-target",
			failed: t("settings:ssh.scanFailed"),
			run: async () => {
				const scanned = await scanHost(target, port);
				changeDraft({ knownHost: scanned.known_host || "" });
				return t("settings:ssh.scanned", { host: addressOf(scanned) });
			},
		});
	}

	async function onDeleteTarget(entry: SshTargetEntry): Promise<void> {
		const answer = await confirmAction({
			title: t("settings:ssh.deleteTargetConfirm", { name: entry.label }),
			text: t("settings:ssh.deleteTargetConfirmText", { host: entry.target }),
			confirmLabel: t("settings:ssh.deleteTargetAction"),
			tone: "danger",
		});
		if (!answer) return;
		await act({
			place: `target:${entry.id}`,
			busy: `delete-target:${entry.id}`,
			failed: t("settings:ssh.deleteTargetFailed"),
			run: async () => {
				await fetchOrThrow(`/api/ssh/targets/${entry.id}`, { method: "DELETE" });
				showToast(t("settings:ssh.targetDeleted"), "success");
				setTargets((current) => current?.filter((other) => other.id !== entry.id) ?? null);
				await load();
				return undefined;
			},
		});
	}

	async function onSetDefaultTarget(id: number): Promise<void> {
		await act({
			place: `target:${id}`,
			busy: `default-target:${id}`,
			failed: t("settings:ssh.actionFailed"),
			run: async () => {
				await post(`/api/ssh/targets/${id}/default`);
				showToast(t("settings:ssh.defaultUpdated"), "success");
				await load();
				return undefined;
			},
		});
	}

	async function onTestTarget(id: number): Promise<void> {
		await act({
			place: `target:${id}`,
			busy: `test-target:${id}`,
			failed: t("settings:ssh.testFailed"),
			run: async () => {
				const response = await post(`/api/ssh/targets/${id}/test`);
				const result: TestResult = await response.json();
				setTestResults((current) => ({ ...current, [id]: result }));
				setTestNews(
					result.reachable ? t("settings:ssh.testPassed") : failureReason(result) || t("settings:ssh.testFailedDot"),
				);
				return undefined;
			},
		});
	}

	async function onScanAndPinTarget(entry: SshTargetEntry): Promise<void> {
		await act({
			place: `target:${entry.id}`,
			busy: `pin-target:${entry.id}`,
			failed: t("settings:ssh.pinFailed"),
			run: async () => {
				const scanned = await scanHost(entry.target, entry.port ?? null);
				await post(`/api/ssh/targets/${entry.id}/pin`, { known_host: scanned.known_host });
				const host = addressOf(scanned);
				showToast(t(entry.known_host ? "settings:ssh.refreshedPin" : "settings:ssh.pinned", { host }), "success");
				await load();
				return undefined;
			},
		});
	}

	async function onClearTargetPin(entry: SshTargetEntry): Promise<void> {
		await act({
			place: `target:${entry.id}`,
			busy: `clear-pin:${entry.id}`,
			failed: t("settings:ssh.clearPinFailed"),
			run: async () => {
				await fetchOrThrow(`/api/ssh/targets/${entry.id}/pin`, { method: "DELETE" });
				showToast(t("settings:ssh.pinCleared", { label: entry.label }), "success");
				await load();
				return undefined;
			},
		});
	}

	const [sshTab, setSshTab] = useState("keys");
	const loadNotice = loadError ? (
		<RetryNotice title={t("settings:ssh.loadFailed")} onRetry={load}>
			{loadError}
		</RetryNotice>
	) : null;

	return (
		<Page
			scrolls
			title={t("settings:nav.items.ssh")}
			subtitle={
				<>
					{t("settings:ssh.intro")}{" "}
					<strong className="text-ink">
						{vaultStatus === "unsealed"
							? t("settings:ssh.pathVault")
							: vaultStatus === "sealed"
								? t("settings:ssh.pathLocked")
								: t("settings:ssh.pathSystem")}
					</strong>
				</>
			}
			width="narrow"
		>
			<TabBar
				label={t("settings:nav.items.ssh")}
				idBase="ssh"
				tabs={[
					{ id: "keys", label: t("settings:ssh.deployKeys"), count: keys?.length || undefined },
					{ id: "targets", label: t("settings:ssh.targets"), count: targets?.length || undefined },
				]}
				active={sshTab}
				onChange={(tab) => {
					setOutcome(null);
					errors.clear();
					setSshTab(tab);
				}}
			/>
			<div className="sr-only" aria-live="polite">
				{testNews}
			</div>
			<TabPanel idBase="ssh" tab={sshTab} className="flex flex-col gap-6">
				{sshTab === "keys" ? (
					<SshKeys
						drafts={keyDrafts}
						onChange={(part) => {
							forget("toImport" in part ? "import" : "generate");
							changeKeyDrafts(part);
						}}
						onGenerate={onGenerateKey}
						onImport={onImportKey}
						onDelete={onDeleteKey}
						{...{ keys, loadNotice, busyAction, outcome, errors }}
					/>
				) : (
					<SshTargets
						results={testResults}
						onChange={(part) => {
							forget("target", "scan");
							changeDraft(part);
						}}
						onScan={onScanCreateTargetHost}
						onSubmit={onCreateTarget}
						onTest={onTestTarget}
						onPin={onScanAndPinTarget}
						onClearPin={onClearTargetPin}
						onMakeDefault={onSetDefaultTarget}
						onDelete={onDeleteTarget}
						{...{ draft, keys, targets, loadNotice, busyAction, outcome, errors }}
					/>
				)}
			</TabPanel>
		</Page>
	);
}
