// ── Sandbox of the session, in the chat header ───────────────

import type { VNode } from "preact";
import { useEffect } from "preact/hooks";
import { ChipButton } from "../../../components/ui/Chip";
import { MenuButton, type MenuItem, type MenuSpec, openContextMenu, openMenuState } from "../../../components/ui/Menu";
import { t, useTranslation } from "../../../i18n";
import {
	type CachedImage,
	DEFAULT_IMAGE,
	fetchSandboxChoices,
	refreshAvailableBackends,
	type SandboxBackend,
	type SandboxChoices,
	sandboxEnabled,
	sandboxImage,
	sandboxRuntimeAvailable,
	selectSandboxBackend,
	selectSandboxImage,
	toggleSandbox,
} from "../../../sandbox";
import { backendName } from "../../../sandbox-backends";
import * as S from "../../../state";

const HASH_LENGTH = 12;

/** Keeps the name of `repo:0123456789abcdef`, and both ends of its hash. */
function shortImage(tag: string): string {
	const shorten = (text: string): string => `${text.slice(0, 6)}…${text.slice(-6)}`;
	const hash = tag.lastIndexOf(":") + 1;
	if (hash > 0) return tag.length - hash > HASH_LENGTH ? tag.slice(0, hash) + shorten(tag.slice(hash)) : tag;
	return tag.length > 2 * HASH_LENGTH ? shorten(tag) : tag;
}

interface SandboxChipProps {
	/** Where there is no room for the text of the chip. */
	iconOnly?: boolean;
}

export function SandboxToggle({ iconOnly }: SandboxChipProps): VNode {
	const { t: chatT } = useTranslation("chat");
	useEffect(refreshAvailableBackends, []);
	const available = sandboxRuntimeAvailable();
	const enabled = available && sandboxEnabled.value;
	const state = enabled ? chatT("sandboxed") : chatT("sandboxDirect");
	return (
		<ChipButton
			id="sandboxToggle"
			icon={enabled ? "lock" : "lock-open"}
			iconOnly={iconOnly}
			pressed={enabled}
			label={chatT("sandboxState", { state })}
			title={iconOnly ? undefined : chatT("sandboxToggleTooltip")}
			disabledReason={available ? undefined : chatT("sandboxDisabledHint")}
			onClick={() => void toggleSandbox()}
		>
			{state}
		</ChipButton>
	);
}

/** The same in the menu of the session, where the header has no room. */
export function sandboxMenuItem(): MenuItem {
	const available = sandboxRuntimeAvailable();
	const enabled = available && sandboxEnabled.value;
	return {
		id: "sandbox",
		label: t("chat:sandboxToggleTooltip"),
		description: enabled ? t("chat:sandboxed") : t("chat:sandboxDirect"),
		icon: enabled ? "lock" : "lock-open",
		disabled: !available,
		title: available ? undefined : t("chat:sandboxDisabledHint"),
		onSelect: () => void toggleSandbox(),
	};
}

function backendItem(backend: SandboxBackend, index: number): MenuItem {
	return {
		id: `backend:${backend.id}`,
		heading: index === 0 ? t("settings:memory.backendHeading") : undefined,
		label: backendName(backend),
		icon: backend.kind === "remote" ? "globe" : undefined,
		checked: backend.id === S.sessionSandboxBackend,
		onSelect: () => void selectSandboxBackend(backend.id),
	};
}

function imageItem({ tag, skill_name, size }: CachedImage, index: number): MenuItem {
	return {
		id: `image:${tag}`,
		heading: index === 0 ? t("chat:sandbox.image") : undefined,
		label: shortImage(tag),
		title: tag,
		description: [skill_name, size].filter(Boolean).join(" · ") || undefined,
		checked: tag === (sandboxImage.value ?? DEFAULT_IMAGE),
		onSelect: () => void selectSandboxImage(tag === DEFAULT_IMAGE ? null : tag),
	};
}

function sandboxMenu(choices: SandboxChoices | null): MenuSpec {
	const label = t("chat:sandboxImageTooltip");
	if (!choices) return { label, items: [{ id: "loading", label: t("common:status.loading"), disabled: true }] };
	const { backends, images } = choices;
	const others = images.filter((image) => image.tag !== DEFAULT_IMAGE);
	return { label, items: [...backends.map(backendItem), ...[{ tag: DEFAULT_IMAGE }, ...others].map(imageItem)] };
}

/** Null until the first answer. */
let known: SandboxChoices | null = null;
let asked: Promise<void> | null = null;

function refreshChoices(): Promise<void> {
	asked ??= fetchSandboxChoices()
		.then((choices) => {
			known = choices;
		})
		.finally(() => {
			asked = null;
		});
	return asked;
}

/**
 * Opens with what is known: a list that changes under the pointer or the focus makes one pick the wrong row, so
 * what the server says meanwhile is for the next opening. Only the loading row gives way to the list.
 */
function sandboxMenuOf(button: HTMLElement): MenuSpec {
	const wasUnknown = !known;
	void refreshChoices().then(() => {
		const open = openMenuState.value;
		const menu = sandboxMenu(known);
		if (wasUnknown && open?.returnFocus === button && open.label === menu.label) {
			openContextMenu(menu, button, { returnFocus: button });
		}
	});
	return sandboxMenu(known);
}

/** The same choice in the menu of the session, where the header has no room. */
export function sandboxImageMenuItem(): MenuItem {
	const available = sandboxRuntimeAvailable();
	return {
		id: "sandbox-image",
		label: t("chat:sandboxImageTooltip"),
		description: available ? shortImage(sandboxImage.value ?? DEFAULT_IMAGE) : t("chat:sandboxUnavailable"),
		icon: "box",
		disabled: !available,
		onSelect: () => {
			const button = document.activeElement as HTMLElement;
			openContextMenu(sandboxMenuOf(button), button, { returnFocus: button });
		},
	};
}

export function SandboxImagePicker({ iconOnly }: SandboxChipProps): VNode {
	const { t: chatT } = useTranslation("chat");
	if (!sandboxRuntimeAvailable()) {
		return (
			<ChipButton
				id="sandboxImageBtn"
				icon="box"
				popup="menu"
				iconOnly={iconOnly}
				disabledReason={chatT("sandboxDisabledHint")}
			>
				{chatT("sandboxUnavailable")}
			</ChipButton>
		);
	}

	const image = sandboxImage.value ?? DEFAULT_IMAGE;
	const name = chatT("common:labels.nameAndValue", { name: chatT("sandboxImageTooltip"), value: image });
	return (
		<MenuButton
			id="sandboxImageBtn"
			chip="default"
			icon="box"
			iconOnly={iconOnly}
			label={name}
			title={name}
			// The answer is often there before the click.
			onPointerEnter={() => void refreshChoices()}
			getMenu={() => sandboxMenuOf(document.getElementById("sandboxImageBtn") as HTMLElement)}
		>
			{shortImage(image)}
		</MenuButton>
	);
}
