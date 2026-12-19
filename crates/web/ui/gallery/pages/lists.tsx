import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Badge } from "../../src/components/ui/Badge";
import { Combobox, ComboboxField, type ComboboxOption, type OptionGroup } from "../../src/components/ui/Combobox";
import { FieldOptions } from "../../src/components/ui/FieldOptions";
import { DropArea, DropZone, FileButton } from "../../src/components/ui/Files";
import { Icon } from "../../src/components/ui/Icon";
import { TextField } from "../../src/components/ui/Input";
import { List, ListRow } from "../../src/components/ui/List";
import { TextAreaField } from "../../src/components/ui/Textarea";
import { Show } from "../show";

const PROVIDERS: ComboboxOption[] = [
	{ value: "opus", label: "Claude Opus 5.5", badges: <Icon name="star" size="sm" />, group: "Favourites" },
	{ value: "sonnet", label: "Claude Sonnet 5.5", badges: <Badge size="sm">1M</Badge>, group: "Anthropic" },
	{ value: "haiku", label: "Claude Haiku 5.5", group: "Anthropic" },
	{
		value: "codex",
		label: "GPT-5.5 Codex",
		suffix: "high",
		disabledReason: "Limit reached until 14:00",
		group: "OpenAI",
	},
	{ value: "mini", label: "GPT-5.5 mini", group: "OpenAI" },
	...["Qwen 3 Coder", "Llama 4 Maverick", "Mistral Large 3", "DeepSeek V4"].map((label) => ({
		value: label,
		label,
		group: "On this computer",
	})),
];

/** The model picker of the composer. */
export function Providers(): VNode {
	const [model, setModel] = useState("opus");
	const [narrow, setNarrow] = useState("opus");
	// Kept by the owner, so that a group stays as the user left it for the next time.
	const [folded, setFolded] = useState<Partial<Record<string, boolean>>>({});
	const groups: OptionGroup[] = [
		{ name: "Favourites" },
		{ name: "Anthropic", folded: folded.Anthropic ?? false },
		{ name: "OpenAI", status: "1 limit reached", folded: folded.OpenAI ?? false },
		{ name: "On this computer", status: "4 models", folded: folded["On this computer"] ?? "auto" },
	];
	const picker = {
		options: PROVIDERS,
		groups,
		onFold: (group: string, next: boolean) => setFolded({ ...folded, [group]: next }),
		search: "Search models",
	};
	return (
		<Show title="Groups with a status that fold, an option with the reason it cannot be picked; as an icon alone">
			<div className="g-select">
				<ComboboxField label="Provider model" value={model} onChange={setModel} {...picker} />
			</div>
			<Combobox
				iconOnly
				chip="default"
				icon="spark"
				aria-label="Model of the chat"
				value={narrow}
				onChange={setNarrow}
				{...picker}
			/>
		</Show>
	);
}

const COMMANDS: ComboboxOption[] = [
	{ value: "/model", label: "/model", suffix: "[name]", description: "Use another model in this chat" },
	{ value: "/compact", label: "/compact", description: "Summarise the chat to make room" },
	{ value: "/clear", label: "/clear", description: "Start again, without what was said" },
	{ value: "/review", label: "/review", suffix: "[path]", description: "Read the changes of a folder", meta: "skill" },
];
const MODELS: ComboboxOption[] = ["opus", "sonnet", "haiku"].map((value) => ({ value, label: `/model ${value}` }));
const MODEL_COMMAND = "/model ";

/** A field with its own Enter, such as the composer, and the commands it proposes while one types. */
export function Composer(): VNode {
	const [field, setField] = useState<HTMLTextAreaElement | null>(null);
	const [text, setText] = useState("");
	const [closed, setClosed] = useState(false);
	const [sent, setSent] = useState("");
	const write = (next: string): void => {
		setText(next);
		setClosed(false);
	};
	const completing = text.startsWith(MODEL_COMMAND);
	const options = (completing ? MODELS : COMMANDS).filter((each) => each.label.startsWith(text));
	return (
		<Show
			title='FieldOptions: type "/" and the focus stays in the field; after "/model " nothing is picked by itself'
			as="stack"
		>
			<TextAreaField
				ref={setField}
				label="Message"
				rows={2}
				value={text}
				onInput={write}
				onKeyDown={(event) => {
					if (event.key !== "Enter" || event.shiftKey) return;
					event.preventDefault();
					setSent(text);
					write("");
				}}
			/>
			<output data-testid="sent">{sent}</output>
			{field && !closed && text.startsWith("/") && options.length > 0 ? (
				<FieldOptions
					field={field}
					label="Commands"
					options={options}
					preselect={!completing}
					onPick={(value, by) => {
						if (completing) write(`${MODEL_COMMAND}${value}`);
						else if (by === "Enter") {
							setSent(value);
							write("");
						} else write(`${value} `);
						setClosed(completing);
					}}
					onClose={() => setClosed(true)}
				/>
			) : null}
		</Show>
	);
}

export function Suggestions(): VNode {
	return (
		<Show title="suggestions: what the browser proposes as one types; any other text is valid" as="grid">
			<TextField label="Language" suggestions={["en", "fr", "zh"]} hint="A code such as fr or pt-BR." />
			<TextField
				label="Node"
				icon="server"
				mono
				suggestions={[{ value: "7f3a11c9", label: "Workstation" }]}
				placeholder="Id of the node"
			/>
		</Show>
	);
}

export function Files(): VNode {
	const [archive, setArchive] = useState<File | null>(null);
	const [names, setNames] = useState(["notes.md", "report.pdf", "logo.svg"]);
	const add = (files: File[]): void => setNames([...names, ...files.map((file) => file.name)]);
	return (
		<>
			<Show title="DropZone: the file of a form; being sent; blocked" as="grid">
				<DropZone
					accept=".tar.gz,.tgz"
					inputLabel="Archive"
					label={archive ? archive.name : "Drop an archive here, or click to choose one"}
					hint={archive ? "Drop another one to replace it." : ".tar.gz or .tgz, 200 MB at most"}
					onPick={([file]) => setArchive(file ?? null)}
				/>
				<DropZone busy label="Reading backup.tar.gz…" onPick={add} />
				<DropZone disabled label="Drop an archive here, or click to choose one" onPick={add} />
			</Show>
			<Show title="DropArea: a folder that takes files anywhere; its FileButton does the same" as="stack">
				<DropArea
					label="Drop the files to add them to this folder"
					data-testid="folder"
					onDrop={(data) => add([...data.files])}
				>
					<div className="g-stack">
						<div className="an-row">
							<span className="an-grow an-type-label">Documents</span>
							<FileButton size="sm" multiple inputLabel="Documents to add" onPick={add}>
								Add files
							</FileButton>
						</div>
						<List label="Documents">
							{names.map((name) => (
								<ListRow key={name} leading="file" title={name} />
							))}
						</List>
					</div>
				</DropArea>
			</Show>
		</>
	);
}
