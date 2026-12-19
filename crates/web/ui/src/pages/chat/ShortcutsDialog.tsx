// ── Keyboard shortcuts help ─────────────────────────────────

import { Fragment, render, type VNode } from "preact";
import { Dialog } from "../../components/ui/Dialog";
import { Kbd } from "../../components/ui/Kbd";
import { KeyValue } from "../../components/ui/KeyValue";
import { useTranslation } from "../../i18n";
import { SHORTCUTS, type ShortcutSpec, shortcutsHelpOpen } from "./shortcut-keys";

function ShortcutKeys({ spec }: { spec: ShortcutSpec }): VNode {
	const { t } = useTranslation("chat");
	const { join } = spec;
	if (!join) return <Kbd keys={spec.keys} />;
	return (
		<>
			{spec.keys.map((key, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: "Esc Esc" repeats a key.
				<Fragment key={index}>
					{index > 0 ? (
						<span className="text-xs text-ink-muted">
							{t(join === "then" ? "shortcuts.joinThen" : "shortcuts.joinOr")}
						</span>
					) : null}
					<Kbd keys={[key]} />
				</Fragment>
			))}
		</>
	);
}

export function ShortcutsDialog(): VNode {
	const { t } = useTranslation("chat");
	return (
		<Dialog
			open={shortcutsHelpOpen.value}
			onClose={() => {
				shortcutsHelpOpen.value = false;
			}}
			title={t("shortcuts.title")}
		>
			<KeyValue
				items={SHORTCUTS.filter(({ offered }) => offered?.() ?? true).map((spec) => ({
					label: t(`shortcuts.${spec.labelKey}`),
					value: <ShortcutKeys spec={spec} />,
				}))}
			/>
		</Dialog>
	);
}

let mounted = false;

export function mountShortcutsDialog(): void {
	if (mounted) return;
	mounted = true;
	const host = document.createElement("div");
	host.id = "shortcutsDialogHost";
	document.body.appendChild(host);
	render(<ShortcutsDialog />, host);
}
