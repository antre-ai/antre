/** What the desktop and mobile apps (apps/tauri) tell the pages of the server they show. */
export interface AntreNativeApp {
	platform: "ios" | "android" | "macos" | "windows" | "linux";
	/** Session name the app uses when it pairs, e.g. "Antre on iPhone". */
	deviceName: string;
	/** Version of the app, not of the server. Apps from before the list of servers have neither this nor `serversUrl`. */
	version?: string;
	/** Page of the app that lists its servers; with `&forget` it asks whether to forget the one in use. */
	serversUrl?: string;
	/** Mobile only: which chat is on screen, so that the server does not push about it. */
	startPresence?(id: string, devicesBase: string, chatsPrefix: string): void;
}
