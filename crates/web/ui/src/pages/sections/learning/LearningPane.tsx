// ── Side pane and diff view shared by the learning tabs ───────

import type { ComponentChildren, VNode } from "preact";
import { useEffect } from "preact/hooks";
import { useTranslation } from "../../../i18n";

interface DiffViewProps {
	diff: string;
	label: string;
}

function lineClass(line: string): string {
	if (line.startsWith("+++") || line.startsWith("---")) return "tool-diff-line tool-diff-gap";
	if (line.startsWith("@@")) return "tool-diff-line tool-diff-gap";
	if (line.startsWith("+")) return "tool-diff-line tool-diff-add";
	if (line.startsWith("-")) return "tool-diff-line tool-diff-del";
	return "tool-diff-line";
}

export function DiffView({ diff, label }: DiffViewProps): VNode {
	const { t } = useTranslation("learning");
	const lines = diff.replace(/\n$/, "").split("\n");
	if (!diff.trim()) return <p className="text-small text-ink-muted">{t("diff.empty")}</p>;
	return (
		<figure className="m-0" aria-label={label}>
			<pre className="tool-diff learning-diff" data-testid="learning-diff">
				{lines.map((line, index) => (
					<span key={index} className={lineClass(line)}>
						{line || " "}
					</span>
				))}
			</pre>
		</figure>
	);
}

interface LearningPaneProps {
	title: string;
	onClose: () => void;
	children: ComponentChildren;
	footer?: ComponentChildren;
}

/** Detail pane: a right-hand column on desktop, a full-screen sheet on phones. */
export function LearningPane({ title, onClose, children, footer }: LearningPaneProps): VNode {
	const { t } = useTranslation("learning");
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented) onClose();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);
	return (
		<aside className="learning-pane" aria-label={title}>
			<header className="learning-pane-header">
				<h3 className="font-display text-heading text-ink-strong truncate">{title}</h3>
				<button
					type="button"
					className="learning-pane-close"
					onClick={onClose}
					aria-label={t("pane.close")}
					title={t("pane.close")}
				>
					<span className="icon icon-sm icon-x" aria-hidden="true" />
				</button>
			</header>
			<div className="learning-pane-body">{children}</div>
			{footer ? <footer className="learning-pane-footer">{footer}</footer> : null}
		</aside>
	);
}

export function formatWhen(iso: string, locale: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleString(locale || undefined, { dateStyle: "medium", timeStyle: "short" });
}
