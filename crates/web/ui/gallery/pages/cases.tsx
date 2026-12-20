// What broke once: owners that redraw, refuse, answer late or open things on
// top of each other. No screenshots; e2e/gallery/cases.spec.js drives them.

import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { StatusDot } from "../../src/components/ui/Badge";
import { Button } from "../../src/components/ui/Button";
import { Combobox, ComboboxField, type ComboboxOption } from "../../src/components/ui/Combobox";
import { Dialog } from "../../src/components/ui/Dialog";
import { EmojiField } from "../../src/components/ui/EmojiField";
import { RefusalNotice } from "../../src/components/ui/Failures";
import { DropArea, DropZone } from "../../src/components/ui/Files";
import { useNarrow } from "../../src/components/ui/hooks";
import { IconButton } from "../../src/components/ui/IconButton";
import { InlineEdit } from "../../src/components/ui/InlineEdit";
import { TextField } from "../../src/components/ui/Input";
import { List, ListRow } from "../../src/components/ui/List";
import { contextMenuTrigger, mountContextMenuHost } from "../../src/components/ui/Menu";
import { FormMessage } from "../../src/components/ui/Notice";
import { Segmented } from "../../src/components/ui/Segmented";
import { SliderField } from "../../src/components/ui/Slider";
import { Table } from "../../src/components/ui/Table";
import { TabBar } from "../../src/components/ui/Tabs";
import { TagField } from "../../src/components/ui/TagInput";
import { Section, Show } from "../show";

const MODELS: ComboboxOption[] = Array.from({ length: 24 }, (_, index) => ({
	value: `m${index + 1}`,
	label: `Model ${index + 1}`,
	disabled: index === 4,
}));
const PARTS = ["Facts", "Habits", "Suggestions", "Corrections", "History"];
const noop = (): void => undefined;
const EFFORTS = [
	{ value: "low", label: "Low" },
	{ value: "high", label: "High" },
] as const;

/** Draws again all the time, as a list of working chats does. */
function useTicks(): void {
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => tick((count) => count + 1), 40);
		return () => clearInterval(timer);
	}, []);
}

function Remote(): VNode {
	const [value, setValue] = useState("m3");
	const [found, setFound] = useState(MODELS);
	const search = (query: string): void => {
		setTimeout(() => setFound(MODELS.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase()))), 30);
	};
	return (
		<ComboboxField
			label="Remote model"
			value={value}
			onChange={setValue}
			emptyLabel="Default"
			options={found}
			onSearch={search}
			hint={`Holds “${value}”`}
		/>
	);
}

function Late(): VNode {
	const [options, setOptions] = useState<ComboboxOption[]>([]);
	return (
		<ComboboxField
			label="Late model"
			value="m20"
			onChange={() => undefined}
			options={options}
			status={options.length === 0 && "Loading…"}
			onOpenChange={(open) => {
				if (open) setTimeout(() => setOptions(MODELS), 400);
			}}
		/>
	);
}

function StartsOpen(): VNode {
	const [shown, setShown] = useState(false);
	const [effort, setEffort] = useState<(typeof EFFORTS)[number]["value"]>("low");
	const [open, setOpen] = useState(true);
	if (!shown) return <Button onClick={() => setShown(true)}>Show an open list</Button>;
	return (
		<Combobox
			chip="default"
			aria-label="Effort"
			value={effort}
			onChange={setEffort}
			options={EFFORTS}
			open={open}
			onOpenChange={setOpen}
		/>
	);
}

/** A name its server refuses, then one that raises a question. */
function Renames(): VNode {
	const [editing, setEditing] = useState<"refused" | "asks" | null>(null);
	const [asking, setAsking] = useState(false);
	const [commits, setCommits] = useState<string[]>([]);
	const nameRef = useRef<HTMLButtonElement>(null);
	const close = (): void => setEditing(null);
	return (
		<>
			{editing ? (
				<InlineEdit
					label="Name"
					value="Atlas"
					returnFocus={nameRef}
					onCancel={close}
					onCommit={(name) => {
						setCommits([...commits, name]);
						if (editing === "refused") return;
						close();
						setAsking(true);
					}}
				/>
			) : (
				<Button ref={nameRef}>Atlas</Button>
			)}
			<Button onClick={() => setEditing("refused")}>Rename, refused</Button>
			<Button onClick={() => setEditing("asks")}>Rename, asks</Button>
			<output data-testid="commits">{commits.join(" ")}</output>
			<Dialog open={asking} onClose={() => setAsking(false)} title="Replace the other one?">
				<Button onClick={() => setAsking(false)}>Replace</Button>
			</Dialog>
		</>
	);
}

/** Opened by the same click, so that their effects run from the inside out. */
function Nested(): VNode {
	const [open, setOpen] = useState<"none" | "outer" | "both">("none");
	const [submits, setSubmits] = useState(0);
	return (
		<>
			<Button onClick={() => setOpen("both")}>Two dialogs</Button>
			<output data-testid="submits">{submits}</output>
			<Dialog
				open={open !== "none"}
				onClose={() => setOpen("none")}
				title="Outer"
				onSubmit={() => setSubmits((count) => count + 1)}
			>
				<TextField label="Outer name" />
				<Dialog open={open === "both"} onClose={() => setOpen("outer")} title="Inner" aria-describedby="submits-hint">
					<p id="submits-hint">Enter here must not save the outer one.</p>
					<TextField label="Inner name" />
				</Dialog>
			</Dialog>
		</>
	);
}

const REFUSAL =
	"The server matrix.example.org refused the account: 403 M_FORBIDDEN, wrong name or password. The device was not created and the recovery key was not kept. Check the password, check that the server takes passwords, then try again. ";

/** What the server says is longer than the window is high. */
function RefusedAtLength(): VNode {
	const [open, setOpen] = useState(false);
	const [refused, setRefused] = useState(false);
	return (
		<>
			<Button onClick={() => setOpen(true)}>Connect Matrix</Button>
			<Dialog
				open={open}
				onClose={() => setOpen(false)}
				onSubmit={() => setRefused(true)}
				title="Connect Matrix"
				message={<FormMessage error={refused ? `${REFUSAL.repeat(3)}The end.` : null} />}
				footer={
					<>
						<Button onClick={() => setOpen(false)}>Cancel</Button>
						<Button type="submit" variant="primary">
							Connect
						</Button>
					</>
				}
			>
				<TextField label="Account" defaultValue="@family-bot:example.org" />
				<TextField label="Password" type="password" defaultValue="wrong" />
			</Dialog>
		</>
	);
}

/** Rows whose messages wait empty: for a recording, and for its outcome. */
function WaitingMessages(): VNode {
	const [recording, setRecording] = useState(false);
	return (
		<List label="Microphones">
			<ListRow title="Without a message" meta="Same height as the next one" />
			<ListRow
				title="With its messages"
				meta="Same height as the first one"
				actions={
					<Button size="sm" onClick={() => setRecording(!recording)}>
						{recording ? "Stop" : "Test"}
					</Button>
				}
			>
				<StatusDot tone="error" live>
					{recording ? "Speak now, then click Stop." : ""}
				</StatusDot>
				<FormMessage />
			</ListRow>
		</List>
	);
}

/** Enter in what hangs from a field must not send the form around it. */
function EmojiForm(): VNode {
	const [open, setOpen] = useState(false);
	const [emoji, setEmoji] = useState("🦊");
	return (
		<>
			<Button onClick={() => setOpen(true)}>Edit the mascot</Button>
			<Dialog
				open={open}
				onClose={() => setOpen(false)}
				onSubmit={() => setOpen(false)}
				title="Mascot"
				footer={<Button type="submit">Save</Button>}
			>
				<EmojiField label="Emoji" value={emoji} onChange={setEmoji} data-testid="mascot" />
			</Dialog>
		</>
	);
}

function Redrawn(): VNode {
	useTicks();
	const [volume, setVolume] = useState(40);
	const menu = () => ({ label: "Row", items: [{ id: "pin", label: "Pin" }] });
	return (
		<>
			<SliderField label="Volume" value={volume} onChange={setVolume} valueText={(percent) => `${percent} %`} />
			<Button {...contextMenuTrigger(menu)}>Long press me</Button>
		</>
	);
}

function Scrolling(): VNode {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const timer = setInterval(() => {
			const { current: box } = ref;
			if (box) box.scrollTop = box.scrollTop > 100 ? 0 : box.scrollTop + 5;
		}, 40);
		return () => clearInterval(timer);
	}, []);
	return (
		<>
			<IconButton icon="refresh" label="Refresh the list" size="md" />
			<div ref={ref} className="g-scroller">
				<div />
			</div>
		</>
	);
}

/** What opens in a cell is drawn in the row, and is not the row. */
function ActingRows(): VNode {
	const [acts, setActs] = useState(0);
	const [inner, setInner] = useState(0);
	const [role, setRole] = useState("m1");
	const [editing, setEditing] = useState(false);
	const [running, setRunning] = useState(false);
	const controls = (
		<div className="an-row">
			<Combobox aria-label="Role" value={role} onChange={setRole} options={MODELS} />
			<Button onClick={() => setEditing(true)}>Edit Scout</Button>
			<Button icon="play" busy={running} onClick={() => setRunning(true)}>
				Run Scout
			</Button>
			<Dialog open={editing} onClose={() => setEditing(false)} title="Scout">
				<p>What Scout may read.</p>
				<Table
					label="Folders"
					columns={[
						{ id: "name", header: "Folder", cell: (folder: string) => folder },
						{ id: "right", header: "Right", cell: () => "Read" },
					]}
					rows={["Documents"]}
					rowKey={(folder) => folder}
					rowAction={() => () => setInner((count) => count + 1)}
				/>
			</Dialog>
		</div>
	);
	return (
		<>
			<Table
				label="Agents"
				columns={[
					{ id: "name", header: "Agent", cell: (name: string) => name },
					{ id: "state", header: "State", cell: () => "Ready" },
					{ id: "controls", header: "Controls", cell: () => controls },
				]}
				rows={["Scout"]}
				rowKey={(name) => name}
				rowAction={() => () => setActs((count) => count + 1)}
			/>
			<output data-testid="acts">{acts}</output>
			<output data-testid="inner-acts">{inner}</output>
		</>
	);
}

/** Drawn again while files are held over it, with other places for files inside and beside it. */
function Folder(): VNode {
	const [round, setRound] = useState(0);
	const [asking, setAsking] = useState(false);
	const [taken, setTaken] = useState<string[]>([]);
	const take = (by: string): void => setTaken((all) => [...all, by]);
	return (
		<>
			<DropArea label="Drop the files in the folder" data-testid="busy-folder" onDrop={() => take("folder")}>
				<div key={round} className="g-pad" data-testid="busy-row">
					Row {round}
				</div>
				<DropZone label="Drop a logo here" onPick={() => take("logo")} />
				<Dialog open={asking} onClose={() => setAsking(false)} title="Import">
					<p>The folder is behind.</p>
					<DropZone label="Drop a backup here" onPick={() => take("backup")} />
				</Dialog>
			</DropArea>
			<DropZone label="Drop it beside" onPick={() => take("beside")} />
			<Button onClick={() => setRound(round + 1)}>Draw the rows again</Button>
			<Button onClick={() => setAsking(true)}>Import a backup</Button>
			<output data-testid="taken">{taken.join(" ")}</output>
		</>
	);
}

/** A header that has nothing to show at first, and is drawn again as another element. */
function LateHeader(): VNode {
	const ref = useRef<HTMLElement | null>(null);
	const narrow = useNarrow(ref, 420);
	const [width, setWidth] = useState<"none" | "wide" | "narrow">("none");
	return (
		<>
			<Button onClick={() => setWidth("narrow")}>Narrow box</Button>
			<Button onClick={() => setWidth("wide")}>Wide box</Button>
			{width === "narrow" ? <nav ref={ref} className="g-tight g-frame" /> : null}
			{width === "wide" ? <section ref={ref} className="g-wide g-frame" /> : null}
			<output data-testid="narrow">{narrow ? "narrow" : "wide"}</output>
		</>
	);
}

const PLACES = ["Home", "Office"];

/** A dialog that goes from a list to a form, and back. */
function Steps(): VNode {
	const [open, setOpen] = useState(false);
	const [place, setPlace] = useState<string | null>(null);
	const [refused, setRefused] = useState("");
	const [notes, setNotes] = useState("");
	const show = (next: string | null): void => {
		setPlace(next);
		setRefused("");
	};
	return (
		<>
			<Button onClick={() => setOpen(true)}>Add a light</Button>
			<Dialog
				open={open}
				onClose={() => setOpen(false)}
				title={place ? `Lights of ${place}` : "Where is it?"}
				step={place}
				onSubmit={() => setRefused(`No light answers at ${notes}`)}
				footerStart={place ? <Button onClick={() => show(null)}>Back</Button> : undefined}
				footer={
					place ? (
						<Button type="submit" variant="primary">
							Look for lights
						</Button>
					) : undefined
				}
			>
				{place ? (
					<div className="g-stack">
						<TextField label="Address" value={notes} onInput={setNotes} />
						<RefusalNotice title="No light found" reason={refused} />
						<div style={{ height: "120vh" }}>A long explanation.</div>
					</div>
				) : (
					<List label="Places">
						{PLACES.map((name) => (
							<ListRow key={name} title={name} onSelect={() => show(name)} />
						))}
					</List>
				)}
			</Dialog>
		</>
	);
}

export function CasesPage(): VNode {
	const [senders, setSenders] = useState<string[]>([]);
	if (!document.getElementById("contextMenuHost")) mountContextMenuHost();
	return (
		<Section name="Hard cases">
			<Show title="A list that is searched somewhere else">
				<Remote />
			</Show>
			<Show title="A long search text over short options">
				<Combobox
					aria-label="Short options"
					chip="default"
					value="low"
					onChange={noop}
					options={EFFORTS}
					search="Rechercher un modèle ou un agent ACP…"
				/>
			</Show>
			<Show title="A list that starts open">
				<StartsOpen />
			</Show>
			<Show title="Names">
				<Renames />
			</Show>
			<Show title="Dialogs">
				<Nested />
				<EmojiForm />
				<RefusedAtLength />
				<Steps />
			</Show>
			<Show title="Redrawn all the time">
				<Redrawn />
			</Show>
			<Show title="Beside something that scrolls">
				<Scrolling />
			</Show>
			<Show title="Tags with a prefix">
				<TagField
					label="Names"
					values={senders}
					onChange={setSenders}
					normalize={(name) => (name.startsWith("@") ? name : `@${name}`)}
				/>
			</Show>
			<Show title="What clips or scrolls, in a column that is full">
				<div className="g-full" data-testid="full">
					<TabBar label="Memory" tabs={PARTS.map((label) => ({ id: label, label }))} active="Facts" onChange={noop} />
					<Segmented
						label="Part"
						options={PARTS.map((label) => ({ value: label, label }))}
						value="Facts"
						onChange={noop}
					/>
					<List label="Parts">
						{PARTS.map((label) => (
							<ListRow key={label} title={label} />
						))}
					</List>
					<Table
						label="Sizes"
						columns={[{ id: "name", header: "Name", cell: (part: string) => part }]}
						rows={PARTS}
						rowKey={(part) => part}
					/>
					<div>What fills the column.</div>
				</div>
			</Show>
			<Show title="Rows that act, with what opens from their cells" as="stack">
				<ActingRows />
			</Show>
			<Show title="Files held over something that is drawn again" as="stack">
				<Folder />
			</Show>
			<Show title="A box that comes late, then is replaced" as="stack">
				<LateHeader />
			</Show>
			<Show title="Options that arrive once the list is open">
				<Late />
			</Show>
			<Show title="Rows with a message to come" as="stack">
				<WaitingMessages />
			</Show>
		</Section>
	);
}
