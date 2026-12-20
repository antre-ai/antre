import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { Badge } from "../../src/components/ui/Badge";
import { Button } from "../../src/components/ui/Button";
import { ChoiceCards } from "../../src/components/ui/ChoiceCards";
import { ComboboxField } from "../../src/components/ui/Combobox";
import { ConfirmDialog, Dialog } from "../../src/components/ui/Dialog";
import { ExternalLink } from "../../src/components/ui/ExternalLink";
import { IconButton } from "../../src/components/ui/IconButton";
import { InlineEdit } from "../../src/components/ui/InlineEdit";
import { TextField } from "../../src/components/ui/Input";
import { List, ListRow } from "../../src/components/ui/List";
import { contextMenuTrigger, MenuButton, type MenuSpec, mountContextMenuHost } from "../../src/components/ui/Menu";
import { FormMessage } from "../../src/components/ui/Notice";
import { OptionList } from "../../src/components/ui/OptionList";
import { TextAreaField } from "../../src/components/ui/Textarea";
import { Toast, ToastRegion } from "../../src/components/ui/Toast";
import { cutTipAttributes } from "../../src/components/ui/Tooltip";
import { Section, Show } from "../show";

const noop = (): void => undefined;
const LONG_COMMAND =
	"docker run --rm --volume /srv/backups:/backups --env MODE=full antre/backup:latest --network none";
const LONG_PROMPT = "Prove the next link of the chain. ".repeat(80);
type Opened = "form" | "long" | "choices" | "palette" | "confirm" | "danger" | "busy" | null;

const menu = (): MenuSpec => ({
	label: "Release notes",
	items: [
		{ id: "rename", label: "Rename", icon: "edit", shortcut: "F2", onSelect: noop },
		{ id: "pin", label: "Pin", icon: "pin", onSelect: noop },
		{ id: "copy", label: "Copy the link", icon: "link", disabledReason: "The chat is not shared.", onSelect: noop },
		{ id: "up", label: "Move up", icon: "arrow-up", disabled: true, onSelect: noop },
		{ id: "low", heading: "Effort", label: "Low", checked: false, description: "Fast answers.", onSelect: noop },
		{ id: "high", label: "High", checked: true, badge: "New", description: "Takes its time.", onSelect: noop },
		{ id: "docs", label: "Documentation", icon: "external", href: "https://example.com", separatorBefore: true },
		{ id: "delete", label: "Delete", icon: "trash", danger: true, separatorBefore: true, onSelect: noop },
	],
});

const MODELS = Array.from({ length: 24 }, (_, index) => ({
	value: `model-${index}`,
	label: `Model ${index + 1}`,
	meta: index % 2 ? "Ollama" : "Anthropic",
}));

function FormDialog({ open, onClose, long }: { open: boolean; onClose: () => void; long?: boolean }): VNode {
	const [name, setName] = useState("Support");
	const [model, setModel] = useState("model-2");
	return (
		<Dialog
			open={open}
			onClose={onClose}
			title={long ? "Edit the channel" : "Add a channel"}
			subtitle="Telegram"
			onSubmit={onClose}
			message={long ? <FormMessage error="The channel was not saved." reason="The token was revoked." /> : undefined}
			footerStart={long ? <Button variant="danger">Delete</Button> : undefined}
			footer={
				<>
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="primary">
						{long ? "Save the channel" : "Add the channel"}
					</Button>
				</>
			}
		>
			<TextField label="Name" value={name} onInput={setName} />
			<ComboboxField label="Model" value={model} onChange={setModel} options={MODELS} />
			{long
				? ["Welcome", "Away", "Error", "Closed", "Limit"].map((kind) => (
						<TextAreaField key={kind} label={`${kind} message`} />
					))
				: null}
		</Dialog>
	);
}

/** What breaks a focus trap: a group at the end, a name edited inside, a question on top. */
function ChoicesDialog({ open, onClose }: { open: boolean; onClose: () => void }): VNode {
	const [access, setAccess] = useState("team");
	const [name, setName] = useState("Atlas");
	const [renaming, setRenaming] = useState(false);
	const [asking, setAsking] = useState(false);
	const nameRef = useRef<HTMLButtonElement>(null);
	return (
		<Dialog open={open} onClose={onClose} title="Project access">
			{renaming ? (
				<InlineEdit
					label="Project name"
					value={name}
					returnFocus={nameRef}
					onCommit={(next) => {
						setName(next);
						setRenaming(false);
					}}
					onCancel={() => setRenaming(false)}
				/>
			) : (
				<Button ref={nameRef} icon="edit" onClick={() => setRenaming(true)}>
					{name}
				</Button>
			)}
			<Button onClick={() => setAsking(true)}>Leave</Button>
			<ChoiceCards
				label="Who can see it"
				value={access}
				onChange={setAccess}
				options={[
					{ value: "me", title: "Only me" },
					{ value: "team", title: "The team" },
					{ value: "all", title: "Everyone" },
				]}
			/>
			<ConfirmDialog
				open={asking}
				title="Leave the project?"
				confirmLabel="Leave the project"
				onConfirm={() => {
					setAsking(false);
					onClose();
				}}
				onCancel={() => setAsking(false)}
			/>
		</Dialog>
	);
}

export function OverlaysPage(): VNode {
	const [opened, setOpened] = useState<Opened>(null);
	const [toasts, setToasts] = useState(false);
	const close = (): void => setOpened(null);
	if (!document.getElementById("contextMenuHost")) mountContextMenuHost();
	return (
		<>
			<Section name="Dialog">
				<Show title="Dialog">
					<Button onClick={() => setOpened("form")}>Short form</Button>
					<Button onClick={() => setOpened("long")}>Long form</Button>
					<Button onClick={() => setOpened("choices")}>No footer</Button>
					<Button onClick={() => setOpened("palette")}>Command palette</Button>
				</Show>
				<Show title="ConfirmDialog">
					<Button onClick={() => setOpened("confirm")}>Question</Button>
					<Button variant="danger" onClick={() => setOpened("danger")}>
						Cannot be undone
					</Button>
					<Button onClick={() => setOpened("busy")}>Running</Button>
				</Show>
				<FormDialog open={opened === "form"} onClose={close} />
				<FormDialog open={opened === "long"} onClose={close} long />
				<ChoicesDialog open={opened === "choices"} onClose={close} />
				<Dialog bare open={opened === "palette"} onClose={close} title="Find a model">
					<OptionList label="Models" options={MODELS} searchLabel="Search models" onPick={close} />
				</Dialog>
				<ConfirmDialog
					open={opened === "confirm"}
					title="Restart the server?"
					confirmLabel="Restart"
					onConfirm={close}
					onCancel={close}
				>
					Two agents are working. They go on after the restart.
				</ConfirmDialog>
				<ConfirmDialog
					open={opened === "danger" || opened === "busy"}
					danger
					busy={opened === "busy"}
					title="Delete the API key “ci-runner”?"
					confirmLabel="Delete the key"
					onConfirm={close}
					onCancel={close}
				>
					Programs that use it stop working at once. This cannot be undone.
				</ConfirmDialog>
			</Section>
			<Section name="Menu">
				<Show title="From a button, or with a right click or a long press on a row">
					<MenuButton label="Actions for Release notes" getMenu={menu} size="md" />
					<Button {...contextMenuTrigger(menu)}>Right click here</Button>
					<MenuButton chip="warn" icon="shield" label="Permissions: accept edits" getMenu={menu}>
						Accept edits
					</MenuButton>
				</Show>
				<Show title="On a row that opens" as="stack">
					<List label="Chats">
						<ListRow {...contextMenuTrigger(menu)} title="Weekly report" onSelect={noop} />
					</List>
				</Show>
			</Section>
			<Section name="Tooltip">
				<Show title="On hover and on keyboard focus">
					<IconButton icon="refresh" label="Refresh" size="md" />
					<Button disabledReason="Connect a provider first">Start</Button>
				</Show>
				<Show title="On a text that is cut, and only then" as="stack">
					<div data-testid="cut-texts" className="max-w-xs">
						{["Short enough", "Read every change of the branch, then say in one page what it does"].map((text) => (
							<div key={text} className="truncate" {...cutTipAttributes(text)}>
								{text}
							</div>
						))}
						<div className="line-clamp-2" {...cutTipAttributes(LONG_COMMAND)}>
							{LONG_COMMAND}
						</div>
						<div className="truncate" {...cutTipAttributes(LONG_PROMPT)}>
							{LONG_PROMPT}
						</div>
						<List label="Commands">
							<ListRow
								title={
									<span className="line-clamp-2" {...cutTipAttributes(LONG_COMMAND)}>
										{LONG_COMMAND}
									</span>
								}
								meta="Running for 2 min"
								onSelect={noop}
							/>
						</List>
						<ComboboxField
							label="Voice"
							value="long"
							onChange={noop}
							options={[
								{
									value: "long",
									label: "A warm and slow voice for long stories in the evening",
									meta: "ElevenLabs multilingual v3, from your own recordings",
								},
								{ value: "short", label: "Alloy", meta: "OpenAI" },
							]}
						/>
					</div>
				</Show>
				<Show title="On a badge and a link, when it says more than their text">
					<Badge tone="warn" title="Retires on Dec 11, 2026">
						Deprecated
					</Badge>
					<ExternalLink href="https://example.com/map" title="Open “Tartine Bakery” in maps">
						Tartine Bakery
					</ExternalLink>
				</Show>
			</Section>
			<Section name="ToastRegion">
				<Show title="Bottom right, the bottom edge on phones">
					<Button onClick={() => setToasts(!toasts)}>Show the toasts</Button>
				</Show>
				<ToastRegion>
					{toasts ? (
						<>
							<Toast tone="ok" title="Channel saved" onDismiss={() => setToasts(false)} />
							<Toast
								tone="info"
								title="Chat archived"
								action={{ label: "Undo", onClick: noop }}
								onDismiss={() => setToasts(false)}
							/>
						</>
					) : null}
				</ToastRegion>
			</Section>
		</>
	);
}
