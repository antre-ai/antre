// ── How full the context is, beside the send button ──────────

import type { VNode } from "preact";
import { contextMeter } from "../../chat-ui";
import { Button } from "../../components/ui/Button";
import { classNames } from "../../components/ui/class-names";
import { t } from "../../i18n";
import { showContext } from "./slash-commands";

const WARN_PCT = 80;
const FULL_PCT = 95;

export function ContextMeter(): VNode {
	const { count, sentence, percent, notes } = contextMeter.value;
	const isEmpty = count === null && notes.length === 0;
	const explanation = [sentence, ...notes].filter(Boolean).join(". ");
	return (
		<Button
			id="tokenBar"
			variant="ghost"
			size="sm"
			className={classNames(
				"token-bar an-meter",
				percent >= FULL_PCT ? "an-meter--full" : percent >= WARN_PCT && "an-meter--warn",
				isEmpty && "hidden!",
			)}
			aria-label={[explanation, t("chat:contextMeter.open")].filter(Boolean).join(". ")}
			title={sentence ?? undefined}
			onClick={showContext}
		>
			{count === null ? null : (
				<>
					<span className="an-meter__ring" style={{ "--p": String(percent) }} />
					<span>{count}</span>
				</>
			)}
			{notes.map((note) => (
				<span key={note} className="token-bar-note">
					{note}
				</span>
			))}
		</Button>
	);
}
