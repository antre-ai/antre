// What comes after an action or a read: what failed, what is wrong in a form, and where the keyboard goes on from.

import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../src/components/ui/Button";
import { Actions, Card } from "../../src/components/ui/Card";
import { Dialog } from "../../src/components/ui/Dialog";
import { Disclosure } from "../../src/components/ui/Disclosure";
import { RefusalNotice, RetryNotice, RowFailure } from "../../src/components/ui/Failures";
import { useFormErrors } from "../../src/components/ui/form-errors";
import { useUniqueId } from "../../src/components/ui/hooks";
import { TextField } from "../../src/components/ui/Input";
import { focusNext, keepFocus } from "../../src/components/ui/kept-focus";
import { List, ListRow } from "../../src/components/ui/List";
import { FormMessage } from "../../src/components/ui/Notice";
import { TagField } from "../../src/components/ui/TagInput";
import { Section, Show } from "../show";

const noop = (): void => undefined;
const LONG_REASON =
	"error returned from database: (code: 5) database is locked by another program that reads it, close it and ask again";

/** The first two reads fail. */
function Read(): VNode {
	const [tries, setTries] = useState(1);
	const [reading, setReading] = useState(false);
	function retry(): void {
		setReading(true);
		setTimeout(() => {
			setTries(tries + 1);
			setReading(false);
		}, 300);
	}
	return (
		<div ref={keepFocus} className="g-stack">
			<Card title="Keys" flush={tries > 2}>
				{tries > 2 ? (
					<List label="Keys">
						<ListRow title="ci-runner" actions={<Button size="sm">Edit ci-runner</Button>} />
					</List>
				) : (
					<RetryNotice title="Could not load the keys" retrying={reading} onRetry={retry}>
						The database is locked.
					</RetryNotice>
				)}
			</Card>
		</div>
	);
}

/** The first one cannot be removed. */
function Rows(): VNode {
	const [names, setNames] = useState(["Build server", "Laptop", "Phone"]);
	const [refused, setRefused] = useState(false);
	function remove(name: string): void {
		if (name === "Build server" && !refused) setRefused(true);
		else setNames(names.filter((other) => other !== name));
	}
	return (
		<div ref={keepFocus} className="g-stack" data-testid="devices">
			<Card title="Devices" flush={names.length > 0}>
				{names.length > 0 ? (
					<List label="Devices">
						{names.map((name) => (
							<ListRow
								key={name}
								title={name}
								error={
									refused && name === "Build server" ? (
										<RowFailure>Could not remove Build server: a run uses it</RowFailure>
									) : null
								}
								actions={
									<Button size="sm" onClick={() => remove(name)}>
										Remove {name}
									</Button>
								}
							/>
						))}
					</List>
				) : (
					"No device is left."
				)}
			</Card>
		</div>
	);
}

/** A panel under the buttons of its row: it names the one that opens it, since another one stands between them. */
function OpenedInRow(): VNode {
	const [reviewing, setReviewing] = useState(false);
	const reviewButton = useUniqueId();
	return (
		<div ref={keepFocus}>
			<List label="Mods">
				<ListRow
					title="Board"
					actions={
						<>
							<Button id={reviewButton} size="sm" aria-expanded={reviewing} onClick={() => setReviewing(!reviewing)}>
								Review Board
							</Button>
							<Button size="sm">Settings of Board</Button>
						</>
					}
				>
					{reviewing ? (
						<div data-opened={reviewButton} className="py-2">
							<Button size="sm" onClick={() => setReviewing(false)}>
								Approve Board
							</Button>
						</div>
					) : null}
				</ListRow>
			</List>
		</div>
	);
}

/** The list adds what was typed when it is left: the page is drawn while the focus goes to the next field. */
function SenderFields(): VNode {
	const [operators, setOperators] = useState(["alice"]);
	const [token, setToken] = useState("");
	return (
		<>
			<TagField label="Operators" values={operators} onChange={setOperators} />
			<TextField label="Bot token" value={token} onInput={setToken} />
		</>
	);
}

function Senders(): VNode {
	const [open, setOpen] = useState(false);
	return (
		<div ref={keepFocus} className="g-stack" data-testid="senders">
			<SenderFields />
			<Actions>
				<Button onClick={() => setOpen(true)}>Edit the senders</Button>
			</Actions>
			<Dialog open={open} onClose={() => setOpen(false)} title="Senders">
				<div className="g-stack">
					<SenderFields />
				</div>
			</Dialog>
		</div>
	);
}

const ADD = "add-host";

/** A form that takes the place of its button. */
function AddHost(): VNode {
	const [adding, setAdding] = useState(false);
	const errors = useFormErrors("host");
	const [values, setValues] = useState({ name: "", port: "70000" });
	const write = (changed: Partial<typeof values>): void => setValues({ ...values, ...changed });

	function close(): void {
		setAdding(false);
		focusNext(`#${ADD}`);
	}
	function save(event: Event): void {
		event.preventDefault();
		const wrong = {
			name: values.name ? null : "Enter a name.",
			port: Number(values.port) < 65_536 ? null : "Enter a port between 1 and 65535.",
		};
		if (!errors.accept(wrong)) return;
		if (values.name === "taken") errors.refuse("A host has this name already.");
		else close();
	}
	return (
		<div ref={keepFocus} className="g-stack">
			{adding ? (
				<form className="g-stack" onSubmit={save} noValidate aria-label="Host">
					<TextField
						{...errors.field("name")}
						label="Host name"
						value={values.name}
						onInput={(name) => write({ name })}
					/>
					<Disclosure label="Connection">
						<TextField
							{...errors.field("port")}
							label="Port"
							inputMode="numeric"
							value={values.port}
							onInput={(port) => write({ port })}
						/>
					</Disclosure>
					<FormMessage error={errors.refusal} />
					<Actions>
						<Button onClick={close}>Cancel</Button>
						<Button type="submit" variant="primary">
							Save the host
						</Button>
					</Actions>
				</form>
			) : (
				<div>
					<Button id={ADD} icon="plus" onClick={() => setAdding(true)}>
						Add a host
					</Button>
				</div>
			)}
		</div>
	);
}

export function OutcomesPage(): VNode {
	return (
		<>
			<Section name="RetryNotice">
				<Show title="A read that failed: the notice stays, and keeps the focus, until the answer" as="grid">
					<Read />
				</Show>
				<Show title="With the raw error folded, being asked again, and when something else is at work" as="stack">
					<RetryNotice title="Could not read the registry" details={LONG_REASON} onRetry={noop}>
						Antre cannot reach it.
					</RetryNotice>
					<RetryNotice title="Could not load the sessions" retrying onRetry={noop}>
						{LONG_REASON}
					</RetryNotice>
					<RetryNotice compact disabled onRetry={noop}>
						Could not load the usage.
					</RetryNotice>
				</Show>
			</Section>
			<Section name="RefusalNotice">
				<Show title="The answer to a step of a wizard, with the lines of the server" as="stack">
					<RefusalNotice
						title="Could not sign in"
						reason={"The key was refused.\nCheck that it can list the models."}
					/>
				</Show>
			</Section>
			<Section name="RowFailure and keepFocus">
				<Show title="Remove: the first answer is a refusal, then the focus goes to the next row, else to the title">
					<div className="g-tight">
						<Rows />
					</div>
				</Show>
				<Show title="One line for each thing that failed" as="stack">
					<List label="Skills">
						<ListRow
							title="Built-in skills"
							meta="6 skills in 2 categories"
							error={
								<RowFailure>
									{["Could not change Media: locked", `Could not change Research: ${LONG_REASON}`]}
								</RowFailure>
							}
							actions={<Button size="sm">Turn all off</Button>}
						/>
					</List>
				</Show>
			</Section>
			<Section name="keepFocus and a field that draws when it is left">
				<Show title="A name typed in the list is added, and the focus stays where the user goes" as="stack">
					<div className="g-narrow">
						<Senders />
					</div>
				</Show>
			</Section>
			<Section name="data-opened">
				<Show title="Approve: the focus goes back to Review, not to what was crossed to reach the panel" as="stack">
					<OpenedInRow />
				</Show>
			</Section>
			<Section name="useFormErrors">
				<Show title="Save goes to the first wrong field, opens its part, and typing takes its error away" as="stack">
					<div className="g-narrow">
						<AddHost />
					</div>
				</Show>
			</Section>
		</>
	);
}
