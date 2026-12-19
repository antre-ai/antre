// ── Sandbox of the session, in the chat header ───────────────

import type { VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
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

export function SandboxToggle(): VNode {
	const { t: chatT } = useTranslation("chat");
	useEffect(refreshAvailableBackends, []);
	const available = sandboxRuntimeAvailable();
	const enabled = available && sandboxEnabled.value;
	return (
		<ChipButton
			id="sandboxToggle"
			icon="lock"
			pressed={enabled}
			title={chatT("sandboxToggleTooltip")}
			disabledReason={available ? undefined : chatT("sandboxDisabledHint")}
			onClick={() => void toggleSandbox()}
		>
			{enabled ? chatT("sandboxed") : chatT("sandboxDirect")}
		</ChipButton>
	);
}

function backendItem(backend: SandboxBackend, index: number): MenuItem {
	return {
		id: `backend:${backend.id}`,
		heading: index === 0 ? t("settings:memory.backendHeading") : undefined,
		label: backendName(backend),
		icon: backend.kind === "remote" ? "globe" : undefined,
		checked: backend.id === S.sessionSandboxBackend,
		onSelect: () => selectSandboxBackend(backend.id),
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

function sandboxMenu({ backends, images }: SandboxChoices): MenuSpec {
	const others = images.filter((image) => image.tag !== DEFAULT_IMAGE);
	return {
		label: t("chat:sandboxImageTooltip"),
		items: [...backends.map(backendItem), ...[{ tag: DEFAULT_IMAGE }, ...others].map(imageItem)],
	};
}

interface SandboxImagePickerProps {
	/** Where there is no room for the name of the image. */
	iconOnly?: boolean;
}

export function SandboxImagePicker({ iconOnly }: SandboxImagePickerProps): VNode {
	const { t: chatT } = useTranslation("chat");
	const known = useRef<SandboxChoices>({ backends: [], images: [] });
	const name = chatT("sandboxImageTooltip");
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

	const openMenu = (): MenuSpec => {
		const button = document.getElementById("sandboxImageBtn");
		void fetchSandboxChoices().then((choices) => {
			known.current = choices;
			// The menu opens with what was known, then shows what there is now.
			const open = openMenuState.value;
			if (button && open && open.returnFocus === button) {
				openContextMenu(sandboxMenu(choices), button, { returnFocus: button });
			}
		});
		return sandboxMenu(known.current);
	};
	const image = sandboxImage.value ?? DEFAULT_IMAGE;
	return (
		<MenuButton
			id="sandboxImageBtn"
			chip="default"
			icon="box"
			iconOnly={iconOnly}
			label={`${name}: ${image}`}
			title={`${name}: ${image}`}
			getMenu={openMenu}
		>
			{shortImage(image)}
		</MenuButton>
	);
}
