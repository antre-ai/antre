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
	setSandbox,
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

interface SandboxPlaceProps extends SandboxChipProps {
	/** The chip of the image is not on screen: this menu offers its choices too. */
	withImage?: boolean;
}

const isSandboxed = (): boolean => sandboxRuntimeAvailable() && sandboxEnabled.value;

function placeItems(): MenuItem[] {
	const sandboxed = isSandboxed();
	return [
		{
			id: "place:sandbox",
			label: t("chat:sandbox.inside"),
			description: t("chat:sandbox.insideHint"),
			icon: "lock",
			checked: sandboxed,
			onSelect: () => void setSandbox(true),
		},
		{
			id: "place:host",
			label: t("chat:sandbox.outside"),
			description: t("chat:sandbox.outsideHint"),
			icon: "lock-open",
			checked: !sandboxed,
			onSelect: () => void setSandbox(false),
		},
	];
}

export function SandboxChip({ iconOnly, withImage }: SandboxPlaceProps): VNode {
	const { t: chatT } = useTranslation("chat");
	useEffect(refreshAvailableBackends, []);
	const state = isSandboxed() ? chatT("sandboxed") : chatT("sandboxDirect");
	const icon = isSandboxed() ? "lock" : "lock-open";
	const label = chatT("sandboxState", { state });
	if (!sandboxRuntimeAvailable()) {
		return (
			<ChipButton
				id="sandboxToggle"
				icon={icon}
				popup="menu"
				iconOnly={iconOnly}
				label={label}
				disabledReason={chatT("sandboxDisabledHint")}
			>
				{state}
			</ChipButton>
		);
	}
	return (
		<MenuButton
			id="sandboxToggle"
			chip="default"
			icon={icon}
			iconOnly={iconOnly}
			label={label}
			title={iconOnly ? undefined : chatT("sandboxToggleTooltip")}
			onPointerEnter={() => void (withImage && refreshChoices())}
			getMenu={() =>
				withImage
					? sandboxMenuOf(document.getElementById("sandboxToggle") as HTMLElement, placeItems())
					: { label: chatT("sandboxToggleTooltip"), items: placeItems() }
			}
		>
			{state}
		</MenuButton>
	);
}

/** The same choices in the menu of the session, where the header has no room. */
export function sandboxMenuItem(): MenuItem {
	const available = sandboxRuntimeAvailable();
	const sandboxed = isSandboxed();
	return {
		id: "sandbox",
		label: t("chat:sandboxToggleTooltip"),
		description: sandboxed ? t("chat:sandboxed") : t("chat:sandboxDirect"),
		icon: sandboxed ? "lock" : "lock-open",
		disabled: !available,
		title: available ? undefined : t("chat:sandboxDisabledHint"),
		onSelect: () => {
			const button = document.activeElement as HTMLElement;
			openContextMenu(sandboxMenuOf(button, placeItems()), button, { returnFocus: button });
		},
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

function sandboxMenu(choices: SandboxChoices | null, places: MenuItem[]): MenuSpec {
	const label = t(places.length > 0 ? "chat:sandboxToggleTooltip" : "chat:sandboxImageTooltip");
	if (!choices) {
		return { label, items: [...places, { id: "loading", label: t("common:status.loading"), disabled: true }] };
	}
	const { backends, images } = choices;
	const others = images.filter((image) => image.tag !== DEFAULT_IMAGE);
	return {
		label,
		items: [...places, ...backends.map(backendItem), ...[{ tag: DEFAULT_IMAGE }, ...others].map(imageItem)],
	};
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
function sandboxMenuOf(button: HTMLElement, places: MenuItem[] = []): MenuSpec {
	const wasUnknown = !known;
	void refreshChoices().then(() => {
		const open = openMenuState.value;
		const menu = sandboxMenu(known, places);
		if (wasUnknown && open?.returnFocus === button && open.label === menu.label) {
			openContextMenu(menu, button, { returnFocus: button });
		}
	});
	return sandboxMenu(known, places);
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
