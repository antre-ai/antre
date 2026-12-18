import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button, ButtonLink } from "../../src/components/ui/Button";
import type { ButtonSize, ButtonVariant } from "../../src/components/ui/button-class";
import { Actions } from "../../src/components/ui/Card";
import { CopyButton, CopyField } from "../../src/components/ui/CopyButton";
import { IconButton, IconLink } from "../../src/components/ui/IconButton";
import { Input } from "../../src/components/ui/Input";
import { Kbd } from "../../src/components/ui/Kbd";
import { MenuButton, type MenuSpec } from "../../src/components/ui/Menu";
import { SaveButton } from "../../src/components/ui/SaveButton";
import { Section, Show } from "../show";

const VARIANTS: ButtonVariant[] = ["primary", "neutral", "ghost", "danger", "link"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];
const noop = (): void => undefined;

const menu = (): MenuSpec => ({
	label: "Export",
	items: [
		{ id: "pdf", label: "As PDF", icon: "file", onSelect: noop },
		{ id: "png", label: "As image", icon: "image", onSelect: noop },
	],
});

function Saving(): VNode {
	const [step, setStep] = useState(0);
	return (
		<>
			<SaveButton saving={false} onClick={() => setStep(step + 1)} />
			<SaveButton saving />
			<SaveButton saving={false} saved />
			<SaveButton saving={false} disabledReason="Nothing to save yet" />
		</>
	);
}

export function ActionsPage(): VNode {
	return (
		<>
			<Section name="Button">
				{SIZES.map((size) => (
					<Show key={size} title={`size="${size}"`} sameHeight>
						{VARIANTS.map((variant) => (
							<Button key={variant} variant={variant} size={size}>
								{variant}
							</Button>
						))}
					</Show>
				))}
				<Show title="With an icon, a chevron, a key hint">
					<Button icon="plus">Add a provider</Button>
					<Button iconEnd="chevron-down">Agent</Button>
					<Button icon="refresh" size="sm">
						Refresh
					</Button>
					<Button variant="primary" shortcut="⏎">
						Allow once
					</Button>
				</Show>
				<Show title="disabled, disabledReason (keeps the focus and says why), busy, pressed">
					<Button disabled>Disabled</Button>
					<Button variant="primary" disabled>
						Disabled
					</Button>
					<Button disabledReason="Connect a provider first">Start</Button>
					<Button variant="primary" busy>
						Connecting…
					</Button>
					<Button busy>Testing…</Button>
					<Button pressed>Watching</Button>
					<Button pressed={false}>Not watching</Button>
				</Show>
				<Show title="Actions: what cancels, then the main action, last">
					<Actions align="end">
						<Button variant="ghost">Cancel</Button>
						<Button variant="primary">Save the channel</Button>
					</Actions>
				</Show>
				<Show title="block, and a label longer than its place" as="stack">
					<div className="g-narrow g-stack">
						<Button variant="primary" block>
							Sign in
						</Button>
						<Actions>
							<Button>Open the pull request and wait for the checks before merging it into the main branch</Button>
						</Actions>
					</div>
				</Show>
			</Section>
			<Section name="ButtonLink">
				<Show title="A link that looks like a button; external adds the arrow's meaning in the icon you give">
					<ButtonLink href="#button">Open the settings</ButtonLink>
					<ButtonLink href="#button" variant="primary">
						Go to the chat
					</ButtonLink>
					<ButtonLink href="https://example.com" external iconEnd="external" size="sm">
						Documentation
					</ButtonLink>
					<ButtonLink href="#button" variant="link">
						Learn more
					</ButtonLink>
				</Show>
			</Section>
			<Section name="IconButton">
				{SIZES.map((size) => (
					<Show key={size} title={`size="${size}"`} sameHeight>
						<IconButton icon="refresh" label="Refresh" size={size} />
						<IconButton icon="trash" label="Delete" size={size} tone="danger" />
						<IconButton icon="star" label="Favourite" size={size} tone="active" pressed />
						<IconButton icon="refresh" label="Refreshing" size={size} busy />
						<IconButton icon="send" label="Send" size={size} disabled />
						<IconLink icon="external" label="Open in a new tab" size={size} href="#iconbutton" />
					</Show>
				))}
			</Section>
			<Section name="MenuButton">
				<Show title="The “…” of a row, a button with a text, sizes">
					<MenuButton label="Actions for this row" getMenu={menu} />
					<MenuButton label="Actions for this card" getMenu={menu} size="md" />
					<MenuButton label="Export" getMenu={menu} size="md" icon="download">
						Export
					</MenuButton>
					<MenuButton label="Export" getMenu={menu}>
						Export
					</MenuButton>
				</Show>
			</Section>
			<Section name="One row, one height">
				<Show title="Controls of the same size line up" sameHeight>
					<Input aria-label="Name" value="Atlas" className="g-narrow" />
					<Button variant="primary">Save</Button>
					<Button>Cancel</Button>
					<IconButton icon="trash" label="Delete" size="md" tone="danger" />
				</Show>
				<Show title='size="sm"' sameHeight>
					<Input aria-label="Name" value="Atlas" size="sm" className="g-narrow" />
					<Button size="sm" variant="primary">
						Save
					</Button>
					<Button size="sm">Cancel</Button>
					<IconButton icon="trash" label="Delete" tone="danger" />
				</Show>
			</Section>
			<Section name="CopyButton, CopyField, SaveButton, Kbd">
				<Show title="CopyButton">
					<CopyButton text="antre" />
					<CopyButton text="antre" iconOnly />
					<CopyButton text="antre" size="md" label="Copy the link" />
				</Show>
				<Show title="CopyField" as="stack">
					<CopyField label="install command" value="curl -fsSL https://example.com/install.sh | sh" />
				</Show>
				<Show title="SaveButton: ready, saving, saved, nothing to save">
					<Saving />
				</Show>
				<Show title="Kbd">
					<Kbd>Esc</Kbd>
					<Kbd keys={["Mod", "Shift", "O"]} />
					<Kbd keys={["Shift", "Esc"]} />
					<Kbd keys={["Alt", "Enter"]} />
				</Show>
			</Section>
		</>
	);
}
