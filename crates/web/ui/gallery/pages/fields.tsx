import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Badge } from "../../src/components/ui/Badge";
import { Button, ButtonLink } from "../../src/components/ui/Button";
import { Actions } from "../../src/components/ui/Card";
import { Checkbox, Switch } from "../../src/components/ui/Checkbox";
import { Combobox, ComboboxField, type ComboboxOption } from "../../src/components/ui/Combobox";
import { EmojiField } from "../../src/components/ui/EmojiField";
import { Field, Fieldset } from "../../src/components/ui/Field";
import { DropZone } from "../../src/components/ui/Files";
import { InlineEdit } from "../../src/components/ui/InlineEdit";
import { Input, SearchInput, TextField } from "../../src/components/ui/Input";
import { FormMessage } from "../../src/components/ui/Notice";
import { renderInto } from "../../src/components/ui/render";
import { Segmented } from "../../src/components/ui/Segmented";
import { Select, SelectField } from "../../src/components/ui/Select";
import { SliderField } from "../../src/components/ui/Slider";
import { TagField } from "../../src/components/ui/TagInput";
import { TextAreaField } from "../../src/components/ui/Textarea";
import { Section, Show } from "../show";
import { Composer, Files, Providers, Suggestions } from "./lists";

const REGIONS = [
	{ value: "eu", label: "Europe" },
	{ value: "us", label: "United States" },
	{ value: "apac", label: "Asia Pacific", disabled: true },
];

const VOICES: ComboboxOption[] = [
	{ value: "alloy", label: "Alloy" },
	{ value: "verse", label: "Verse", meta: "Calm" },
];

const MODELS: ComboboxOption[] = [
	{
		value: "opus",
		label: "Claude Opus 5.5",
		description: "claude-opus-5-5",
		meta: "Anthropic",
		icon: "spark",
		badges: <Badge size="sm">1M</Badge>,
		group: "Favourites",
	},
	{ value: "sonnet", label: "Claude Sonnet 5.5", meta: "Anthropic", group: "Anthropic" },
	{ value: "haiku", label: "Claude Haiku 5.5", meta: "Anthropic", group: "Anthropic" },
	{ value: "old", label: "Claude Instant", meta: "retired", group: "Anthropic", disabled: true },
	...["Qwen 3 Coder 480B Instruct FP8", "Llama 4 Maverick", "Mistral Large 3", "DeepSeek V4", "GLM 5", "Kimi K3"].map(
		(label) => ({ value: label, label, meta: "Ollama", group: "On this computer" }),
	),
];

function TextFields(): VNode {
	const [name, setName] = useState("Atlas");
	const [digits, setDigits] = useState("12345");
	const [key, setKey] = useState("sk-test-0000");
	const [search, setSearch] = useState("provider");
	return (
		<>
			<Show title="TextField: plain, with a hint, required, with an error" as="grid">
				<TextField label="Name" value={name} onInput={setName} />
				<TextField label="Folder" mono value="~/Projects/atlas" hint="Where the agent works." />
				<TextField label="Bot token" required placeholder="123456:ABC…" hint="From @BotFather." />
				<TextField label="Server address" value="matrix.example" error="Not a full address. Start it with https://." />
			</Show>
			<Show title="Disabled, read-only, with an icon, with a unit" as="grid">
				<TextField label="Name" value="Atlas" disabled hint="Set by the server." />
				<TextField label="Instance id" value="7f3a-11c9" mono readOnly />
				<TextField label="Website" icon="globe" type="url" placeholder="https://" />
				<TextField label="Timeout" type="number" value={30} end={<span className="an-hint">seconds</span>} />
			</Show>
			<Show title="Password, search, a field that refuses letters, a date" as="grid">
				<TextField
					label="API key"
					type="password"
					value={key}
					onInput={setKey}
					labelEnd={
						<ButtonLink variant="link" href="https://example.com" external>
							Get a key
						</ButtonLink>
					}
				/>
				<Field label="Filter">
					<SearchInput label="Filter the providers" value={search} onInput={setSearch} />
				</Field>
				<TextField
					label="Code"
					inputMode="numeric"
					mono
					value={digits}
					onInput={(text) => setDigits(text.replace(/\D/g, ""))}
					hint="Digits only."
				/>
				<TextField label="Runs at" type="datetime-local" value="2027-01-04T09:00" />
			</Show>
			<Show title="TextAreaField" as="grid">
				<TextAreaField label="Instructions" rows={4} placeholder="What this agent should always do." />
				<TextAreaField label="Advanced JSON" mono rows={4} value={'{\n  "retries": 3\n}'} hint="Optional." />
			</Show>
			<Show title='size="sm", for toolbars'>
				<div className="g-short">
					<Input size="sm" aria-label="Small" value="Small" />
				</div>
				<div className="g-short">
					<Select size="sm" aria-label="Region" value="eu" onChange={() => undefined} options={REGIONS} />
				</div>
			</Show>
		</>
	);
}

function Lists(): VNode {
	const [region, setRegion] = useState("eu");
	const [none, setNone] = useState("");
	const [model, setModel] = useState("opus");
	const [unset, setUnset] = useState("");
	const [voice, setVoice] = useState("my-cloned-voice");
	const [senders, setSenders] = useState(["@sam", "@noor", "+33 6 00 00 00 00"]);
	return (
		<>
			<Show title="SelectField: picked, nothing picked, in error, disabled, nothing to pick" as="grid">
				<SelectField label="Region" value={region} onChange={setRegion} options={REGIONS} />
				<SelectField
					label="Region"
					value={none}
					onChange={setNone}
					options={REGIONS}
					placeholder="Pick a region"
					hint="Where the data stays."
				/>
				<SelectField label="Region" value="" onChange={setRegion} options={REGIONS} error="Pick a region." />
				<SelectField label="Region" value="eu" onChange={setRegion} options={REGIONS} disabled />
				<SelectField label="Device" value="" onChange={() => undefined} options={[]} placeholder="No running device" />
			</Show>
			<Show title="ComboboxField: a long list with a search and groups" as="grid">
				<ComboboxField label="Model" value={model} onChange={setModel} options={MODELS} search="Search models" />
				<ComboboxField
					label="Model for summaries"
					value={unset}
					onChange={setUnset}
					options={MODELS}
					emptyLabel="Same as the chat"
					hint="Used when a chat gets long."
				/>
				<ComboboxField
					label="Project"
					value=""
					onChange={() => undefined}
					options={[]}
					placeholder="No project yet"
					disabled
				/>
				<ComboboxField
					label="Voice"
					value={voice}
					onChange={setVoice}
					options={VOICES}
					hint="allowOther takes any other text too."
					allowOther
				/>
				<ComboboxField
					label="Model for images"
					value={model}
					onChange={setModel}
					options={MODELS}
					hint="Used for what an agent draws."
					disabledReason="Connect a provider that draws first."
				/>
				<Field label="Small">
					<Combobox size="sm" value={model} onChange={setModel} options={MODELS} />
				</Field>
			</Show>
			<Show title="Combobox as a chip of a toolbar; waiting for its options; blocked">
				<Combobox
					chip="default"
					icon="spark"
					aria-label="Chat model"
					value={model}
					onChange={setModel}
					options={MODELS}
				/>
				<Combobox
					chip="default"
					icon="folder"
					aria-label="Folder"
					value=""
					placeholder="Folder"
					onChange={() => undefined}
					options={[]}
					search="Search folders"
					onSearch={() => undefined}
					status="Looking…"
				/>
				<Combobox
					chip="default"
					aria-label="Effort"
					value=""
					placeholder="Effort"
					onChange={() => undefined}
					options={[]}
					disabledReason="This model has one effort"
				/>
			</Show>
			<Show title="TagField" as="grid">
				<TagField
					label="Allowed senders"
					values={senders}
					onChange={setSenders}
					placeholder="Add a name"
					hint="Enter or a comma adds one."
				/>
				<TagField label="Allowed senders" values={[]} onChange={() => undefined} error="Add at least one sender." />
			</Show>
		</>
	);
}

function Forms(): VNode {
	const [name, setName] = useState("Release notes");
	const [renaming, setRenaming] = useState(true);
	const [volume, setVolume] = useState(40);
	const [transport, setTransport] = useState("stdio");
	const nameRef = useRef<HTMLButtonElement>(null);
	return (
		<>
			<Show title='layout="row": a settings row' as="stack">
				<SelectField
					layout="row"
					label="Region"
					hint="Where the data stays. It can be changed until the first backup."
					value="eu"
					onChange={() => undefined}
					options={REGIONS}
				/>
				<TextField layout="row" label="Port" type="number" value={8080} error="Port 8080 is in use. Pick another." />
			</Show>
			<Show title="SliderField, and a Segmented named by its Field" as="grid">
				<SliderField
					label="Sensitivity"
					value={volume}
					onInput={setVolume}
					step={5}
					valueText={(percent) => `${percent} %`}
					hint="Higher hears a quiet voice."
				/>
				<Field label="Transport" hint="How Antre talks to the server.">
					<Segmented
						value={transport}
						onChange={setTransport}
						options={[
							{ value: "stdio", label: "Command" },
							{ value: "http", label: "HTTP" },
						]}
					/>
				</Field>
			</Show>
			<Show title="Fieldset, then the outcome of the form beside its buttons" as="stack">
				<Fieldset legend="Proxy" hint="Only for calls to the providers.">
					<div className="an-fields-row">
						<TextField label="Host" value="proxy.local" mono />
						<TextField label="Port" type="number" value={3128} />
					</div>
				</Fieldset>
				<Fieldset legend="The key can" data-testid="boxes">
					<Checkbox label="Read the chats" checked onChange={() => undefined} />
					<Checkbox label="Write messages" hint="In the chats it opened." checked={false} onChange={() => undefined} />
					<Checkbox label="Change the settings" checked={false} onChange={() => undefined} />
				</Fieldset>
				<Actions align="end">
					<FormMessage error="The proxy does not answer." />
					<Button>Cancel</Button>
					<Button variant="primary">Save the proxy</Button>
				</Actions>
				<Actions align="end">
					<FormMessage error="The proxy was not saved." reason="The disk is full." />
					<Button variant="primary">Save the proxy</Button>
				</Actions>
				<Actions align="end">
					<FormMessage success="Saved" />
					<Button variant="primary">Save the proxy</Button>
				</Actions>
			</Show>
			<Show title="focusOnMount: the field of a form that opens; a ref brings back to it" as="stack">
				<Note />
				<OpenedFields />
			</Show>
			<Show title="InlineEdit: renames where the name is shown" as="stack">
				<div className="g-narrow">
					{renaming ? (
						<InlineEdit
							label="Chat name"
							value={name}
							returnFocus={nameRef}
							onCommit={(next) => {
								setName(next);
								setRenaming(false);
							}}
							onCancel={() => setRenaming(false)}
						/>
					) : (
						<Button ref={nameRef} variant="ghost" icon="edit" onClick={() => setRenaming(true)}>
							{name}
						</Button>
					)}
				</div>
			</Show>
		</>
	);
}

function Note(): VNode {
	const [open, setOpen] = useState(false);
	const field = useRef<HTMLInputElement>(null);
	return (
		<>
			<Actions>
				<Button aria-expanded={open} onClick={() => setOpen(!open)}>
					Add a note
				</Button>
				<Button disabled={!open} onClick={() => field.current?.focus()}>
					Go to the note
				</Button>
			</Actions>
			{open ? <TextField ref={field} focusOnMount label="Note" /> : null}
		</>
	);
}

const noop = (): void => undefined;

const OPENED: Record<string, VNode> = {
	none: <span className="an-hint">No form is open.</span>,
	text: <TextField label="Name" focusOnMount />,
	password: <TextField label="Key" type="password" focusOnMount />,
	search: <SearchInput label="Search the notes" value="" onInput={noop} focusOnMount />,
	area: <TextAreaField label="Instructions" focusOnMount />,
	select: <SelectField label="Region" value="eu" onChange={noop} options={REGIONS} focusOnMount />,
	combobox: <ComboboxField label="Voice" value="alloy" onChange={noop} options={VOICES} focusOnMount />,
	tags: <TagField label="Senders" values={[]} onChange={noop} focusOnMount />,
	slider: <SliderField label="Volume" value={5} min={0} max={10} focusOnMount />,
	emoji: <EmojiField label="Emoji" value="" onChange={noop} focusOnMount />,
	file: <DropZone label="Drop a backup here" onPick={noop} focusOnMount />,
	checkbox: <Checkbox label="Keep a copy" checked onChange={noop} focusOnMount />,
	switch: <Switch label="Notify me" checked onChange={noop} focusOnMount />,
};

function OpenedFields(): VNode {
	const [kind, setKind] = useState("none");
	return (
		<>
			<Select
				aria-label="Form to open"
				value={kind}
				onChange={setKind}
				options={Object.keys(OPENED).map((value) => ({ value, label: value }))}
			/>
			<div key={kind} data-testid="opened">
				{OPENED[kind]}
			</div>
		</>
	);
}

function Identity(): VNode {
	const [emoji, setEmoji] = useState("🦊");
	const [other, setOther] = useState("");
	const [badge, setBadge] = useState("");
	return (
		<Show title="EmojiField, on the line of the name; nothing picked yet" as="stack">
			<div className="g-line g-top">
				<EmojiField label="Emoji" value={emoji} onChange={setEmoji} />
				<TextField label="Name" defaultValue="Renard" />
			</div>
			<EmojiField label="Mascot" value={other} onChange={setOther} placeholder="🐾" hint="Shown beside the name." />
			<EmojiField label="Badge" value={badge} onChange={setBadge} />
		</Show>
	);
}

/** What code that builds DOM by hand does: one `render()` root per component. */
function HandMade(): VNode {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const { current: parent } = ref;
		if (!parent) return;
		const drawn = ["First", "Second"].map((label) =>
			renderInto(parent, <TextField label={`${label} field`} defaultValue={label} />),
		);
		return () => {
			for (const each of drawn) each.remove();
		};
	}, []);
	return (
		<Show title="renderInto: from code that builds DOM by hand" as="stack">
			<div ref={ref} className="an-fields-row" />
		</Show>
	);
}

export function FieldsPage(): VNode {
	return (
		<>
			<Section name="Text">
				<TextFields />
				<Suggestions />
			</Section>
			<Section name="Lists of options">
				<Lists />
				<Providers />
				<Composer />
			</Section>
			<Section name="Forms">
				<Forms />
				<Identity />
				<HandMade />
			</Section>
			<Section name="Files">
				<Files />
			</Section>
		</>
	);
}
