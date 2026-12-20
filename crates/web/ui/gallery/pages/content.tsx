import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";
import { Badge, StatusDot, type Tone } from "../../src/components/ui/Badge";
import { Button } from "../../src/components/ui/Button";
import { Actions, Card, PageHeader } from "../../src/components/ui/Card";
import { Switch } from "../../src/components/ui/Checkbox";
import { Chip, ChipButton } from "../../src/components/ui/Chip";
import { CodeBlock } from "../../src/components/ui/CodeBlock";
import { ComboboxField } from "../../src/components/ui/Combobox";
import { useNarrow } from "../../src/components/ui/hooks";
import { Icon } from "../../src/components/ui/Icon";
import { IconButton } from "../../src/components/ui/IconButton";
import { TextField } from "../../src/components/ui/Input";
import { KeyValue, Stat } from "../../src/components/ui/KeyValue";
import { Avatar, List, ListRow } from "../../src/components/ui/List";
import { MenuButton, type MenuSpec, mountContextMenuHost } from "../../src/components/ui/Menu";
import { FormMessage } from "../../src/components/ui/Notice";
import { Page, Section as PageSection } from "../../src/components/ui/Page";
import { PathText } from "../../src/components/ui/PathText";
import { Prose } from "../../src/components/ui/Prose";
import { ResizeHandle } from "../../src/components/ui/ResizeHandle";
import { EmptyState } from "../../src/components/ui/States";
import { Stepper, Steps } from "../../src/components/ui/Steps";
import { type Column, type Sort, Table } from "../../src/components/ui/Table";
import { Section, Show } from "../show";

const TONES: Tone[] = ["neutral", "ok", "warn", "error", "info", "accent", "agent"];
const noop = (): void => undefined;
const LONG_SCRIPT = Array.from({ length: 12 }, (_, index) => `git push origin release-${index + 1}`).join("\n");

const WIZARD = [
	"Security",
	"Import",
	"Add models",
	"Voice",
	"Skills",
	"Remote access",
	"Channel",
	"Identity",
	"Summary",
];

/** The elements `src/markdown/` draws. */
function Reply(): VNode {
	return (
		<Prose data-testid="prose">
			<p>
				The build fails because <strong>two crates</strong> ask for different versions of <code>serde</code>.
			</p>
			<p>It started with the last update. Nothing else changed, and the tests of each crate pass on their own.</p>
			<h2>What to do</h2>
			<ol>
				<li>Pin the version in the workspace.</li>
				<li>
					Run the checks again:
					<ul>
						<li>the unit tests</li>
						<li>
							the <a href="https://example.com">type check</a>
						</li>
					</ul>
				</li>
				<li>
					Commit the lockfile:
					<pre>
						<code>git add Cargo.lock</code>
					</pre>
					then push.
				</li>
			</ol>
			<p>In the manifest:</p>
			<pre>
				<code>{'serde = { version = "1.0.219", features = ["derive"] }\nserde_json = "1.0.140"'}</code>
			</pre>
			<p>Then, for each crate:</p>
			<ul>
				<li>
					<p>Read what changed.</p>
					<p>The notes say if the default features moved.</p>
				</li>
				<li>
					<p>Remove its own version.</p>
				</li>
			</ul>
			<p>About the lockfile:</p>
			<blockquote>
				<p>The lockfile must be committed with it.</p>
				<p>The check compares the two.</p>
			</blockquote>
			<p>The crates to change:</p>
			<table>
				<thead>
					<tr>
						<th>Crate</th>
						<th className="text-right">Version</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td>antre-config</td>
						<td className="text-right">1.0.219</td>
					</tr>
				</tbody>
			</table>
			<p>The others follow the workspace.</p>
			<hr />
			<p>Nothing is committed yet.</p>
		</Prose>
	);
}

const LONG_ADDRESS = "https://workstation.tail1234.ts.net/api/webhooks/ingest/wh_a4c4cbce4691cc9be636e09dda3b75a5";
const LONG_PATH = "/home/sam/projects/antre/crates/web/ui/src/components/a-folder/with-a-long-path/settings.tsx";

interface Run {
	id: string;
	name: string;
	state: "done" | "failed";
	tokens: number;
	note: string;
}

const RUNS: Run[] = [
	{ id: "a", name: "Morning brief", state: "done", tokens: 12840, note: "Sent to Telegram." },
	{ id: "b", name: "Dependency check", state: "failed", tokens: 903, note: "The registry answered 503 three times." },
	{ id: "c", name: "Backup", state: "done", tokens: 0, note: "14 MB." },
];

const COLUMNS: Column<Run>[] = [
	{ id: "name", header: "Task", card: "title", cell: (run) => run.name, sortable: true },
	{
		id: "state",
		header: "State",
		cell: (run) => <Badge tone={run.state === "done" ? "ok" : "error"}>{run.state}</Badge>,
	},
	{ id: "tokens", header: "Tokens", align: "end", cell: (run) => run.tokens.toLocaleString("en"), sortable: true },
	{ id: "note", header: "Note", wrap: true, cell: (run) => run.note },
	{
		id: "actions",
		header: "Actions",
		hideHeader: true,
		align: "end",
		card: "actions",
		cell: (run) => (
			<Actions align="end">
				<IconButton icon="play" label={`Run ${run.name}`} />
				<IconButton icon="trash" tone="danger" label={`Delete ${run.name}`} />
			</Actions>
		),
	},
];

const branches = (): MenuSpec => ({
	label: "Branch",
	items: ["main", "design-system"].map((name) => ({
		id: name,
		label: name,
		icon: "branch",
		checked: name === "main",
		onSelect: noop,
	})),
});

/** A toolbar that gives up the texts of its chips under 420 px, whatever takes the room. */
function Toolbar({ label }: { label: string }): VNode {
	const ref = useRef<HTMLDivElement>(null);
	const iconOnly = useNarrow(ref, 420);
	const [quiet, setQuiet] = useState(true);
	if (!document.getElementById("contextMenuHost")) mountContextMenuHost();
	return (
		<div ref={ref} className="g-line" data-testid={label} data-same-height>
			<span className="an-grow an-type-label">{label}</span>
			<ChipButton iconOnly={iconOnly} popup="dialog" icon="folder" label="Project: atlas" onClick={noop}>
				atlas
			</ChipButton>
			<MenuButton chip="default" iconOnly={iconOnly} icon="branch" label="Branch: main" getMenu={branches}>
				main
			</MenuButton>
			<MenuButton
				chip="default"
				iconOnly={iconOnly}
				icon={<Avatar size="sm">A</Avatar>}
				label="Agent: Atlas"
				getMenu={branches}
			>
				Atlas
			</MenuButton>
			<ChipButton iconOnly={iconOnly} icon="bell" pressed={quiet} onClick={() => setQuiet(!quiet)}>
				Notify me
			</ChipButton>
			<ChipButton iconOnly={iconOnly} look="warn" icon="shield" popup="menu" label="Permissions: no approval">
				No approval
			</ChipButton>
			<ChipButton iconOnly={iconOnly} icon="server" popup="listbox" label="Node">
				local
			</ChipButton>
			<IconButton icon="pane" label={`Panes of the ${label.toLowerCase()}`} onClick={noop} />
		</div>
	);
}

/** A side panel and its edge. */
function Panel(): VNode {
	const [width, setWidth] = useState(220);
	const [saved, setSaved] = useState(220);
	return (
		<Show title="ResizeHandle: drag it, or use the arrows; a double click goes back" as="stack">
			<div className="g-frame g-panel" data-testid="panel" style={{ width: `${width}px` }}>
				<ResizeHandle
					label="Resize the panel"
					side="right"
					width={width}
					min={180}
					max={320}
					defaultWidth={220}
					onResize={setWidth}
					onResized={setSaved}
				/>
				Saved at {saved} px
			</div>
		</Show>
	);
}

const SETTINGS_JSON = JSON.stringify(
	{
		mcpServers: {
			antre: {
				command: "antre",
				args: ["mcp", "--workspace", "/home/sam/projects/antre", "--a-flag-that-makes-this-line-a-long-one"],
			},
		},
	},
	null,
	2,
);

function Code(): VNode {
	return (
		<>
			<Show title="CodeBlock: one command, several lines that wrap" as="stack">
				<CodeBlock label="install command" text="curl -fsSL https://example.com/install.sh | sh" />
				<CodeBlock
					wrap
					label="pairing command"
					text={"antre node add --host 192.168.1.20 --name workstation --token 0000-0000-0000\nantre node list"}
				/>
			</Show>
			<Show title="With its label above, a height of its own; without the copy button" as="grid">
				<CodeBlock showLabel label="Configuration of the client" text={SETTINGS_JSON} className="g-low" />
				<CodeBlock wrap copy={false} label="answer of the server" text="503 Service Unavailable" />
			</Show>
		</>
	);
}

function Labels(): VNode {
	const [filter, setFilter] = useState(true);
	const [linked, setLinked] = useState(false);
	const [files, setFiles] = useState(["src/app.tsx", "a/very/long/path/to/a/file/that/does/not/fit/in/the/row.tsx"]);
	return (
		<>
			<Show title="Badge: tones">
				{TONES.map((tone) => (
					<Badge key={tone} tone={tone}>
						{tone}
					</Badge>
				))}
			</Show>
			<Show title="Badge: outline, small, with a dot, with an icon">
				<Badge outline>Beta</Badge>
				<Badge size="sm" tone="accent">
					Default
				</Badge>
				<Badge tone="ok" dot>
					Connected
				</Badge>
				<Badge tone="agent" dot="live">
					Working
				</Badge>
				<Badge tone="warn" icon="clock">
					Waits until 14:00
				</Badge>
			</Show>
			<Show title="StatusDot">
				{TONES.map((tone) => (
					<StatusDot key={tone} tone={tone} label={tone} />
				))}
				<StatusDot live label="working" />
			</Show>
			<Show title="StatusDot that goes on, in each tone">
				{TONES.map((tone) => (
					<StatusDot key={tone} tone={tone} live label={`${tone}, live`} />
				))}
			</Show>
			<Show title="StatusDot with its text: one part, read when it changes" as="stack">
				<StatusDot tone="error" live>
					Speak now, then click Stop.
				</StatusDot>
				<div className="g-narrow" data-testid="status">
					<StatusDot tone={linked ? "ok" : "warn"}>
						{linked ? "The tunnel is open, and this address reaches your computer." : "The tunnel is closed."}
					</StatusDot>
				</div>
				<Button size="sm" onClick={() => setLinked(!linked)}>
					Change the tunnel
				</Button>
			</Show>
			<Show title="Chip: plain, a file, a lowered protection, removable">
				<Chip icon="branch">main</Chip>
				<Chip look="mono">src/app.tsx</Chip>
				<Chip look="warn" icon="warn">
					No approval
				</Chip>
				{files.map((file) => (
					<Chip key={file} look="mono" onRemove={() => setFiles(files.filter((kept) => kept !== file))}>
						{file}
					</Chip>
				))}
			</Show>
			<Show title="ChipButton: a filter, a menu, disabled">
				<ChipButton pressed={filter} onClick={() => setFilter(!filter)}>
					Errors only
				</ChipButton>
				<ChipButton pressed={!filter} onClick={() => setFilter(!filter)}>
					Today
				</ChipButton>
				<ChipButton popup="dialog" expanded={false} onClick={noop} icon="folder">
					atlas
				</ChipButton>
				<ChipButton disabled onClick={noop}>
					Archived
				</ChipButton>
				<ChipButton busy onClick={noop}>
					Switching…
				</ChipButton>
				<ChipButton popup="menu" icon={<Avatar size="sm">A</Avatar>} onClick={noop}>
					Atlas
				</ChipButton>
			</Show>
			<Show title="A label longer than its place: cut, whole in the tooltip" as="stack">
				<div className="g-short">
					<ChipButton popup="listbox" icon="branch" onClick={noop}>
						claude/a-branch-with-a-long-name
					</ChipButton>
				</div>
				<div className="g-short" data-testid="marks">
					<ChipButton
						icon="branch"
						onClick={noop}
						marks={
							<>
								<StatusDot tone="warn" label="Files not committed" />
								<Badge size="sm" tone="ok">
									#128
								</Badge>
								<Icon name="check" size="sm" />
							</>
						}
					>
						claude/a-branch-with-marks
					</ChipButton>
				</div>
			</Show>
			<Show title="iconOnly with useNarrow: a toolbar with room, then without" as="stack">
				<Toolbar label="Wide header" />
				<div className="g-tight">
					<Toolbar label="Narrow header" />
				</div>
			</Show>
		</>
	);
}

function DockedRequest(): VNode {
	const [refused, setRefused] = useState(false);
	return (
		// biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls it.
		<div className="max-h-80 overflow-y-auto" data-testid="docked" tabIndex={0}>
			<Card
				active
				docked
				icon="shield"
				title="The agent asks to run a command"
				footerOptions={
					<ComboboxField
						layout="row"
						search={false}
						label="Always allow"
						value="exact"
						onChange={noop}
						options={[
							{ value: "exact", label: "This exact command" },
							{ value: "wide", label: "git push *" },
						]}
					/>
				}
				footer={
					<>
						{refused ? <FormMessage error={`Could not send your answer: ${LONG_SCRIPT}`} /> : null}
						<Button onClick={() => setRefused(false)}>Deny</Button>
						<Button variant="primary" onClick={() => setRefused(true)}>
							Allow once
						</Button>
					</>
				}
			>
				<CodeBlock label="Command" text={LONG_SCRIPT} wrap copy={false} />
			</Card>
		</div>
	);
}

function Rows(): VNode {
	const [on, setOn] = useState(true);
	const [open, setOpen] = useState(true);
	const [shown, setShown] = useState(true);
	return (
		<List label="Providers">
			<ListRow
				leading="plug"
				title="Anthropic"
				meta="2 accounts, 14 models"
				badges={<Badge tone="ok">Connected</Badge>}
				nameActions
				actions={
					<>
						<Button size="sm">Edit</Button>
						<IconButton icon="refresh" label="Refresh the models" />
						<IconButton icon="trash" label="Delete Anthropic" tone="danger" />
					</>
				}
			/>
			<ListRow
				leading={<Avatar>Q</Avatar>}
				title="Qwen on the workstation with a name that needs two lines on a phone"
				meta="http://192.168.1.20:11434"
				error="No answer since 14:02. Check that the computer is on."
				badges={<Badge tone="error">Unreachable</Badge>}
				actions={<Switch hideLabel label="Use Qwen" checked={on} onChange={setOn} />}
			/>
			<ListRow leading="folder" title="The whole row opens it" meta="onSelect" selected onSelect={noop} />
			<ListRow leading="server" title="Opens, and says what failed" error="HTTP 402, request req_9" onSelect={noop} />
			<ListRow leading="globe" title="The whole row is a link" meta="href" href="#list" />
			<ListRow
				leading="clock"
				title="Opens under itself"
				trailing="Every Monday"
				onSelect={() => setOpen(!open)}
				expanded={open}
			>
				{open ? (
					<>
						<KeyValue
							items={[
								{ label: "Next run", value: "Tomorrow at 08:00" },
								{ label: "Task id", value: "cron_7f3a11c9", mono: true, copy: "cron_7f3a11c9" },
							]}
						/>
						<TextField label="Note" defaultValue="Runs late on Mondays" />
					</>
				) : null}
			</ListRow>
			<ListRow
				leading="key"
				title="Long actions wrap, and the arrow stays with them"
				onSelect={noop}
				expanded={false}
				badges={<Badge icon="clock">En attente jusqu’à demain 14:00, heure de Paris</Badge>}
				actions={
					<>
						<Button size="sm">Se reconnecter</Button>
						<Button size="sm">Actualiser les modèles</Button>
						<Button size="sm">Modifier</Button>
						<IconButton icon="trash" label="Supprimer" tone="danger" />
					</>
				}
			/>
			<ListRow
				leading="palette"
				title="Landing page"
				meta="Design, version 4"
				trailing={shown ? "Shown in the pane" : "Open in the pane"}
				trailingTone={shown ? "muted" : "accent"}
				pressed={shown}
				onSelect={() => setShown(!shown)}
				actions={<IconButton icon="chat" label="Show Landing page in the chat" />}
			/>
			<ListRow leading="file" title="report.pdf" trailing="14:02" href="/index.html" download="report.pdf" />
			<ListRow leading="box" title="Disabled" meta="Not available on this computer" disabled onSelect={noop} />
		</List>
	);
}

interface Call {
	id: number;
	host: string;
	code: number;
}

const CALLS: Call[] = Array.from({ length: 30 }, (_, index) => ({
	id: index,
	host: `service-${index + 1}.example.com`,
	code: index % 7 === 3 ? 503 : 200,
}));

function Audit(): VNode {
	const [open, setOpen] = useState<number | null>(1);
	const [copied, setCopied] = useState(0);
	return (
		<>
			<Table
				label="Calls"
				stickyHeader
				className="g-low"
				data-testid="calls"
				rows={CALLS}
				rowKey={(call) => String(call.id)}
				rowAction={(call) => (call.id === 2 ? undefined : () => setOpen(open === call.id ? null : call.id))}
				detail={(call) => (call.id === open ? `POST /v1/messages, 41 ms, call ${call.id}.` : null)}
				columns={[
					{ id: "host", header: "Host", cell: (call) => call.host },
					{ id: "code", header: "Answer", align: "end", cell: (call) => call.code },
					{
						id: "actions",
						header: "Actions",
						hideHeader: true,
						align: "end",
						cell: (call) => (
							<IconButton icon="copy" label={`Copy ${call.host}`} onClick={() => setCopied(copied + 1)} />
						),
					},
				]}
			/>
			<output data-testid="copied">{copied}</output>
		</>
	);
}

const FILES = [
	{
		path: "/home/sam/projects/antre/crates/web/ui/src/components/a-folder/with-a-long-path/settings.tsx",
		size: "14 KB",
	},
	{ path: "Notes of the meeting about the release, with everything that was said and decided.md", size: "3 KB" },
	{ path: "plan.md", size: "1 KB" },
];

/** On phones a name takes the lines it needs, over what comes next. */
function LongNames(): VNode {
	const [open, setOpen] = useState<string | null>(null);
	return (
		<Table
			label="Files"
			stackOnPhone
			data-testid="long-names"
			rows={FILES}
			rowKey={(file) => file.path}
			rowAction={(file) => () => setOpen(open === file.path ? null : file.path)}
			detail={(file) => (file.path === open ? "Changed yesterday." : null)}
			columns={[
				{ id: "path", header: "File", wrap: true, cell: (file) => file.path },
				{ id: "size", header: "Size", align: "end", cell: (file) => file.size },
			]}
		/>
	);
}

const ENGINES = [
	{ what: "Search", builtin: "Words and vectors, in one file", zvec: "Vectors", qmd: "Words, vectors and reranking" },
	{ what: "Needs", builtin: "Nothing", zvec: "The zvec library", qmd: "Node.js or Bun on this computer" },
];

const ENGINE_COLUMNS: Column<(typeof ENGINES)[number]>[] = [
	{ id: "what", header: "", wrap: "narrow", cell: (row) => row.what },
	{ id: "builtin", header: "Built in", wrap: "narrow", cell: (row) => row.builtin },
	{ id: "zvec", header: "Zvec", wrap: "narrow", cell: (row) => row.zvec },
	{ id: "qmd", header: "QMD", wrap: "narrow", cell: (row) => row.qmd },
];

function Tables(): VNode {
	const [sort, setSort] = useState<Sort>({ column: "name", direction: "ascending" });
	const rows = [...RUNS].sort((left, right) => {
		const order = sort.column === "tokens" ? left.tokens - right.tokens : left.name.localeCompare(right.name);
		return sort.direction === "ascending" ? order : -order;
	});
	const shared = { columns: COLUMNS, rows, rowKey: (run: Run) => run.id, sort, onSort: setSort };
	return (
		<>
			<Show title="Table: sorted, numbers at the end, an opened row; scrolls sideways on phones" as="stack">
				<Table {...shared} label="Runs" detail={(run) => (run.state === "failed" ? "Attempt 3 of 3, 41 s." : null)} />
			</Show>
			<Show
				title="rowAction and detail: a click on a row opens it; stickyHeader: the rows scroll under the headers"
				as="stack"
			>
				<Audit />
			</Show>
			<Show title="stackOnPhone: one card per row under 768 px, with its title and its actions on one line" as="stack">
				<Table
					{...shared}
					label="Runs, stacked"
					data-testid="stacked"
					stackOnPhone
					detail={(run) => (run.state === "failed" ? "Attempt 3 of 3, 41 s." : null)}
				/>
			</Show>
			<Show title="stackOnPhone with rowAction: names of any length" as="stack">
				<LongNames />
			</Show>
			<Show title='wrap="narrow": columns of text that share the page' as="stack">
				<div className="g-frame g-medium">
					<Table
						label="Engines"
						data-testid="engines"
						rows={ENGINES}
						rowKey={(row) => row.what}
						columns={ENGINE_COLUMNS}
					/>
				</div>
			</Show>
			<Show title="No rows" as="stack">
				<Table
					label="Runs, none"
					columns={COLUMNS}
					rows={[]}
					rowKey={(run) => run.id}
					empty={<EmptyState compact title="No run yet." />}
				/>
			</Show>
		</>
	);
}

export function ContentPage(): VNode {
	return (
		<>
			<Section name="Badge, StatusDot, Chip">
				<Labels />
			</Section>
			<Section name="Page, Section">
				<Show title="A settings page: header, sections, a card" as="stack">
					<div className="g-frame">
						<Page
							width="narrow"
							title="Files"
							subtitle="The folders the agent may read."
							actions={<Button>Add a folder</Button>}
							data-testid="page"
						>
							<PageSection title="Shared folder" hint="Kept when the sandbox is deleted.">
								<TextField label="Location" defaultValue="/home/sandbox" />
							</PageSection>
							<PageSection
								title="A title that is long enough to need a second line on a phone, with an action"
								actions={<Button size="sm">Refresh</Button>}
							>
								<Card>One thing among others.</Card>
							</PageSection>
						</Page>
					</div>
				</Show>
				<Show title="scrolls: by itself, in a place of a given height; a short one fills it" as="grid">
					{[12, 1].map((count) => (
						<div key={count} className="g-place">
							<Page
								scrolls
								title={count > 1 ? "Many lines" : "One line"}
								data-testid={count > 1 ? "long-page" : "short-page"}
							>
								{Array.from({ length: count }, (_, index) => (
									<Card key={index}>{`Line ${index + 1}`}</Card>
								))}
							</Page>
						</div>
					))}
				</Show>
			</Section>
			<Section name="Steps, Stepper">
				<Show title="Instructions in order" as="stack">
					<Steps
						steps={[
							"Open BotFather in Telegram.",
							<>
								Send <code className="an-mono">/newbot</code> and choose a name.
							</>,
							"Copy the token it answers with, then paste it in the field under this guide.",
						]}
					/>
				</Show>
				<Show title="The place in a wizard: first, in the middle, last" as="stack">
					{[0, 2, 8].map((current) => (
						<Stepper key={current} label={`Setup, step ${current + 1}`} steps={WIZARD} current={current} />
					))}
				</Show>
			</Section>
			<Section name="Prose">
				<Show title="A reply of the agent" as="stack">
					<Reply />
				</Show>
			</Section>
			<Section name="PathText">
				<Show title="The end stays readable" as="stack">
					<div data-testid="path">
						<PathText path="/home/sam/projects/antre/crates/web/ui/src/components/a-folder/with-a-long-path/settings.tsx" />
					</div>
					<PathText path="http://127.0.0.1:4391/api/webhooks/ingest/wh_a4c4cbce4691cc9be636e09dda3b75a53482" />
					<PathText path="C:\Users\sam\projects\antre\a-really-long-file-name-that-is-longer-than-the-column.test.tsx" />
					<PathText path="settings.tsx" />
					<List label="Files">
						<ListRow title={<PathText path="src/settings.tsx" />} onSelect={() => undefined} />
					</List>
				</Show>
			</Section>
			<Section name="CodeBlock">
				<Code />
			</Section>
			<Section name="ResizeHandle">
				<Panel />
			</Section>
			<Section name="PageHeader">
				<Show title="Title of a page; onBack for a page opened from a list" as="stack">
					<PageHeader
						title="Channels"
						subtitle="Where you can talk to your agents."
						actions={
							<Button variant="primary" icon="plus">
								Add a channel
							</Button>
						}
					/>
					<PageHeader title="Morning brief" onBack={noop} />
					<PageHeader
						title="Short"
						subtitle="The button stays beside a title that leaves it room."
						actions={<Button>Add</Button>}
					/>
					<PageHeader title="A title that takes the line of a phone" onBack={noop} actions={<Button>Add one</Button>} />
				</Show>
			</Section>
			<Section name="Card">
				<Show title="With actions and a footer, in use, dangerous" as="grid">
					<Card
						icon="server"
						title="Local server"
						meta="Runs on this computer"
						actions={<Button size="sm">Restart</Button>}
						footer={
							<>
								<Button>Cancel</Button>
								<Button variant="primary">Save</Button>
							</>
						}
					>
						<KeyValue
							items={[
								{ label: "Version", value: "20261218.01", mono: true },
								{ label: "Address", value: "127.0.0.1:8080", mono: true, copy: "127.0.0.1:8080" },
							]}
						/>
					</Card>
					<Card title="Research" meta="The default agent" active actions={<Badge tone="accent">Default</Badge>} />
					<Card
						title="Traces"
						meta="Sends the duration of each call to a collector that you run, with the names of the tools."
						actions={<Badge tone="ok">Running</Badge>}
						data-testid="card-badge"
					/>
					<Card title="Delete all the chats" tone="danger" actions={<Button variant="danger">Delete…</Button>}>
						This cannot be undone.
					</Card>
				</Show>
				<Show
					title="docked, in a box that scrolls: the buttons stay in view, under a choice that they depend on"
					as="stack"
				>
					<DockedRequest />
				</Show>
				<Show title="flush: a list edge to edge" as="stack">
					<Card title="Accounts" actions={<Button size="sm">Add</Button>} flush>
						<List label="Accounts">
							<ListRow title="sam@example.com" meta="Max plan" badges={<Badge tone="accent">Default</Badge>} />
							<ListRow title="work@example.com" meta="Pro plan" />
						</List>
					</Card>
					<Card title="Devices" flush data-testid="flush-wrapped">
						<div>
							<List label="Devices">
								<ListRow title="Laptop" meta="Seen today" />
							</List>
						</div>
					</Card>
				</Show>
			</Section>
			<Section name="List">
				<Rows />
			</Section>
			<Section name="Table">
				<Tables />
			</Section>
			<Section name="KeyValue, Stat">
				<Show title="KeyValue: on a phone a short value ends the line of its label" as="stack">
					<KeyValue
						data-testid="facts"
						items={[
							{ label: "Version", value: "20261218.01", mono: true, copy: "20261218.01" },
							{ label: "State", value: <Badge tone="ok">Running</Badge> },
							{
								label: "Events",
								value: ["before_tool", "after_tool", "session_start", "session_end", "message_sent"].map((name) => (
									<Badge key={name} size="sm" outline>
										{name}
									</Badge>
								)),
							},
							{ label: "Address", value: LONG_ADDRESS, mono: true, copy: LONG_ADDRESS },
							{ label: "File", value: <PathText path={LONG_PATH} />, mono: true, copy: LONG_PATH },
						]}
					/>
				</Show>
				<Show title="Stat" as="grid">
					<Stat label="Spent this month" value="$18.40" detail="of $50" />
					<Stat label="Queue" value="12" tone="warn" detail="The oldest waits for 4 min" />
					<Stat label="Failed runs" value="3" tone="error" />
				</Show>
			</Section>
		</>
	);
}
