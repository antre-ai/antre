import { Badge, StatusDot, type Tone } from "../../src/components/ui/Badge";
import { Button } from "../../src/components/ui/Button";
import { Card, PageHeader } from "../../src/components/ui/Card";
import { Switch } from "../../src/components/ui/Checkbox";
import { Chip, ChipButton } from "../../src/components/ui/Chip";
import { CodeBlock } from "../../src/components/ui/CodeBlock";
import { IconButton } from "../../src/components/ui/IconButton";
import { TextField } from "../../src/components/ui/Input";
import { KeyValue, Stat } from "../../src/components/ui/KeyValue";
import { Avatar, List, ListRow } from "../../src/components/ui/List";
import { MenuButton, mountContextMenuHost, type MenuSpec } from "../../src/components/ui/Menu";
import { Page, Section as PageSection } from "../../src/components/ui/Page";
import { PathText } from "../../src/components/ui/PathText";
import { Prose } from "../../src/components/ui/Prose";
import { ResizeHandle } from "../../src/components/ui/ResizeHandle";
import { EmptyState } from "../../src/components/ui/States";
import { Stepper, Steps } from "../../src/components/ui/Steps";
import { Table, type Column, type Sort } from "../../src/components/ui/Table";
import { useNarrow } from "../../src/components/ui/hooks";
import { Section, Show } from "../show";
import type { VNode } from "preact";
import { useRef, useState } from "preact/hooks";

const TONES: Tone[] = ["neutral", "ok", "warn", "error", "info", "accent", "agent"];
const noop = (): void => undefined;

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
	{ id: "name", header: "Task", cell: (run) => run.name, sortable: true },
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
		cell: (run) => <IconButton icon="play" label={`Run ${run.name}`} />,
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
		<div ref={ref} className="an-row" data-testid={label}>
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
				<StatusDot tone="agent" live label="working" />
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
				actions={
					<>
						<Button size="sm">Edit</Button>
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
			<ListRow leading="globe" title="The whole row is a link" meta="href" href="#list" />
			<ListRow leading="clock" title="Opens under itself" onSelect={() => setOpen(!open)} expanded={open}>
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
				title="Long actions wrap"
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
				pressed={shown}
				onSelect={() => setShown(!shown)}
				actions={<IconButton icon="chat" label="Show Landing page in the chat" />}
			/>
			<ListRow leading="file" title="report.pdf" trailing="14:02" href="#list" />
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
			<Show title="stackOnPhone: one card per row under 768 px" as="stack">
				<Table
					{...shared}
					label="Runs, stacked"
					stackOnPhone
					detail={(run) => (run.state === "failed" ? "Attempt 3 of 3, 41 s." : null)}
				/>
			</Show>
			<Show title="stackOnPhone with rowAction: names of any length" as="stack">
				<LongNames />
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
					<Card title="Delete all the chats" tone="danger" actions={<Button variant="danger">Delete…</Button>}>
						This cannot be undone.
					</Card>
				</Show>
				<Show title="flush: a list edge to edge" as="stack">
					<Card title="Accounts" actions={<Button size="sm">Add</Button>} flush>
						<List label="Accounts">
							<ListRow title="sam@example.com" meta="Max plan" badges={<Badge tone="accent">Default</Badge>} />
							<ListRow title="work@example.com" meta="Pro plan" />
						</List>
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
				<Show title="Stat" as="grid">
					<Stat label="Spent this month" value="$18.40" detail="of $50" />
					<Stat label="Queue" value="12" tone="warn" detail="The oldest waits for 4 min" />
					<Stat label="Failed runs" value="3" tone="error" />
				</Show>
			</Section>
		</>
	);
}
