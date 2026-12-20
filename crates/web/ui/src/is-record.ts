/** Whether a value from outside (an answer, a message, a tool) is an object whose fields can be read: not an array. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
