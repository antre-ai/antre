// ── SSH section ──────────────────────────────────────────────

import type { VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge, EmptyState, Loading } from "../../components/forms";
import { TabBar } from "../../components/forms/Tabs";
import { RichText } from "../../components/RichText";
import * as gon from "../../gon";
import { localizedApiErrorMessage } from "../../helpers";
import { t } from "../../i18n";
import { targetChecked, targetValue } from "../../typed-events";
import { copyToClipboard, showToast } from "../../ui";
import { type SshFailure, sshFailureHint } from "../nodes/doctor-text";
import { rerender } from "./_shared";

interface SshKeyEntry {
	id: number;
	name: string;
	fingerprint?: string;
	public_key?: string;
	encrypted?: boolean;
	target_count?: number;
}

interface SshTargetEntry {
	id: number;
	label: string;
	target: string;
	port?: number;
	auth_mode?: string;
	key_name?: string;
	known_host?: string;
	is_default?: boolean;
}

interface TestResult extends SshFailure {
	reachable?: boolean;
}

export function SshSection(): VNode {
	const [loadingSsh, setLoadingSsh] = useState(true);
	const [keys, setKeys] = useState<SshKeyEntry[]>([]);
	const [targets, setTargets] = useState<SshTargetEntry[]>([]);
	const [sshMsg, setSshMsg] = useState<string | null>(null);
	const [sshErr, setSshErr] = useState<string | null>(null);
	const [busyAction, setBusyAction] = useState("");
	const [generateName, setGenerateName] = useState("");
	const [importName, setImportName] = useState("");
	const [importPrivateKey, setImportPrivateKey] = useState("");
	const [importPassphrase, setImportPassphrase] = useState("");
	const [targetLabel, setTargetLabel] = useState("");
	const [targetHost, setTargetHost] = useState("");
	const [targetPort, setTargetPort] = useState("");
	const [targetKnownHost, setTargetKnownHost] = useState("");
	const [targetAuthMode, setTargetAuthMode] = useState("managed");
	const [targetKeyId, setTargetKeyId] = useState("");
	const [targetIsDefault, setTargetIsDefault] = useState(true);
	const [copiedKeyId, setCopiedKeyId] = useState<number | null>(null);
	const [testResults, setTestResults] = useState<Record<number, TestResult>>({});
	const vaultStatus = gon.get("vault_status");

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
		setLoadingSsh(true);
		rerender();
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
				if (!targetKeyId && (data.keys || []).length > 0) {
					setTargetKeyId(String(data.keys?.[0].id));
				}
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
		afterSuccess?: (data: unknown) => void | Promise<void>,
	): Promise<void> {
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
				return response.json().catch(() => ({}));
			})
			.then(async (data: unknown) => {
				if (afterSuccess) await afterSuccess(data);
				setMessage(successMessage);
				await fetchSshStatus();
			})
			.catch((error: Error) => {
				setError(error.message);
			})
			.finally(() => {
				setBusyAction("");
				rerender();
			});
	}

	function onGenerateKey(e: Event): void {
		e.preventDefault();
		const name = generateName.trim();
		if (!name) {
			setError(t("settings:ssh.keyNameRequired"));
			return;
		}
		runSshAction("generate-key", "/api/ssh/keys/generate", { name }, t("settings:ssh.keyGenerated"), () => {
			setGenerateName("");
		});
	}

	function onImportKey(e: Event): void {
		e.preventDefault();
		const name = importName.trim();
		if (!name) {
			setError(t("settings:ssh.keyNameRequired"));
			return;
		}
		if (!importPrivateKey.trim()) {
			setError(t("settings:ssh.privateKeyRequired"));
			return;
		}
		runSshAction(
			"import-key",
			"/api/ssh/keys/import",
			{
				name,
				private_key: importPrivateKey,
				passphrase: importPassphrase.trim() ? importPassphrase : null,
			},
			t("settings:ssh.keyImported"),
			() => {
				setImportName("");
				setImportPrivateKey("");
				setImportPassphrase("");
			},
		);
	}

	function onDeleteKey(id: number): void {
		clearFlash();
		setBusyAction(`delete-key:${id}`);
		rerender();
		fetch(`/api/ssh/keys/${id}`, { method: "DELETE" })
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

	function onCreateTarget(e: Event): void {
		e.preventDefault();
		const label = targetLabel.trim();
		const target = targetHost.trim();
		const port = targetPort.trim() ? Number.parseInt(targetPort.trim(), 10) : null;
		const keyId = targetAuthMode === "managed" && targetKeyId ? Number.parseInt(targetKeyId, 10) : null;
		if (!label) {
			setError(t("settings:ssh.labelRequired"));
			return;
		}
		if (!target) {
			setError(t("settings:ssh.targetRequired"));
			return;
		}
		if (targetAuthMode === "managed" && !keyId) {
			setError(t("settings:ssh.chooseKey"));
			return;
		}
		if (Number.isNaN(port)) {
			setError(t("settings:ssh.portInvalid"));
			return;
		}
		runSshAction(
			"create-target",
			"/api/ssh/targets",
			{
				label,
				target,
				port,
				auth_mode: targetAuthMode,
				key_id: keyId,
				known_host: targetKnownHost.trim() ? targetKnownHost : null,
				is_default: targetIsDefault,
			},
			t("settings:ssh.targetSaved"),
			() => {
				setTargetLabel("");
				setTargetHost("");
				setTargetPort("");
				setTargetKnownHost("");
				setTargetIsDefault(targets.length === 0);
			},
		);
	}

	function onScanCreateTargetHost(): void {
		const target = targetHost.trim();
		const port = targetPort.trim() ? Number.parseInt(targetPort.trim(), 10) : null;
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
				setTargetKnownHost(data.known_host || "");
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

	function onDeleteTarget(id: number): void {
		clearFlash();
		setBusyAction(`delete-target:${id}`);
		rerender();
		fetch(`/api/ssh/targets/${id}`, { method: "DELETE" })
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
				setMessage(
					data.reachable ? t("settings:ssh.testPassed") : sshFailureHint(data) || t("settings:ssh.testFailedDot"),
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

	function onCopyPublicKey(entry: SshKeyEntry): void {
		copyToClipboard(entry.public_key || "", "", t("settings:ssh.copyFailed")).then((ok) => {
			if (!ok) return;
			setCopiedKeyId(entry.id);
			rerender();
			setTimeout(() => {
				setCopiedKeyId(null);
				rerender();
			}, 1500);
		});
	}

	const [sshTab, setSshTab] = useState("keys");

	const sshTabs = [
		{ id: "keys", label: t("settings:ssh.deployKeys"), badge: keys.length || undefined },
		{ id: "targets", label: t("settings:ssh.targets"), badge: targets.length || undefined },
	];

	return (
		<div className="flex-1 flex flex-col min-w-0 p-4 gap-4 overflow-y-auto">
			<h2 className="text-lg font-medium text-[var(--text-strong)]">{t("settings:nav.items.ssh")}</h2>
			<p className="text-xs text-[var(--muted)] leading-relaxed max-w-[760px]" style={{ margin: 0 }}>
				{t("settings:ssh.intro")}{" "}
				<strong className="text-[var(--text)]">
					{vaultStatus === "unsealed"
						? t("settings:ssh.pathVault")
						: vaultStatus === "sealed"
							? t("settings:ssh.pathLocked")
							: t("settings:ssh.pathSystem")}
				</strong>
			</p>

			{sshMsg ? <div className="text-xs text-[var(--accent)]">{sshMsg}</div> : null}
			{sshErr ? <div className="text-xs text-[var(--error)]">{sshErr}</div> : null}

			<TabBar tabs={sshTabs} active={sshTab} onChange={setSshTab} />

			{sshTab === "keys" && (
				<div className="flex flex-col gap-4 max-w-[760px]">
					<p className="text-xs text-[var(--muted)] m-0">{t("settings:ssh.keysIntro")}</p>
					<div className="mb-3 rounded border border-[var(--border)] bg-[var(--surface2)] p-2 text-xs text-[var(--muted)] leading-relaxed">
						<RichText text={t("settings:ssh.flow")} />
					</div>
					<form onSubmit={onGenerateKey} className="flex flex-col gap-2 mb-4">
						<label className="text-xs text-[var(--muted)]">{t("settings:ssh.generateKey")}</label>
						<div className="flex gap-2 flex-wrap">
							<input
								className="provider-key-input flex-1 min-w-[180px]"
								type="text"
								value={generateName}
								onInput={(e: Event) => setGenerateName(targetValue(e))}
								placeholder="production-box"
							/>
							<button type="submit" className="provider-btn" disabled={busyAction === "generate-key"}>
								{busyAction === "generate-key" ? t("settings:ssh.generating") : t("settings:ssh.generate")}
							</button>
						</div>
					</form>

					<form onSubmit={onImportKey} className="flex flex-col gap-2">
						<label className="text-xs text-[var(--muted)]">{t("settings:ssh.importKey")}</label>
						<input
							className="provider-key-input"
							type="text"
							value={importName}
							onInput={(e: Event) => setImportName(targetValue(e))}
							placeholder="existing-deploy-key"
						/>
						<textarea
							className="provider-key-input min-h-[140px] font-mono text-xs"
							value={importPrivateKey}
							onInput={(e: Event) => setImportPrivateKey(targetValue(e))}
							placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
						/>
						<input
							className="provider-key-input"
							type="password"
							value={importPassphrase}
							onInput={(e: Event) => setImportPassphrase(targetValue(e))}
							placeholder={t("settings:ssh.passphrase")}
						/>
						<button type="submit" className="provider-btn self-start" disabled={busyAction === "import-key"}>
							{busyAction === "import-key" ? t("settings:ssh.importing") : t("settings:ssh.importBtn")}
						</button>
					</form>

					<div className="mt-4 flex flex-col gap-2">
						{loadingSsh ? (
							<Loading message={t("settings:ssh.loadingKeys")} />
						) : keys.length === 0 ? (
							<EmptyState message={t("settings:ssh.noKeys")} />
						) : (
							keys.map((entry) => (
								<div className="provider-item items-start gap-4" key={entry.id}>
									<div className="flex-1 min-w-0">
										<div className="provider-item-name">{entry.name}</div>
										<div className="text-xs text-[var(--muted)] break-all mt-1">
											<span className="text-[var(--text)]">{t("settings:ssh.fingerprint")}</span> {entry.fingerprint}
										</div>
										<div className="text-xs text-[var(--muted)] mt-1">
											{entry.encrypted ? t("settings:ssh.encrypted") : t("settings:ssh.plaintext")}
											{(entry.target_count ?? 0) > 0 ? t("settings:ssh.usedBy", { count: entry.target_count }) : ""}
										</div>
										<pre className="mt-3 whitespace-pre-wrap break-all rounded border border-[var(--border)] bg-[var(--surface2)] p-2 text-[11px] leading-relaxed text-[var(--muted)]">
											{entry.public_key}
										</pre>
									</div>
									<div className="flex flex-col gap-2 shrink-0 self-start">
										<button
											type="button"
											className="provider-btn provider-btn-secondary"
											onClick={() => onCopyPublicKey(entry)}
										>
											{copiedKeyId === entry.id ? t("settings:ssh.copied") : t("settings:ssh.copyPublicKey")}
										</button>
										<button
											type="button"
											className="provider-btn provider-btn-danger"
											onClick={() => onDeleteKey(entry.id)}
											disabled={busyAction === `delete-key:${entry.id}` || (entry.target_count ?? 0) > 0}
										>
											{busyAction === `delete-key:${entry.id}`
												? t("settings:ssh.deleting")
												: t("common:actions.delete")}
										</button>
									</div>
								</div>
							))
						)}
					</div>
				</div>
			)}

			{sshTab === "targets" && (
				<div className="flex flex-col gap-4 max-w-[760px]">
					<p className="text-xs text-[var(--muted)] m-0">{t("settings:ssh.targetsIntro")}</p>
					<form onSubmit={onCreateTarget} className="flex flex-col gap-2 mb-4">
						<input
							className="provider-key-input"
							type="text"
							value={targetLabel}
							onInput={(e: Event) => setTargetLabel(targetValue(e))}
							placeholder="prod-box"
						/>
						<input
							className="provider-key-input"
							type="text"
							value={targetHost}
							onInput={(e: Event) => setTargetHost(targetValue(e))}
							placeholder="deploy@example.com"
						/>
						<div className="flex gap-2 flex-wrap">
							<input
								className="provider-key-input w-[120px]"
								type="number"
								min={1}
								max={65535}
								value={targetPort}
								onInput={(e: Event) => setTargetPort(targetValue(e))}
								placeholder="22"
							/>
							<select
								className="provider-key-input flex-1 min-w-[180px]"
								value={targetAuthMode}
								onInput={(e: Event) => setTargetAuthMode(targetValue(e))}
							>
								<option value="managed">{t("settings:ssh.managedKey")}</option>
								<option value="system">{t("settings:ssh.systemOpenssh")}</option>
							</select>
						</div>
						<textarea
							className="provider-key-input min-h-[96px] font-mono text-xs"
							value={targetKnownHost}
							onInput={(e: Event) => setTargetKnownHost(targetValue(e))}
							placeholder={t("settings:ssh.knownHostPlaceholder")}
						/>
						<div className="text-xs text-[var(--muted)]">
							<RichText text={t("settings:ssh.knownHostHint")} />
						</div>
						<button
							type="button"
							className="provider-btn provider-btn-secondary self-start"
							onClick={onScanCreateTargetHost}
							disabled={busyAction === "scan-create-target"}
						>
							{busyAction === "scan-create-target" ? t("settings:ssh.scanning") : t("settings:ssh.scanHostKey")}
						</button>
						{targetAuthMode === "managed" ? (
							<select
								className="provider-key-input"
								value={targetKeyId}
								onInput={(e: Event) => setTargetKeyId(targetValue(e))}
							>
								<option value="">{t("settings:ssh.chooseManagedKey")}</option>
								{keys.map((entry) => (
									<option key={entry.id} value={entry.id}>
										{entry.name}
									</option>
								))}
							</select>
						) : null}
						{targetAuthMode === "managed" && keys.length === 0 ? (
							<div className="text-xs text-[var(--muted)]">{t("settings:ssh.needKey")}</div>
						) : null}
						<label className="text-xs text-[var(--muted)] flex items-center gap-2">
							<input
								type="checkbox"
								checked={targetIsDefault}
								onInput={(e: Event) => setTargetIsDefault(targetChecked(e))}
							/>
							{t("settings:ssh.setDefaultTarget")}
						</label>
						<button
							type="submit"
							className="provider-btn self-start"
							disabled={busyAction === "create-target" || (targetAuthMode === "managed" && keys.length === 0)}
						>
							{busyAction === "create-target" ? t("common:actions.saving") : t("settings:ssh.addTarget")}
						</button>
					</form>

					<div className="flex flex-col gap-2">
						{loadingSsh ? (
							<Loading message={t("settings:ssh.loadingTargets")} />
						) : targets.length === 0 ? (
							<EmptyState message={t("settings:ssh.noTargets")} />
						) : (
							targets.map((entry) => (
								<div className="provider-item" key={entry.id}>
									<div className="flex-1 min-w-0">
										<div className="provider-item-name flex items-center gap-2 flex-wrap">
											<span>{entry.label}</span>
											{entry.is_default ? <Badge label={t("settings:ssh.default")} variant="configured" /> : null}
											<Badge
												label={
													entry.auth_mode === "managed" ? t("settings:ssh.managedKey") : t("settings:ssh.systemSsh")
												}
											/>
											{entry.known_host ? (
												<Badge label={t("settings:ssh.hostPinned")} variant="configured" />
											) : (
												<Badge label={t("settings:ssh.globalKnownHosts")} variant="warning" />
											)}
										</div>
										<div className="text-xs text-[var(--muted)] break-all">
											{entry.target}
											{entry.port ? `:${entry.port}` : ""}
										</div>
										<div className="text-xs text-[var(--muted)]">
											{entry.key_name
												? t("settings:ssh.keyName", { name: entry.key_name })
												: t("settings:ssh.localConfig")}
										</div>
										{testResults[entry.id] ? (
											<div className="mt-1">
												<div
													className={`text-xs ${testResults[entry.id].reachable ? "text-[var(--accent)]" : "text-[var(--error)]"}`}
												>
													{testResults[entry.id].reachable
														? t("settings:ssh.reachable")
														: t("settings:ssh.unreachable")}
												</div>
												{sshFailureHint(testResults[entry.id]) ? (
													<div className="text-xs text-[var(--text-muted)] mt-1">
														{t("settings:ssh.hint", { hint: sshFailureHint(testResults[entry.id]) })}
													</div>
												) : null}
											</div>
										) : null}
									</div>
									<div className="flex flex-col gap-2">
										<button
											type="button"
											className="provider-btn provider-btn-secondary"
											onClick={() => onTestTarget(entry.id)}
											disabled={busyAction === `test-target:${entry.id}`}
										>
											{busyAction === `test-target:${entry.id}`
												? t("settings:ssh.testing")
												: t("settings:config.testBtn")}
										</button>
										<button
											type="button"
											className="provider-btn provider-btn-secondary"
											onClick={() => onScanAndPinTarget(entry)}
											disabled={busyAction === `pin-target:${entry.id}`}
										>
											{busyAction === `pin-target:${entry.id}`
												? t("settings:ssh.scanning")
												: entry.known_host
													? t("settings:ssh.refreshPin")
													: t("settings:ssh.scanPin")}
										</button>
										{entry.known_host ? (
											<button
												type="button"
												className="provider-btn provider-btn-secondary"
												onClick={() => onClearTargetPin(entry)}
												disabled={busyAction === `clear-pin:${entry.id}`}
											>
												{busyAction === `clear-pin:${entry.id}`
													? t("settings:ssh.clearing")
													: t("settings:ssh.clearPin")}
											</button>
										) : null}
										{entry.is_default ? null : (
											<button
												type="button"
												className="provider-btn provider-btn-secondary"
												onClick={() => onSetDefaultTarget(entry.id)}
												disabled={busyAction === `default-target:${entry.id}`}
											>
												{t("settings:ssh.makeDefault")}
											</button>
										)}
										<button
											type="button"
											className="provider-btn provider-btn-danger"
											onClick={() => onDeleteTarget(entry.id)}
											disabled={busyAction === `delete-target:${entry.id}`}
										>
											{busyAction === `delete-target:${entry.id}`
												? t("settings:ssh.deleting")
												: t("common:actions.delete")}
										</button>
									</div>
								</div>
							))
						)}
					</div>
				</div>
			)}
		</div>
	);
}
