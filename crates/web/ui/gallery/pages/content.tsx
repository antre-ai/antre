import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge, StatusDot, type Tone } from "../../src/components/ui/Badge";
import { Button } from "../../src/components/ui/Button";
import { Card, PageHeader } from "../../src/components/ui/Card";
import { Switch } from "../../src/components/ui/Checkbox";
import { Chip, ChipButton } from "../../src/components/ui/Chip";
import { IconButton } from "../../src/components/ui/IconButton";
import { TextField } from "../../src/components/ui/Input";
import { KeyValue, Stat } from "../../src/components/ui/KeyValue";
import { Avatar, List, ListRow } from "../../src/components/ui/List";
import { Page, Section as PageSection } from "../../src/components/ui/Page";
import { PathText } from "../../src/components/ui/PathText";
import { Prose } from "../../src/components/ui/Prose";
import { EmptyState } from "../../src/components/ui/States";
import { Stepper, Steps } from "../../src/components/ui/Steps";
import { type Column, type Sort, Table } from "../../src/components/ui/Table";
import { Section, Show } from "../show";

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
			</Show>
		</>
	);
}

function Rows(): VNode {
	const [on, setOn] = useState(true);
	const [open, setOpen] = useState(true);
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
			<ListRow leading="box" title="Disabled" meta="Not available on this computer" disabled onSelect={noop} />
		</List>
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
			<Show title="stackOnPhone: one card per row under 768 px" as="stack">
				<Table
					{...shared}
					label="Runs, stacked"
					stackOnPhone
					detail={(run) => (run.state === "failed" ? "Attempt 3 of 3, 41 s." : null)}
				/>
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
						<Page width="narrow" data-testid="page">
							<PageHeader
								title="Files"
								subtitle="The folders the agent may read."
								actions={<Button>Add a folder</Button>}
							/>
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
				</Show>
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
