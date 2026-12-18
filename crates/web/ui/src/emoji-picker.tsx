// ── Shared emoji picker component ──────────────────────────
//
// Used by page-settings.js and page-onboarding.js.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { EMOJI } from "./components/ui/emoji";
import { t } from "./i18n";

interface EmojiPickerProps {
	value: string;
	onChange: (value: string) => void;
	onSelect?: (emoji: string) => void;
}

export function EmojiPicker({ value, onChange, onSelect }: EmojiPickerProps): VNode {
	const [open, setOpen] = useState(false);
	const wrapRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		function onClick(e: MouseEvent): void {
			if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
		}
		document.addEventListener("mousedown", onClick);
		return () => document.removeEventListener("mousedown", onClick);
	}, [open]);

	return (
		<div class="settings-emoji-field" ref={wrapRef}>
			<input
				type="text"
				class="provider-key-input w-12 px-1 py-1 text-center text-xl"
				value={value || ""}
				onInput={(e: Event) => onChange((e.target as HTMLInputElement).value)}
				placeholder={"\u{1f43e}"}
			/>
			<button type="button" class="provider-btn provider-btn-sm" onClick={() => setOpen(!open)}>
				{open ? t("common:emoji.close") : t("common:emoji.pick")}
			</button>
			{open ? (
				<div class="settings-emoji-picker">
					{EMOJI.map((em: string) => (
						<button
							type="button"
							class={`settings-emoji-btn ${value === em ? "active" : ""}`}
							onClick={() => {
								onChange(em);
								if (onSelect) onSelect(em);
								setOpen(false);
							}}
						>
							{em}
						</button>
					))}
				</div>
			) : null}
		</div>
	);
}
