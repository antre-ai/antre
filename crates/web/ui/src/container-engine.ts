// The name of a container engine, as the pages write it.

const ENGINE_NAMES: Record<string, string> = {
	"apple-container": "Apple Container",
	docker: "Docker",
	podman: "Podman",
};

/** `backend` is the `backend` of a container that `/api/sandbox/containers` lists. */
export function engineName(backend: string): string {
	return ENGINE_NAMES[backend] ?? backend;
}
