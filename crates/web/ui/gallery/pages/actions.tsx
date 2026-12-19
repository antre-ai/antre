import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button, ButtonLink } from "../../src/components/ui/Button";
import type { ButtonSize, ButtonVariant } from "../../src/components/ui/button-class";
import { Actions } from "../../src/components/ui/Card";
import { Combobox } from "../../src/components/ui/Combobox";
import { CopyButton, CopyField } from "../../src/components/ui/CopyButton";
import { ExternalLink } from "../../src/components/ui/ExternalLink";
import { FileButton, useFilePicker } from "../../src/components/ui/Files";
import { IconButton, IconLink } from "../../src/components/ui/IconButton";
import { Input } from "../../src/components/ui/Input";
import { Kbd } from "../../src/components/ui/Kbd";
import { MenuButton, type MenuSpec, mountContextMenuHost } from "../../src/components/ui/Menu";
import { FormMessage } from "../../src/components/ui/Notice";
import { SaveButton, useSaveState } from "../../src/components/ui/SaveButton";
import { Segmented } from "../../src/components/ui/Segmented";
import { Select } from "../../src/components/ui/Select";
import { TabBar } from "../../src/components/ui/Tabs";
import { ToastHost } from "../../src/ui";
import { Section, Show } from "../show";

const VARIANTS: ButtonVariant[] = ["primary", "neutral", "ghost", "danger", "link"];
const SIZES: ButtonSize[] = ["sm", "md", "lg"];
const noop = (): void => undefined;

const SIDES = [
	{ value: "left", label: "Left" },
	{ value: "right", label: "Right" },
];
const PLACES = [
	{ value: "here", label: "Here" },
	{ value: "there", label: "There" },
];

const menu = (): MenuSpec => ({
	label: "Export",
	items: [
		{ id: "pdf", label: "As PDF", icon: "file", onSelect: noop },
		{ id: "png", label: "As image", icon: "image", onSelect: noop },
	],
});

const PROPOSAL = "Open the pull request and wait for the checks before merging it into the main branch";

/** Buttons whose labels an agent wrote. */
function Proposals(): VNode {
	return (
		<>
			<Show title='longLabel="cut": the whole text is in the tooltip; "wrap"' as="stack">
				<div className="g-narrow g-stack" data-testid="long-labels">
					<Actions>
						<Button variant="primary" size="sm" longLabel="cut">
							{PROPOSAL}
						</Button>
						<Button size="sm" longLabel="cut">
							Stop here
						</Button>
					</Actions>
					<div className="an-row">
						<Button icon="branch" longLabel="cut">
							feature/a-branch-with-a-very-long-name-written-by-an-agent
						</Button>
						<Button>Merge</Button>
					</div>
					<div className="an-row">
						<Button longLabel="wrap">{PROPOSAL}</Button>
					</div>
				</div>
			</Show>
			<Show title="By itself: cut where its container ends, on several lines in Actions" as="stack">
				<div className="g-narrow g-stack">
					<div>
						<Button>{PROPOSAL}</Button>
					</div>
					<Actions>
						<Button>{PROPOSAL}</Button>
					</Actions>
				</div>
			</Show>
		</>
	);
}

function FilesPicked(): VNode {
	const [names, setNames] = useState<string[]>([]);
	const take = (files: File[]): void => setNames(files.map((file) => file.name));
	const image = useFilePicker({ accept: "image/*", multiple: true, onPick: take, inputLabel: "Images" });
	return (
		<Show title="FileButton, a folder, and useFilePicker for an icon button" sameHeight>
			<FileButton multiple onPick={take} inputLabel="Files">
				Add files
			</FileButton>
			<FileButton folder icon="folder" onPick={take} inputLabel="Folder">
				Add a folder
			</FileButton>
			<FileButton busy onPick={take} inputLabel="Files being sent">
				Sending…
			</FileButton>
			<IconButton icon="paperclip" size="md" label="Attach images" onClick={image.open} />
			{image.input}
			<output data-testid="picked">{names.join(", ")}</output>
		</Show>
	);
}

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

/** A save that fails two steps too late: its form is already gone. */
function LateForm(): VNode {
	const save = useSaveState("Memory");
	return (
		<Actions>
			<SaveButton
				saving={save.saving}
				onClick={() => {
					save.reset();
					save.setSaving(true);
					setTimeout(() => {
						save.setSaving(false);
						save.setError("The disk is full.");
					}, 600);
				}}
				label="Save the memory"
			/>
			<FormMessage error={save.error} />
		</Actions>
	);
}

function Leaving(): VNode {
	const [left, setLeft] = useState(false);
	return (
		<>
			{left ? <span className="an-hint">The form is gone.</span> : <LateForm />}
			<Button onClick={() => setLeft(!left)}>{left ? "Come back" : "Leave the form"}</Button>
			<ToastHost />
		</>
	);
}

function PublishMenu(): VNode {
	const [busy, setBusy] = useState(false);
	const label = busy ? "Publishing…" : "Publish";
	const getMenu = (): MenuSpec => ({
		label,
		items: [{ id: "private", label: "Only for me", icon: "lock", onSelect: () => setBusy(true) }],
	});
	return (
		<MenuButton busy={busy} label={label} getMenu={getMenu} variant="primary" icon="upload">
			{label}
		</MenuButton>
	);
}

export function ActionsPage(): VNode {
	if (!document.getElementById("contextMenuHost")) mountContextMenuHost();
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
				<Show title="block" as="stack">
					<div className="g-narrow">
						<Button variant="primary" block>
							Sign in
						</Button>
					</div>
				</Show>
				<Proposals />
			</Section>
			<Section name="ButtonLink, ExternalLink">
				<Show title="A link that looks like a button; external opens a new tab and shows the arrow">
					<ButtonLink href="#button">Open the settings</ButtonLink>
					<ButtonLink href="#button" variant="primary">
						Go to the chat
					</ButtonLink>
					<ButtonLink href="https://example.com" external size="sm">
						Documentation
					</ButtonLink>
					<ButtonLink href="#button" variant="link">
						Learn more
					</ButtonLink>
				</Show>
				<Show title="ExternalLink, in a text" as="stack">
					<p className="an-type-body">
						Create a key in the <ExternalLink href="https://example.com">console of the provider</ExternalLink>, then
						paste it here.
					</p>
					<div className="g-select" data-testid="links">
						<p>
							<ExternalLink href="https://example.com">How to write a skill of your own for the agents</ExternalLink>
						</p>
						<p>
							<ExternalLink href="https://example.com">
								https://example.com/an/address/that/is/longer/than/the/place/it/has/in/this/text
							</ExternalLink>
						</p>
						<p>
							<ExternalLink href="https://example.com">
								The source of <code className="an-mono">crates/web/ui/README.md</code>
							</ExternalLink>
						</p>
					</div>
				</Show>
			</Section>
			<Section name="FileButton">
				<FilesPicked />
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
					<PublishMenu />
					<MenuButton busy label="Actions for a row at work" getMenu={menu} />
					<MenuButton disabledReason="Nothing to export yet" label="Export all" getMenu={menu}>
						Export all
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
					<Select aria-label="Place" value="here" onChange={noop} options={PLACES} className="g-short" />
					<Segmented label="Side" value="left" onChange={noop} options={SIDES} />
					<TabBar
						label="Views"
						active="left"
						onChange={noop}
						tabs={SIDES.map(({ value, label }) => ({ id: value, label }))}
					/>
				</Show>
				<Show title='size="sm"' sameHeight>
					<Input aria-label="Name" value="Atlas" size="sm" className="g-narrow" />
					<Button size="sm" variant="primary">
						Save
					</Button>
					<Button size="sm">Cancel</Button>
					<IconButton icon="trash" label="Delete" tone="danger" />
					<Select aria-label="Place" size="sm" value="here" onChange={noop} options={PLACES} className="g-short" />
					<Combobox aria-label="Agent" size="sm" value="here" onChange={noop} options={PLACES} />
					<Segmented label="Side" size="sm" value="left" onChange={noop} options={SIDES} />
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
				<Show title="useSaveState: a failure that comes once its form has left the page is said in a toast">
					<Leaving />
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
