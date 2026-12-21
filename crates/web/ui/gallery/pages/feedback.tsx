import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { Button } from "../../src/components/ui/Button";
import { Card } from "../../src/components/ui/Card";
import { ActionCards } from "../../src/components/ui/ChoiceCards";
import { Disclosure } from "../../src/components/ui/Disclosure";
import { Notice, type NoticeTone } from "../../src/components/ui/Notice";
import { Page, Section as PageSection } from "../../src/components/ui/Page";
import { Progress } from "../../src/components/ui/Progress";
import { SecretShownOnce } from "../../src/components/ui/SecretShownOnce";
import { Spinner } from "../../src/components/ui/Spinner";
import { EmptyState, Loading } from "../../src/components/ui/States";
import { Toast } from "../../src/components/ui/Toast";
import { Section, Show } from "../show";

const TEXTS: Record<NoticeTone, string> = {
	neutral: "Antre reads this folder at each start.",
	info: "A new version is ready. It installs at the next start.",
	ok: "The channel is connected.",
	warn: "This key expires in three days.",
	error: "The provider refused the key.",
};
const TONES = Object.keys(TEXTS) as NoticeTone[];
const noop = (): void => undefined;

export function FeedbackPage(): VNode {
	const [secretShown, setSecretShown] = useState(true);
	return (
		<>
			<Section name="Notice">
				<Show title="Tones" as="stack">
					{TONES.map((tone) => (
						<Notice key={tone} tone={tone} live="off">
							{TEXTS[tone]}
						</Notice>
					))}
				</Show>
				<Show title="An error with what to do, the raw answer folded, and a close button" as="stack">
					<Notice
						tone="error"
						title="Telegram is disconnected"
						details={'401 Unauthorized\n{"ok":false,"description":"Unauthorized"}'}
						actions={
							<>
								<Button size="sm" variant="primary">
									Change the token
								</Button>
								<Button size="sm">Try again</Button>
							</>
						}
						onDismiss={noop}
					>
						The bot token was revoked. Messages wait until a new one is set.
					</Notice>
				</Show>
				<Show title="SecretShownOnce: whole, with a button that says it was kept" as="stack">
					{secretShown ? (
						<SecretShownOnce
							title="Copy this key now"
							text="It cannot be shown again."
							label="API key"
							secret="ak-test-0000-0000-0000-0000-0000-0000-0000-0000"
							onClose={() => setSecretShown(false)}
							data-testid="secret"
						/>
					) : null}
				</Show>
				<Show title="compact: one line above the composer" as="stack">
					<Notice
						tone="warn"
						compact
						data-testid="compact-plain"
						actions={
							<>
								<Button size="sm">Use another account</Button>
								<Button size="sm" variant="ghost">
									Stop waiting
								</Button>
							</>
						}
					>
						Quota reached. Goes on at 14:00.
					</Notice>
					<Notice
						tone="warn"
						compact
						title="Voice is off"
						actions={<Button size="sm">Turn the voice on</Button>}
						onDismiss={noop}
						data-testid="compact-title"
					>
						The answer was read by nobody: the provider refused the key twenty minutes ago.
					</Notice>
				</Show>
			</Section>
			<Section name="Toast">
				<Show title="Outcome of an action; leaves by itself" as="grid">
					<Toast tone="ok" title="Channel saved" onDismiss={noop} />
					<Toast tone="info" title="Chat archived" action={{ label: "Undo", onClick: noop }} onDismiss={noop} />
					<Toast tone="error" title="Could not save" onDismiss={noop}>
						The disk is full.
					</Toast>
				</Show>
			</Section>
			<Section name="EmptyState">
				<Show title="Block, and compact in a card" as="grid">
					<Card>
						<EmptyState
							icon="chat"
							title="No channel yet"
							action={
								<Button variant="primary" icon="plus">
									Add a channel
								</Button>
							}
						>
							Connect Telegram, Matrix or your email to talk to your agents from there.
						</EmptyState>
					</Card>
					<Card title="Recent runs">
						<EmptyState compact title="No run yet." />
					</Card>
				</Show>
				<Show title="In a section, on the line of its text; cards as its action" as="stack">
					<PageSection title="Devices" hint="What may open Antre without the password." data-testid="empty-section">
						<EmptyState compact title="No device yet." action={<Button size="sm">Pair a device</Button>} />
					</PageSection>
					<Page title="Voice" subtitle="In a page, under its title." data-testid="empty-page">
						<EmptyState compact title="No voice yet." />
					</Page>
					<EmptyState
						icon="plug"
						title="No connection yet"
						data-testid="empty-cards"
						action={
							<ActionCards
								label="Add a connection"
								onSelect={noop}
								options={[
									{ value: "mail", title: "Email", icon: "mail" },
									{ value: "calendar", title: "Calendar", icon: "calendar" },
								]}
							/>
						}
					/>
				</Show>
			</Section>
			<Section name="Loading, Spinner, Progress">
				<Show title="Loading; the gold spinner is for a working agent only">
					<Loading />
					<Loading label="Reading 1,204 files…" />
					<Spinner tone="agent" />
				</Show>
				<Show title="Progress: known, close to a limit, over it, unknown" as="grid">
					<Progress label="Download" value={42} detail="1.2 of 2.9 GB" />
					<Progress label="Weekly limit" value={86} detail="86%" tone="warn" />
					<Progress label="Daily limit" value={100} detail="100%" tone="error" />
					<Progress label="Installing" />
				</Show>
			</Section>
			<Section name="Disclosure">
				<Show title="Closed, open" as="stack">
					<Disclosure label="Advanced settings">Content</Disclosure>
					<Disclosure label="Advanced settings" defaultOpen>
						<Notice tone="neutral">Most people never need these.</Notice>
					</Disclosure>
				</Show>
			</Section>
		</>
	);
}
