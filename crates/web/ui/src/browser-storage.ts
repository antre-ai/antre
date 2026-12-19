// What the browser keeps for this site. One that refuses the data of sites
// throws on any use of localStorage: a choice then lasts as long as the page.

const unsaved = new Map<string, string>();

export function readStored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return unsaved.get(key) ?? null;
	}
}

export function writeStored(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		unsaved.set(key, value);
	}
}
