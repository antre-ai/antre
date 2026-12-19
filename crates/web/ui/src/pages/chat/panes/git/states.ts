// How the states of a pull request and of its checks look.

import type { Tone } from "../../../../components/ui/Badge";
import type { IconName } from "../../../../components/ui/Icon";
import type { CheckState, PullRequest } from "./api";

export const PULL_TONES: Record<PullRequest["state"], Tone> = {
	open: "ok",
	draft: "neutral",
	merged: "accent",
	closed: "neutral",
};

export const CHECK_ICONS: Record<CheckState, IconName> = {
	success: "check",
	failure: "x",
	pending: "clock",
	neutral: "info",
};

export const CHECK_TONES: Record<CheckState, string> = {
	success: "text-state-ok",
	failure: "text-state-error",
	pending: "text-state-warn",
	neutral: "text-ink-muted",
};
