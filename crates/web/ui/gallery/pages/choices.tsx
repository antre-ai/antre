import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge } from "../../src/components/ui/Badge";
import { Checkbox, RadioGroup, Switch } from "../../src/components/ui/Checkbox";
import { ActionCards, type Choice, ChoiceCards, MultiChoiceCards } from "../../src/components/ui/ChoiceCards";
import { IconButton } from "../../src/components/ui/IconButton";
import { contextMenuTrigger, mountContextMenuHost } from "../../src/components/ui/Menu";
import { Segmented } from "../../src/components/ui/Segmented";
import { TabBar, TabPanel } from "../../src/components/ui/Tabs";
import { Section, Show } from "../show";

const noop = (): void => undefined;

const BACKENDS: Choice<string>[] = [
	{
		value: "docker",
		title: "Docker",
		icon: "box",
		meta: "Each command runs in its own container.",
		badges: <Badge tone="accent">Recommended</Badge>,
	},
	{ value: "apple", title: "Apple Container", icon: "box", meta: "Lighter, on macOS 26 and later." },
	{ value: "none", title: "None", icon: "terminal", meta: "Commands run on this computer." },
	{
		value: "podman",
		title: "Podman",
		icon: "box",
		meta: "Runs without a service.",
		disabledReason: "Podman is not installed.",
	},
];

function Toggles(): VNode {
	const [on, setOn] = useState(true);
	const [off, setOff] = useState(false);
	const [policy, setPolicy] = useState("known");
	return (
		<>
			<Show title="Checkbox: on, off, some, disabled" as="stack">
				<Checkbox label="Send a notification" checked={on} onChange={setOn} />
				<Checkbox label="Keep the chat" hint="It stays in the archive." checked={off} onChange={setOff} />
				<Checkbox label="All the files" checked={false} indeterminate onChange={noop} />
				<Checkbox label="Allowed by the server" checked disabled onChange={noop} />
				<Checkbox label="Not allowed" checked={false} disabled onChange={noop} />
				<Checkbox
					label="Share the chat"
					hint="Anyone with the link can read it."
					checked={false}
					disabledReason="Unlock the vault first."
					onChange={noop}
				/>
			</Show>
			<Show title="Switch: at the end of a settings row, at the start, disabled" as="stack">
				<Switch label="Start with the computer" hint="Antre opens in the background." checked={on} onChange={setOn} />
				<Switch label="Share anonymous errors" checked={off} onChange={setOff} />
				<Switch label="Managed by your company" checked disabled onChange={noop} />
				<Switch
					label="Notify this device"
					checked={false}
					disabledReason="Notifications are blocked in the browser"
					onChange={noop}
				/>
				<Switch side="start" label="Web search" checked={on} onChange={setOn} />
				<Switch busy side="start" label="Being applied" checked onChange={setOn} />
				<Switch side="start" label="Refused by its owner" checked={false} onChange={noop} />
			</Show>
			<Show title="RadioGroup: an answer that is missing, its title on the line of the options" as="grid">
				<RadioGroup
					inline
					required
					label="Environment"
					error="Choose where to deploy."
					value=""
					onChange={noop}
					options={[
						{ value: "test", label: "Test" },
						{ value: "production", label: "Production" },
					]}
				/>
				<RadioGroup
					inline
					labelSide="start"
					label="Applies to"
					hint="The wider the rule, the fewer the questions."
					value={policy}
					onChange={setPolicy}
					options={[
						{ value: "once", label: "This exact command" },
						{ value: "known", label: "git push *" },
					]}
				/>
			</Show>
			<Show title="RadioGroup: stacked, then inline" as="grid">
				<RadioGroup
					label="Who can write to the agent"
					value={policy}
					onChange={setPolicy}
					options={[
						{ value: "known", label: "Approved senders", hint: "The others get a code to enter." },
						{ value: "all", label: "Everyone" },
						{ value: "none", label: "Nobody", hint: "The channel only sends.", disabled: true },
					]}
				/>
				<RadioGroup
					inline
					label="Valid for"
					value={policy}
					onChange={setPolicy}
					options={[
						{ value: "once", label: "This time" },
						{ value: "known", label: "This chat" },
						{ value: "all", label: "Always" },
					]}
				/>
			</Show>
		</>
	);
}

function Modes(): VNode {
	const [theme, setTheme] = useState("system");
	const [view, setView] = useState("list");
	const [effort, setEffort] = useState("medium");
	const [tab, setTab] = useState("accounts");
	const [voice, setVoice] = useState("Providers");
	const [canvas, setCanvas] = useState("title");
	return (
		<>
			<Show title="Segmented: text, icons alone, small, with a disabled mode">
				<Segmented
					label="Theme"
					value={theme}
					onChange={setTheme}
					options={[
						{ value: "system", label: "System" },
						{ value: "light", label: "Light", icon: "sun" },
						{ value: "dark", label: "Dark", icon: "moon" },
					]}
				/>
				<Segmented
					label="View"
					value={view}
					onChange={setView}
					options={[
						{ value: "list", label: "List", icon: "list-check", iconOnly: true },
						{ value: "code", label: "Code", icon: "file", iconOnly: true },
					]}
				/>
				<Segmented
					size="sm"
					label="Diff"
					value={view}
					onChange={setView}
					options={[
						{ value: "list", label: "Unified" },
						{ value: "split", label: "Split", disabledReason: "The pane is too narrow" },
					]}
				/>
			</Show>
			<Show title="Segmented wider than the screen: it scrolls" as="stack">
				<Segmented
					label="Effort"
					value={effort}
					onChange={setEffort}
					options={["none", "minimal", "low", "medium", "high", "xhigh", "max"].map((value) => ({
						value,
						label: value,
					}))}
				/>
			</Show>
			<Show title="TabBar: counts, an icon, a disabled tab" as="stack">
				<TabBar
					label="Provider"
					active={tab}
					onChange={setTab}
					tabs={[
						{ id: "accounts", label: "Accounts", count: 3 },
						{ id: "models", label: "Models", count: 128 },
						{ id: "usage", label: "Usage", icon: "graph" },
						{ id: "limits", label: "Limits" },
						{ id: "logs", label: "Logs", disabled: true },
					]}
				/>
			</Show>
			<Show title="TabBar without room: it fades where tabs are hidden; a title that shrinks before that" as="stack">
				<div className="g-tight">
					<TabBar
						label="Voice"
						active={voice}
						onChange={setVoice}
						tabs={["Providers", "Personas", "Output", "Input", "Phone"].map((label) => ({ id: label, label }))}
					/>
				</div>
				<div className="g-tight">
					<TabBar
						size="sm"
						label="Canvas"
						active={canvas}
						onChange={setCanvas}
						tabs={[
							{ id: "title", label: "A landing page for the shop of the museum", icon: "palette", shrinks: true },
							{ id: "artifacts", label: "Artifacts", icon: "layers", count: 4 },
						]}
					/>
				</div>
			</Show>
		</>
	);
}

const PANES = {
	terminal: { label: "Terminal", icon: "terminal", dot: { label: "running", live: true, tone: "agent" } },
	files: { label: "Files", icon: "file" },
	changes: { label: "Changes", icon: "diff", count: 12 },
	preview: { label: "http://127.0.0.1:5173/settings/appearance", icon: "globe" },
} as const;
type Pane = keyof typeof PANES;

/** The tabs of a side pane: the user closes, moves and adds them. */
function Panes(): VNode {
	const [open, setOpen] = useState(Object.keys(PANES) as Pane[]);
	const [active, setActive] = useState<Pane | null>("terminal");
	if (!document.getElementById("contextMenuHost")) mountContextMenuHost();
	const close = (id: Pane): void => {
		const rest = open.filter((pane) => pane !== id);
		setOpen(rest);
		if (id === active) setActive(rest[Math.min(open.indexOf(id), rest.length - 1)] ?? null);
	};
	return (
		<Show title='TabBar size="sm": tabs that close, move and have a menu; a dot and a count' as="stack">
			<div className="g-frame g-narrow">
				<div className="g-line">
					<TabBar
						size="sm"
						label="Panes"
						idBase="pane"
						className="an-grow"
						active={active}
						onChange={setActive}
						tabs={open.map((id) => ({ id, ...PANES[id], onClose: () => close(id) }))}
						onReorder={(id, index) => {
							const rest = open.filter((pane) => pane !== id);
							setOpen([...rest.slice(0, index), id, ...rest.slice(index)]);
						}}
						tabAttributes={(id) => ({
							"data-testid": `pane-${id}`,
							...contextMenuTrigger(() => ({
								label: PANES[id].label,
								items: [{ id: "close", label: "Close the tab", icon: "x", onSelect: () => close(id) }],
							})),
						})}
					/>
					<IconButton icon="plus" label="Open a pane" onClick={() => setOpen(Object.keys(PANES) as Pane[])} />
				</div>
				{active ? (
					<TabPanel idBase="pane" tab={active} className="g-pad">
						{PANES[active].label}
					</TabPanel>
				) : null}
			</div>
		</Show>
	);
}

function Cards(): VNode {
	const [backend, setBackend] = useState("docker");
	const [tools, setTools] = useState(["files"]);
	const [look, setLook] = useState("system");
	const [added, setAdded] = useState("");
	return (
		<>
			<Show title="ChoiceCards: one among a few, with a line each" as="stack">
				<ChoiceCards label="Sandbox" value={backend} onChange={setBackend} options={BACKENDS} />
			</Show>
			<Show title="A choice being applied: the others wait" as="stack">
				<ChoiceCards
					label="Trust"
					value="ask"
					onChange={noop}
					options={[
						{ value: "ask", title: "Ask each time" },
						{ value: "trust", title: "Trust it", meta: "Applying…", busy: true },
					]}
				/>
			</Show>
			<Show title='layout="compact": two or three short choices stay on one line on a phone' as="stack">
				<ChoiceCards
					layout="compact"
					label="Look"
					value={look}
					onChange={setLook}
					options={[
						{ value: "light", title: "Light", icon: "sun" },
						{ value: "dark", title: "Dark", icon: "moon" },
						{ value: "system", title: "Système", icon: "monitor" },
					]}
				/>
			</Show>
			<Show title='layout="list"' as="stack">
				<ChoiceCards
					layout="list"
					label="Where to go back to"
					value="message"
					onChange={noop}
					options={[
						{ value: "message", title: "The chat only", meta: "The files stay as they are." },
						{ value: "files", title: "The chat and the files", meta: "3 files go back to 14:02." },
					]}
				/>
			</Show>
			<Show title="MultiChoiceCards: several" as="stack">
				<MultiChoiceCards
					label="Tools"
					values={tools}
					onChange={setTools}
					options={[
						{ value: "files", title: "Files", icon: "file", meta: "Read and change files." },
						{ value: "web", title: "Web", icon: "globe", meta: "Search and read pages." },
						{ value: "shell", title: "Terminal", icon: "terminal", meta: "Applying…", busy: true },
					]}
				/>
			</Show>
			<Show title="ActionCards: a click acts, nothing stays selected" as="stack">
				<ActionCards
					label="Add a channel"
					onSelect={setAdded}
					options={[
						{ value: "mail", title: "Email", icon: "mail", meta: "Any IMAP address." },
						{ value: "web", title: "Webhook", icon: "webhook", meta: "From your own service." },
						{
							value: "voice",
							title: "Phone",
							icon: "phone",
							meta: "Calls and answers.",
							disabledReason: "Add a SIP account first.",
						},
					]}
				/>
				<p className="an-type-caption" data-testid="added">
					{added}
				</p>
			</Show>
		</>
	);
}

export function ChoicesPage(): VNode {
	return (
		<>
			<Section name="Checkbox, Switch, RadioGroup">
				<Toggles />
			</Section>
			<Section name="Segmented, TabBar">
				<Modes />
				<Panes />
			</Section>
			<Section name="Choice cards">
				<Cards />
			</Section>
		</>
	);
}
