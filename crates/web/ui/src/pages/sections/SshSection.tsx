// ── SSH section ──────────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { FormMessage } from "../../components/ui/Notice";
import { TabBar, TabPanel } from "../../components/ui/Tabs";
import { confirmAction } from "../../confirm";
import * as gon from "../../gon";
import { localizedApiErrorMessage } from "../../helpers";
import { t } from "../../i18n";
import { showToast } from "../../ui";
import { rerender } from "./_shared";
import { SectionPage } from "./SectionPage";
import { type KeyDrafts, type KeyImport, type SshKeyEntry, SshKeys } from "./ssh/SshKeys";
import { failureReason, type SshTargetEntry, SshTargets, type TargetDraft, type TestResult } from "./ssh/SshTargets";

const NO_IMPORT: KeyImport = { name: "", privateKey: "", passphrase: "" };

export function SshSection(): VNode {
	const [loadingSsh, setLoadingSsh] = useState(true);
	const [keys, setKeys] = useState<SshKeyEntry[]>([]);
	const [targets, setTargets] = useState<SshTargetEntry[]>([]);
	const [sshMsg, setSshMsg] = useState<string | null>(null);
	const [sshErr, setSshErr] = useState<string | null>(null);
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

	function setMessage(message: string): void {
		setSshMsg(message);
		setSshErr(null);
	}

	function setError(message: string): void {
		setSshErr(message);
		setSshMsg(null);
	}

	function clearFlash(): void {
		setSshMsg(null);
		setSshErr(null);
	}

	function fetchSshStatus(): Promise<void> {
		return fetch("/api/ssh")
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.loadFailed")));
				}
				return response.json();
			})
			.then((data: { keys?: SshKeyEntry[]; targets?: SshTargetEntry[] }) => {
				setKeys(data.keys || []);
				setTargets(data.targets || []);
				const firstKey = data.keys?.[0];
				if (firstKey) setDraft((current) => (current.keyId ? current : { ...current, keyId: String(firstKey.id) }));
				setLoadingSsh(false);
				rerender();
			})
			.catch((error: Error) => {
				setLoadingSsh(false);
				setError(error.message);
				rerender();
			});
	}

	useEffect(() => {
		fetchSshStatus();
	}, []);

	function runSshAction(
		actionKey: string,
		url: string,
		payload: Record<string, unknown> | null,
		successMessage: string,
	): Promise<boolean> {
		clearFlash();
		setBusyAction(actionKey);
		rerender();
		return fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: payload ? JSON.stringify(payload) : "{}",
		})
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.actionFailed")));
				}
				setMessage(successMessage);
				await fetchSshStatus();
				return true;
			})
			.catch((error: Error) => {
				setError(error.message);
				return false;
			})
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	async function onGenerateKey(): Promise<void> {
		const name = keyDrafts.generateName.trim();
		if (!name) {
			setError(t("settings:ssh.keyNameRequired"));
			return;
		}
		const done = await runSshAction("generate-key", "/api/ssh/keys/generate", { name }, t("settings:ssh.keyGenerated"));
		if (done) changeKeyDrafts({ generateName: "" });
	}

	async function onImportKey(): Promise<void> {
		const { privateKey, passphrase } = keyDrafts.toImport;
		const name = keyDrafts.toImport.name.trim();
		if (!name) {
			setError(t("settings:ssh.keyNameRequired"));
			return;
		}
		if (!privateKey.trim()) {
			setError(t("settings:ssh.privateKeyRequired"));
			return;
		}
		const done = await runSshAction(
			"import-key",
			"/api/ssh/keys/import",
			{ name, private_key: privateKey, passphrase: passphrase.trim() ? passphrase : null },
			t("settings:ssh.keyImported"),
		);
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
		clearFlash();
		setBusyAction(`delete-key:${entry.id}`);
		rerender();
		fetch(`/api/ssh/keys/${entry.id}`, { method: "DELETE" })
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.deleteKeyFailed")));
				}
				setMessage(t("settings:ssh.keyDeleted"));
				await fetchSshStatus();
			})
			.catch((error: Error) => setError(error.message))
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	async function onCreateTarget(): Promise<void> {
		const label = draft.label.trim();
		const target = draft.target.trim();
		const port = draft.port.trim() ? Number.parseInt(draft.port.trim(), 10) : null;
		const keyId = draft.authMode === "managed" && draft.keyId ? Number.parseInt(draft.keyId, 10) : null;
		if (!label) {
			setError(t("settings:ssh.labelRequired"));
			return;
		}
		if (!target) {
			setError(t("settings:ssh.targetRequired"));
			return;
		}
		if (draft.authMode === "managed" && !keyId) {
			setError(t("settings:ssh.chooseKey"));
			return;
		}
		if (Number.isNaN(port)) {
			setError(t("settings:ssh.portInvalid"));
			return;
		}
		const isFirst = targets.length === 0;
		const saved = await runSshAction(
			"create-target",
			"/api/ssh/targets",
			{
				label,
				target,
				port,
				auth_mode: draft.authMode,
				key_id: keyId,
				known_host: draft.knownHost.trim() ? draft.knownHost : null,
				is_default: draft.isDefault,
			},
			t("settings:ssh.targetSaved"),
		);
		if (saved) changeDraft({ label: "", target: "", port: "", knownHost: "", isDefault: isFirst });
	}

	function onScanCreateTargetHost(): void {
		const target = draft.target.trim();
		const port = draft.port.trim() ? Number.parseInt(draft.port.trim(), 10) : null;
		if (!target) {
			setError(t("settings:ssh.targetRequiredScan"));
			return;
		}
		if (Number.isNaN(port)) {
			setError(t("settings:ssh.portInvalid"));
			return;
		}
		clearFlash();
		setBusyAction("scan-create-target");
		rerender();
		fetch("/api/ssh/host-key/scan", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ target, port }),
		})
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.scanFailed")));
				}
				return response.json();
			})
			.then((data: { known_host?: string; host?: string; port?: number }) => {
				changeDraft({ knownHost: data.known_host || "" });
				setMessage(t("settings:ssh.scanned", { host: `${data.host}${data.port ? `:${data.port}` : ""}` }));
				showToast(t("settings:ssh.scannedToast"), "success");
				rerender();
			})
			.catch((error: Error) => {
				setError(error.message);
				showToast(error.message, "error");
			})
			.finally(() => {
				setBusyAction("");
				rerender();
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
		clearFlash();
		setBusyAction(`delete-target:${entry.id}`);
		rerender();
		fetch(`/api/ssh/targets/${entry.id}`, { method: "DELETE" })
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.deleteTargetFailed")));
				}
				setMessage(t("settings:ssh.targetDeleted"));
				await fetchSshStatus();
			})
			.catch((error: Error) => setError(error.message))
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	function onSetDefaultTarget(id: number): void {
		runSshAction(`default-target:${id}`, `/api/ssh/targets/${id}/default`, null, t("settings:ssh.defaultUpdated"));
	}

	function onTestTarget(id: number): void {
		clearFlash();
		setTestNews("");
		setBusyAction(`test-target:${id}`);
		rerender();
		fetch(`/api/ssh/targets/${id}/test`, { method: "POST" })
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.testFailed")));
				}
				return response.json();
			})
			.then((data: TestResult) => {
				setTestResults({
					...testResults,
					[id]: data,
				});
				setTestNews(
					data.reachable ? t("settings:ssh.testPassed") : failureReason(data) || t("settings:ssh.testFailedDot"),
				);
				rerender();
			})
			.catch((error: Error) => setError(error.message))
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	function onScanAndPinTarget(entry: SshTargetEntry): void {
		clearFlash();
		setBusyAction(`pin-target:${entry.id}`);
		rerender();
		fetch("/api/ssh/host-key/scan", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ target: entry.target, port: entry.port ?? null }),
		})
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.scanFailed")));
				}
				return response.json();
			})
			.then(async (scanData: { known_host?: string; host?: string; port?: number }) => {
				const pinResponse = await fetch(`/api/ssh/targets/${entry.id}/pin`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ known_host: scanData.known_host }),
				});
				if (!pinResponse.ok) {
					throw new Error(localizedApiErrorMessage(await pinResponse.json(), t("settings:ssh.pinFailed")));
				}
				setMessage(
					t(entry.known_host ? "settings:ssh.refreshedPin" : "settings:ssh.pinned", {
						host: `${scanData.host}${scanData.port ? `:${scanData.port}` : ""}`,
					}),
				);
				showToast(entry.known_host ? t("settings:ssh.pinRefreshedToast") : t("settings:ssh.pinnedToast"), "success");
				await fetchSshStatus();
			})
			.catch((error: Error) => {
				setError(error.message);
				showToast(error.message, "error");
			})
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	function onClearTargetPin(entry: SshTargetEntry): void {
		clearFlash();
		setBusyAction(`clear-pin:${entry.id}`);
		rerender();
		fetch(`/api/ssh/targets/${entry.id}/pin`, { method: "DELETE" })
			.then(async (response) => {
				if (!response.ok) {
					throw new Error(localizedApiErrorMessage(await response.json(), t("settings:ssh.clearPinFailed")));
				}
				setMessage(t("settings:ssh.pinCleared", { label: entry.label }));
				showToast(t("settings:ssh.pinClearedToast"), "success");
				await fetchSshStatus();
			})
			.catch((error: Error) => {
				setError(error.message);
				showToast(error.message, "error");
			})
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	const [sshTab, setSshTab] = useState("keys");

	return (
		<SectionPage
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
			<FormMessage error={sshErr} success={sshMsg} />
			<TabBar
				label={t("settings:nav.items.ssh")}
				idBase="ssh"
				tabs={[
					{ id: "keys", label: t("settings:ssh.deployKeys"), count: keys.length || undefined },
					{ id: "targets", label: t("settings:ssh.targets"), count: targets.length || undefined },
				]}
				active={sshTab}
				onChange={setSshTab}
			/>
			<div className="sr-only" aria-live="polite">
				{testNews}
			</div>
			<TabPanel idBase="ssh" tab={sshTab} className="flex flex-col gap-6">
				{sshTab === "keys" ? (
					<SshKeys
						drafts={keyDrafts}
						onChange={changeKeyDrafts}
						keys={keys}
						loading={loadingSsh}
						busyAction={busyAction}
						onGenerate={onGenerateKey}
						onImport={onImportKey}
						onDelete={onDeleteKey}
					/>
				) : (
					<SshTargets
						draft={draft}
						keys={keys}
						targets={targets}
						loading={loadingSsh}
						results={testResults}
						busyAction={busyAction}
						onChange={changeDraft}
						onScan={onScanCreateTargetHost}
						onSubmit={onCreateTarget}
						onTest={onTestTarget}
						onPin={onScanAndPinTarget}
						onClearPin={onClearTargetPin}
						onMakeDefault={onSetDefaultTarget}
						onDelete={onDeleteTarget}
					/>
				)}
			</TabPanel>
		</SectionPage>
	);
}
