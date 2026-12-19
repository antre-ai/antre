import type { Tone } from "../../components/ui/Badge";

/** Badge of a background command or of a delegated task. */
export const TASK_TONES: Record<"running" | "completed" | "failed" | "cancelled", Tone> = {
	running: "accent",
	completed: "ok",
	failed: "error",
	cancelled: "neutral",
};
