// ── Shared channel RPC wrappers and validation ────────────────
//
// Used by page-channels.js and onboarding-view.js.

import { get as getGon } from "./gon";
import { sendRpc } from "./helpers";
import { t } from "./i18n";
import { ChannelType } from "./types";

export const MATRIX_DOCS_URL = "https://antre-ai.github.io/docs/matrix";
export const MATRIX_DEFAULT_HOMESERVER = "https://matrix.org";
export function matrixEncryptionGuidance(): string {
	return t("channels:matrix.encryptionGuidance");
}

export function matrixAuthModeGuidance(authMode: string | undefined): string {
	const mode = normalizeMatrixAuthMode(authMode);
	if (mode === "oidc") return t("channels:matrix.oidcGuidance");
	if (mode === "password") return t("channels:matrix.passwordGuidance");
	return t("channels:matrix.tokenGuidance");
}

/** The database that holds the channels added in the interface. */
export function channelStoragePath(): string {
	return String(getGon("channel_storage_db_path") || "").trim() || "antre.db";
}

export function channelStorageNote(): string {
	return t("channels:form.storageNoteText", { dbPath: channelStoragePath() });
}

interface ValidationSuccess {
	valid: true;
}

interface ValidationFailure {
	valid: false;
	/** The `data-field` of the field at fault. */
	field: string;
	error: string;
}

type ValidationResult = ValidationSuccess | ValidationFailure;

interface ValidateChannelOptions {
	matrixAuthMode?: string;
	matrixUserId?: string;
}

/** Names the account as the form of the service does. */
function accountIdError(type: string): string {
	if (type === ChannelType.Telegram) return t("channels:validation.usernameRequired");
	if (type === ChannelType.MsTeams) return t("channels:validation.appIdRequired");
	return t("channels:form.accountIdRequired");
}

/**
 * Validate required channel fields before submission, in the order of the forms.
 */
export function validateChannelFields(
	type: string,
	accountId: string,
	credential: string,
	options: ValidateChannelOptions = {},
): ValidationResult {
	if (!accountId.trim()) {
		return { valid: false, field: "accountId", error: accountIdError(type) };
	}
	if (
		type === ChannelType.Matrix &&
		normalizeMatrixAuthMode(options.matrixAuthMode) === "password" &&
		!String(options.matrixUserId || "").trim()
	) {
		return { valid: false, field: "userId", error: t("channels:matrix.userIdRequiredForPassword") };
	}
	if (!credential.trim() && normalizeMatrixAuthMode(options.matrixAuthMode) !== "oidc") {
		if (type === ChannelType.Matrix) {
			return { valid: false, field: "credential", error: matrixCredentialError(options.matrixAuthMode) };
		}
		return {
			valid: false,
			field: "credential",
			error:
				type === ChannelType.MsTeams ? t("channels:teams.appPasswordRequired") : t("channels:slack.botTokenRequired"),
		};
	}
	return { valid: true };
}

export function normalizeMatrixAuthMode(authMode: string | undefined): string {
	if (authMode === "oidc") return "oidc";
	if (authMode === "password") return "password";
	return "access_token";
}

export function normalizeMatrixOwnershipMode(mode: string | undefined): string {
	return mode === "antre_owned" ? "antre_owned" : "user_managed";
}

export function matrixOwnershipModeGuidance(authMode: string | undefined, ownershipMode: string | undefined): string {
	const mode = normalizeMatrixAuthMode(authMode);
	if (mode !== "password" && mode !== "oidc") {
		return t("channels:matrix.tokenOwnership");
	}
	return normalizeMatrixOwnershipMode(ownershipMode) === "antre_owned"
		? t("channels:matrix.antreOwned")
		: t("channels:matrix.userManaged");
}

export function matrixCredentialLabel(authMode: string | undefined): string {
	return normalizeMatrixAuthMode(authMode) === "password"
		? t("channels:matrix.authPassword")
		: t("channels:matrix.authAccessToken");
}

export function matrixCredentialPlaceholder(authMode: string | undefined): string {
	return normalizeMatrixAuthMode(authMode) === "password" ? t("channels:matrix.accountPassword") : "syt_...";
}

export function matrixCredentialError(authMode: string | undefined): string {
	return normalizeMatrixAuthMode(authMode) === "password"
		? t("channels:matrix.passwordRequired")
		: t("channels:matrix.tokenRequired");
}

function randomSuffix(length: number): string {
	if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
		const bytes = new Uint8Array(length);
		window.crypto.getRandomValues(bytes);
		return Array.from(bytes, (byte) => (byte % 36).toString(36)).join("");
	}
	let value = "";
	while (value.length < length) {
		value += Math.floor(Math.random() * 36).toString(36);
	}
	return value.slice(0, length);
}

function slugifyMatrixAccountPart(value: string | undefined): string {
	return String(value || "")
		.toLowerCase()
		.trim()
		.replace(/^@/, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");
}

function matrixHomeserverHost(homeserver: string | undefined): string {
	let raw = String(homeserver || "").trim();
	if (!raw) return "";
	if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
	try {
		return new URL(raw).hostname;
	} catch (_error) {
		return "";
	}
}

interface DeriveMatrixAccountIdOptions {
	userId?: string;
	homeserver?: string;
}

/**
 * Generate a local Matrix account identifier for Antre.
 * Prefer the Matrix user ID when present, otherwise derive from homeserver.
 */
export function deriveMatrixAccountId(options: DeriveMatrixAccountIdOptions = {}): string {
	const userSlug = slugifyMatrixAccountPart(options.userId);
	if (userSlug) return userSlug.slice(0, 80);

	const hostSlug = slugifyMatrixAccountPart(matrixHomeserverHost(options.homeserver));
	const base = hostSlug || "matrix";
	return `${base}-${randomSuffix(6)}`.slice(0, 80);
}

/**
 * Generate a local Signal account identifier for Antre.
 * Derive from the phone number when present, otherwise use a random suffix.
 */
export function deriveSignalAccountId(account?: string): string {
	const slug = String(account || "")
		.trim()
		.replace(/^\+/, "")
		.replace(/[^a-z0-9]+/gi, "-")
		.replace(/^-|-$/g, "");
	if (slug) return `signal-${slug}`.slice(0, 80);
	return `signal-${randomSuffix(6)}`;
}

/**
 * Normalize Matrix OTP cooldown input to a positive integer.
 */
export function normalizeMatrixOtpCooldown(value: string | number | null | undefined, fallback: number = 300): number {
	const parsed = Number.parseInt(String(value || ""), 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

interface ParseOk {
	ok: true;
	value: Record<string, unknown>;
}

interface ParseError {
	ok: false;
	error: string;
}

type ParseResult = ParseOk | ParseError;

/**
 * Parse an optional advanced channel config JSON object.
 */
export function parseChannelConfigPatch(text: string | null | undefined): ParseResult {
	const raw = String(text || "").trim();
	if (!raw) return { ok: true, value: {} };
	try {
		const value: unknown = JSON.parse(raw);
		if (!(value && typeof value === "object" && !Array.isArray(value))) {
			return { ok: false, error: t("channels:form.advancedNotObject") };
		}
		return { ok: true, value: value as Record<string, unknown> };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error || "unknown error");
		return { ok: false, error: t("channels:form.advancedInvalid", { message }) };
	}
}

/**
 * Add a new channel (e.g. Telegram bot).
 */
export function addChannel(type: string, accountId: string, config: Record<string, unknown>): Promise<unknown> {
	return sendRpc("channels.add", { type, account_id: accountId, config });
}

/**
 * Fetch the current status of all configured channels.
 * Resolves with the RPC response; payload has `{ channels: [] }`.
 */
export function fetchChannelStatus(): Promise<unknown> {
	return sendRpc("channels.status", {});
}

/**
 * Default base URL for Teams webhook endpoints.
 * Prefer a discovered public URL when available, otherwise fall back to the
 * current page origin.
 */
export function defaultTeamsBaseUrl(preferredPublicUrl?: string): string {
	const preferred = (preferredPublicUrl || "").trim();
	if (preferred) return preferred;
	if (typeof window === "undefined") return "";
	return window.location?.origin || "";
}

/**
 * Normalise a user-provided base URL into `protocol://host`.
 */
export function normalizeBaseUrlForWebhook(baseUrl: string | undefined): string {
	let raw = (baseUrl || "").trim();
	if (!raw) raw = defaultTeamsBaseUrl();
	if (!raw) return "";
	if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
	try {
		const parsed = new URL(raw);
		return `${parsed.protocol}//${parsed.host}`;
	} catch (_e) {
		return "";
	}
}

/** The three addresses that Slack calls in Events API mode. */
export type SlackEndpoint = "events" | "interactions" | "commands";

export function buildSlackEndpoint(baseUrl: string, accountId: string, endpoint: SlackEndpoint): string {
	return `${normalizeBaseUrlForWebhook(baseUrl)}/api/channels/slack/${encodeURIComponent(accountId)}/${endpoint}`;
}

/**
 * Generate a random 48-hex-char webhook secret.
 */
export function generateWebhookSecretHex(): string {
	if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
		const bytes = new Uint8Array(24);
		window.crypto.getRandomValues(bytes);
		return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
	}
	let value = "";
	while (value.length < 48) {
		value += Math.floor(Math.random() * 16).toString(16);
	}
	return value.slice(0, 48);
}

/**
 * Build the full Teams messaging endpoint URL.
 */
export function buildTeamsEndpoint(
	baseUrl: string | undefined,
	accountId: string | undefined,
	webhookSecret: string | undefined,
): string {
	const normalizedBase = normalizeBaseUrlForWebhook(baseUrl);
	const account = (accountId || "").trim();
	const secret = (webhookSecret || "").trim();
	if (!(normalizedBase && account && secret)) return "";
	return `${normalizedBase}/api/channels/msteams/${encodeURIComponent(account)}/webhook?secret=${encodeURIComponent(secret)}`;
}
