// ── Terminal pane: shells in the session's workspace ────────

import { useCallback, useEffect, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { RetryNotice } from "../../../../components/ui/Failures";
import { IconButton } from "../../../../components/ui/IconButton";
import { PathText } from "../../../../components/ui/PathText";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { TabBar, TabPanel } from "../../../../components/ui/Tabs";
import type { PaneContext } from "../../../../contrib/panes";
import { useTranslation } from "../../../../i18n";
import { reasonOf } from "../../../../refusal";
import { closeTab, folderOf, listTabs, numberTabs, openTab, type TerminalTab } from "./api";
import { TerminalView } from "./TerminalView";

const TABS = "side-terminal";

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
			setStatus({ kind: "error", message: reasonOf(error) });
		}
	}, [sessionKey]);

	const load = useCallback(() => {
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
				if (!cancelled) setStatus({ kind: "error", message: reasonOf(error) });
			});
		return () => {
			cancelled = true;
		};
	}, [sessionKey]);

	useEffect(load, [load]);

	const removeTab = (id: string, kill: boolean) => {
		if (kill) void closeTab(sessionKey, id).catch(() => undefined);
		setTabs((current) => {
			const rest = current.filter((tab) => tab.id !== id);
			setActive((selected) => (selected === id ? (rest[rest.length - 1]?.id ?? null) : selected));
			return rest;
		});
	};

	/** Chosen by a click or Enter: what is typed next is for the shell. */
	const enterTab = (id: string) => {
		setActive(id);
		requestAnimationFrame(() => document.getElementById(`${TABS}-panel-${id}`)?.querySelector("textarea")?.focus());
	};

	const newTerminal = canWrite ? (
		<Button size="sm" icon="plus" onClick={() => void addTab()}>
			{t("newTerminal")}
		</Button>
	) : undefined;
	const isEmpty = tabs.length === 0;
	const numbers = numberTabs(tabs);
	// The line of the path says it for the tab in front; the others need it once they differ.
	const inOneFolder = tabs.every((tab) => tab.cwd === tabs[0]?.cwd);
	const nameOf = (tab: TerminalTab) => {
		const name = t(tab.sandbox ? "sandboxNumber" : "terminalNumber", { number: numbers.get(tab.id) });
		return inOneFolder || !tab.cwd ? name : `${name} · ${folderOf(tab)}`;
	};

	return (
		<div className="side-pane">
			{isEmpty ? null : (
				<div className="side-tabs">
					<TabBar
						size="sm"
						className="self-stretch"
						label={t("terminalTabs")}
						idBase={TABS}
						tabs={tabs.map((tab) => ({
							id: tab.id,
							label: nameOf(tab),
							onClose: canWrite ? () => removeTab(tab.id, true) : undefined,
							closeLabel: t("closePane", { title: nameOf(tab) }),
						}))}
						active={active}
						activation="manual"
						onChange={enterTab}
					/>
					{canWrite ? <IconButton icon="plus" label={t("newTerminal")} onClick={() => void addTab()} /> : null}
				</div>
			)}
			{cwd && isEmpty ? (
				<div className="side-pane__path">
					<PathText path={cwd} />
				</div>
			) : null}
			{status.kind === "loading" ? <Loading block /> : null}
			{status.kind === "error" ? (
				<RetryNotice compact className="side-pane__notice" onRetry={isEmpty ? load : () => void addTab()}>
					{status.message}
				</RetryNotice>
			) : null}
			{status.kind === "ready" && isEmpty ? (
				<EmptyState icon="terminal" title={t("noTerminal")} action={newTerminal}>
					{canWrite ? undefined : t("terminalReadOnly")}
				</EmptyState>
			) : null}
			{tabs.map((tab) => (
				<TabPanel key={tab.id} idBase={TABS} tab={tab.id} className="side-terminal-slot" hidden={tab.id !== active}>
					<TerminalView
						sessionKey={sessionKey}
						tabId={tab.id}
						title={tab.title}
						name={nameOf(tab)}
						cwd={tab.cwd}
						canWrite={canWrite}
						visible={visible && tab.id === active}
						onExit={() => removeTab(tab.id, false)}
					/>
				</TabPanel>
			))}
		</div>
	);
}
