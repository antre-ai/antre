import { detectPasskeyName } from "./passkey-detect";

// Passkeys of the sign-in page, the first setup and the Security page.
//
// The WebAuthn server sends JSON with base64-encoded strings for fields
// that the browser Credential Management API expects as ArrayBuffers
// (challenge, user.id, credential ids). These helpers convert the server
// JSON to the browser API format, centralizing the one unavoidable type
// assertion needed to bridge Record<string, unknown> and the specific
// PublicKeyCredential*Options types.

/**
 * Decode a base64url-encoded string to an ArrayBuffer.
 * Handles both standard base64 and base64url (RFC 4648 §5) encoding.
 */
function base64ToArrayBuffer(b64: string): ArrayBuffer {
	let str = b64.replace(/-/g, "+").replace(/_/g, "/");
	while (str.length % 4) str += "=";
	const bin = atob(str);
	const buf = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
	return buf.buffer as ArrayBuffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const text = String.fromCharCode(...new Uint8Array(buffer));
	return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Browsers want the name of a site for a passkey. */
export function isIpAddress(): boolean {
	return /^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) || location.hostname.startsWith("[");
}

/**
 * Convert server-provided creation options JSON to the browser
 * PublicKeyCredentialCreationOptions format.
 *
 * Mutates the publicKey object in-place, converting base64 strings
 * to ArrayBuffers for challenge, user.id, and excludeCredentials[].id.
 */
function prepareCreationOptions(serverPk: Record<string, unknown>): PublicKeyCredentialCreationOptions {
	serverPk.challenge = base64ToArrayBuffer(serverPk.challenge as string);
	const user = serverPk.user as Record<string, unknown>;
	user.id = base64ToArrayBuffer(user.id as string);
	if (serverPk.excludeCredentials) {
		for (const c of serverPk.excludeCredentials as Array<Record<string, unknown>>) {
			c.id = base64ToArrayBuffer(c.id as string);
		}
	}
	// Bridge assertion: server JSON fields have been converted to ArrayBuffer
	// above, satisfying the PublicKeyCredentialCreationOptions contract.
	return serverPk as unknown as PublicKeyCredentialCreationOptions;
}

interface PasskeyChallenge {
	options: { publicKey: Record<string, unknown> };
	challenge_id: string;
}

/** The site that the passkey would be for, as the server sees it. */
export function relyingPartyOf({ options }: PasskeyChallenge): string | undefined {
	return (options.publicKey.rp as { id?: string } | undefined)?.id;
}

/** Asks the browser for a new passkey. Returns what the server waits for. */
export async function createPasskey({ options, challenge_id }: PasskeyChallenge, name: string): Promise<object> {
	const publicKey = prepareCreationOptions(options.publicKey);
	const passkey = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential;
	const { attestationObject, clientDataJSON } = passkey.response as AuthenticatorAttestationResponse;
	return {
		challenge_id,
		name: name.trim() || detectPasskeyName(passkey),
		credential: {
			id: passkey.id,
			rawId: arrayBufferToBase64(passkey.rawId),
			type: passkey.type,
			response: {
				attestationObject: arrayBufferToBase64(attestationObject),
				clientDataJSON: arrayBufferToBase64(clientDataJSON),
			},
		},
	};
}

/** Has the user sign in with a passkey. Returns what the server waits for. */
export async function answerWithPasskey({ options, challenge_id }: PasskeyChallenge): Promise<object> {
	const { publicKey } = options;
	publicKey.challenge = base64ToArrayBuffer(publicKey.challenge as string);
	for (const allowed of (publicKey.allowCredentials ?? []) as Array<Record<string, unknown>>) {
		allowed.id = base64ToArrayBuffer(allowed.id as string);
	}
	const passkey = (await navigator.credentials.get({
		publicKey: publicKey as unknown as PublicKeyCredentialRequestOptions,
	})) as PublicKeyCredential;
	const { authenticatorData, clientDataJSON, signature, userHandle } =
		passkey.response as AuthenticatorAssertionResponse;
	return {
		challenge_id,
		credential: {
			id: passkey.id,
			rawId: arrayBufferToBase64(passkey.rawId),
			type: passkey.type,
			response: {
				authenticatorData: arrayBufferToBase64(authenticatorData),
				clientDataJSON: arrayBufferToBase64(clientDataJSON),
				signature: arrayBufferToBase64(signature),
				userHandle: userHandle ? arrayBufferToBase64(userHandle) : null,
			},
		},
	};
}
