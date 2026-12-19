// ── Side pane and diff view shared by the learning tabs ───────

import type { ComponentChildren, VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Actions } from "../../../components/ui/Card";
import { IconButton } from "../../../components/ui/IconButton";
import { useTranslation } from "../../../i18n";

interface DiffViewProps {
	diff: string;
	label: string;
}

function lineClass(line: string): string | undefined {
	if (/^(\+\+\+|---|@@)/.test(line)) return "is-head";
	if (line.startsWith("+")) return "is-added";
	if (line.startsWith("-")) return "is-removed";
	return undefined;
}

export function DiffView({ diff, label }: DiffViewProps): VNode {
	const { t } = useTranslation("learning");
	const lines = diff.replace(/\n$/, "").split("\n");
	if (!diff.trim()) return <p className="text-small text-ink-muted">{t("diff.empty")}</p>;
	return (
		<figure className="m-0" aria-label={label}>
			<pre className="learning-diff" data-testid="learning-diff">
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
	// Before the paint, as a field of the pane takes the focus then: its Escape is already for the pane.
	useLayoutEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented) onClose();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);
	const paneRef = useRef<HTMLElement>(null);
	const opener = useRef(document.activeElement).current;
	// A layout effect: the others are cleaned up once the pane is gone, and the focus with it.
	useLayoutEffect(
		() => () => {
			const isInside = paneRef.current?.contains(document.activeElement);
			if (isInside && opener instanceof HTMLElement && opener.isConnected) opener.focus();
		},
		[],
	);
	return (
		<aside ref={paneRef} className="learning-pane" aria-label={title}>
			<div className="learning-pane-header">
				<h3 className="font-display min-w-0 break-words text-heading text-ink-strong">{title}</h3>
				<IconButton icon="x" size="md" label={t("common:actions.close")} onClick={onClose} />
			</div>
			<div className="learning-pane-body">{children}</div>
			{footer ? (
				<footer className="learning-pane-footer">
					<Actions align="end">{footer}</Actions>
				</footer>
			) : null}
		</aside>
	);
}
