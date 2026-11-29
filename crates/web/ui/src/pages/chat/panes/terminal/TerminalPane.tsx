// ── Terminal pane: shells in the session's workspace ────────

import { useCallback, useEffect, useState } from "preact/hooks";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { closeTab, listTabs, openTab, type TerminalTab } from "./api";
import { TerminalView } from "./TerminalView";

/** Auto-opened first tabs in flight, so a pane mounted twice opens one shell. */
const autoOpening = new Map<string, Promise<TerminalTab[]>>();

function firstTabs(sessionKey: string, tabs: TerminalTab[], canWrite: boolean): Promise<TerminalTab[]> {
	if (tabs.length > 0 || !canWrite) return Promise.resolve(tabs);
	let pending = autoOpening.get(sessionKey);
	if (!pending) {
		pending = openTab(sessionKey)
			.then((tab) => [tab])
			.finally(() => autoOpening.delete(sessionKey));
		autoOpening.set(sessionKey, pending);
	}
	return pending;
}

type Status = { kind: "loading" } | { kind: "ready" } | { kind: "error"; message: string };

export function TerminalPane({ sessionKey, visible }: PaneContext) {
	const { t } = useTranslation("panes");
	const [tabs, setTabs] = useState<TerminalTab[]>([]);
	const [active, setActive] = useState<string | null>(null);
	const [canWrite, setCanWrite] = useState(false);
	const [cwd, setCwd] = useState<string | null>(null);
	const [status, setStatus] = useState<Status>({ kind: "loading" });

	const addTab = useCallback(async () => {
		try {
			const tab = await openTab(sessionKey);
			setTabs((current) => [...current, tab]);
			setActive(tab.id);
			setStatus({ kind: "ready" });
		} catch (error) {
			setStatus({ kind: "error", message: (error as Error).message });
		}
	}, [sessionKey]);

	useEffect(() => {
		let cancelled = false;
		setStatus({ kind: "loading" });
		setTabs([]);
		setActive(null);
		listTabs(sessionKey)
			.then((response) => {
				if (cancelled) return;
				setCanWrite(response.canWrite);
				setCwd(response.cwd);
				return firstTabs(sessionKey, response.tabs, response.canWrite);
			})
			.then((opened) => {
				if (cancelled || !opened) return;
				setTabs(opened);
				setActive(opened[0]?.id ?? null);
				setStatus({ kind: "ready" });
			})
			.catch((error: Error) => {
				if (!cancelled) setStatus({ kind: "error", message: error.message });
			});
		return () => {
			cancelled = true;
		};
	}, [sessionKey]);

	const removeTab = (id: string, kill: boolean) => {
		if (kill) void closeTab(sessionKey, id).catch(() => undefined);
		setTabs((current) => {
			const rest = current.filter((tab) => tab.id !== id);
			setActive((selected) => (selected === id ? (rest[rest.length - 1]?.id ?? null) : selected));
			return rest;
		});
	};

	return (
		<div className="side-pane side-pane--terminal">
			<div className="side-pane__bar">
				<div className="side-pane__subtabs" role="tablist" aria-label={t("terminalTabs")}>
					{tabs.map((tab) => (
						<span key={tab.id} className={`side-subtab ${tab.id === active ? "is-active" : ""}`}>
							<button
								type="button"
								role="tab"
								aria-selected={tab.id === active}
								className="side-subtab__label"
								onClick={() => setActive(tab.id)}
							>
								{tab.title}
							</button>
							{canWrite ? (
								<button
									type="button"
									className="side-subtab__close"
									aria-label={t("closeTerminal", { title: tab.title })}
									onClick={() => removeTab(tab.id, true)}
								>
									<span className="an-i an-i-x an-i--sm" aria-hidden="true" />
								</button>
							) : null}
						</span>
					))}
				</div>
				{canWrite ? (
					<button
						type="button"
						className="an-btn an-btn--ghost an-btn--sm an-btn--icon"
						aria-label={t("newTerminal")}
						title={t("newTerminal")}
						onClick={() => void addTab()}
					>
						<span className="an-i an-i-plus an-i--sm" aria-hidden="true" />
					</button>
				) : null}
			</div>
			{cwd ? (
				<div className="side-pane__path" title={cwd}>
					{cwd}
				</div>
			) : null}
			{status.kind === "error" ? (
				<p className="side-pane__notice" role="alert">
					{status.message}
				</p>
			) : null}
			{status.kind === "ready" && tabs.length === 0 ? (
				<p className="side-pane__notice">{canWrite ? t("noTerminal") : t("terminalReadOnly")}</p>
			) : null}
			<div className="side-pane__body side-pane__body--flush">
				{tabs.map((tab) => (
					<div key={tab.id} className="side-terminal-slot" hidden={tab.id !== active}>
						<TerminalView
							sessionKey={sessionKey}
							tabId={tab.id}
							title={tab.title}
							canWrite={canWrite}
							visible={visible && tab.id === active}
							onExit={() => removeTab(tab.id, false)}
						/>
					</div>
				))}
			</div>
		</div>
	);
}
