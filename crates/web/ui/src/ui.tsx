// Toasts, and the frame of the form dialogs that are not migrated yet.

import { signal } from "@preact/signals";
import type { ComponentChildren, VNode } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { writeClipboard } from "./clipboard";
import { Dialog } from "./components/ui/Dialog";
import type { NoticeTone } from "./components/ui/Notice";
import { Toast, ToastRegion } from "./components/ui/Toast";
import { t } from "./i18n";

// ── Toasts ───────────────────────────────────────────────────

interface ToastAction {
	label: string;
	onClick: () => void;
	/** The toast is gone and its action was not used: do now what it could still prevent. */
	onUnused?: () => void;
}

interface ToastOptions {
	action?: ToastAction;
	durationMs?: number;
}

interface ShownToast {
	id: number;
	message: string;
	tone: NoticeTone;
	action?: ToastAction;
	durationMs: number;
}

const TONES: Record<string, NoticeTone> = { success: "ok", warning: "warn", error: "error" };
const DURATION_MS = 4000;
/** An error is a sentence to read, not a word to notice. */
const ERROR_DURATION_MS = 8000;
/** What is left at least, once the pointer or the focus leaves. */
const RESUME_MS = 1000;
/** More would cover a phone. */
const MAX_TOASTS = 4;

const toasts = signal<ShownToast[]>([]);
let lastToastId = 0;

function removeToast(id: number): ShownToast | undefined {
	const removed = toasts.value.find((toast) => toast.id === id);
	if (removed) toasts.value = toasts.value.filter((toast) => toast !== removed);
	return removed;
}

export function dismissToast(id: number): void {
	removeToast(id)?.action?.onUnused?.();
}

/** Drops the oldest above `MAX_TOASTS`, but never the last chance to prevent something. */
function withinLimit(list: ShownToast[]): ShownToast[] {
	const extra = Math.max(0, list.length - MAX_TOASTS);
	const dropped = list
		.slice(0, -1)
		.filter((toast) => !toast.action?.onUnused)
		.slice(0, extra);
	return list.filter((toast) => !dropped.includes(toast));
}

/**
 * `type` is `info`, `success`, `warning` or `error`. The same message twice shows
 * once, unless it has an action: two of them do not act on the same thing.
 */
export function showToast(message: string, type = "info", options: ToastOptions = {}): number {
	const tone = TONES[type] ?? "info";
	const toast: ShownToast = {
		id: ++lastToastId,
		message,
		tone,
		action: options.action,
		durationMs: options.durationMs ?? (tone === "error" ? ERROR_DURATION_MS : DURATION_MS),
	};
	const isRepeated = (other: ShownToast): boolean =>
		!(toast.action || other.action) && other.message === message && other.tone === tone;
	toasts.value = withinLimit([...toasts.value.filter((other) => !isRepeated(other)), toast]);
	return toast.id;
}

export async function copyToClipboard(
	text: string,
	successMessage = t("settings:nodes.copied"),
	failMessage = t("common:errors.copyFailed"),
): Promise<boolean> {
	const ok = await writeClipboard(text);
	const message = ok ? successMessage : failMessage;
	if (message) showToast(message, ok ? "success" : "error");
	return ok;
}

interface TimedToastProps {
	toast: ShownToast;
	paused: boolean;
	onAction: () => void;
	onDismiss: () => void;
}

function TimedToast({ toast, paused, onAction, onDismiss }: TimedToastProps): VNode {
	const { id, message, tone, action } = toast;
	const left = useRef(toast.durationMs);
	useEffect(() => {
		if (paused) return;
		const startedAt = Date.now();
		const timer = setTimeout(() => dismissToast(id), left.current);
		return () => {
			clearTimeout(timer);
			left.current = Math.max(RESUME_MS, left.current - (Date.now() - startedAt));
		};
	}, [id, paused]);
	return (
		<Toast
			tone={tone}
			title={message}
			data-testid="toast"
			action={action && { label: action.label, onClick: onAction }}
			onDismiss={onDismiss}
		/>
	);
}

/** Draws the toasts, and stops their clocks while one is pointed at or focused. */
export function ToastHost(): VNode {
	const shown = toasts.value;
	const hostRef = useRef<HTMLDivElement>(null);
	const cameFrom = useRef<EventTarget | null>(null);
	const [hovered, setHovered] = useState(false);
	const [focused, setFocused] = useState(false);

	// A toast that goes away takes the pointer and the focus with it, and no event says so.
	useLayoutEffect(() => {
		if (shown.length === 0) setHovered(false);
		setFocused(!!hostRef.current?.contains(document.activeElement));
	}, [shown]);

	const leaveHost = (): void => {
		const hasFocus = hostRef.current?.contains(document.activeElement);
		if (hasFocus && cameFrom.current instanceof HTMLElement) cameFrom.current.focus({ preventScroll: true });
		setHovered(false);
	};

	return (
		<div
			ref={hostRef}
			onPointerEnter={() => setHovered(true)}
			onPointerLeave={() => setHovered(false)}
			onFocusIn={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) cameFrom.current = event.relatedTarget;
				setFocused(true);
			}}
			onFocusOut={() => setFocused(false)}
		>
			<ToastRegion>
				{shown.map((toast) => (
					<TimedToast
						key={toast.id}
						toast={toast}
						paused={hovered || focused}
						onAction={() => {
							leaveHost();
							removeToast(toast.id)?.action?.onClick();
						}}
						onDismiss={() => {
							leaveHost();
							dismissToast(toast.id);
						}}
					/>
				))}
			</ToastRegion>
		</div>
	);
}

// ── Form dialogs that are not migrated ───────────────────────

interface ModalProps {
	show: boolean;
	onClose?: () => void;
	title?: string;
	children?: ComponentChildren;
}

/** For the pages that are not migrated. New code uses `Dialog`, with its buttons in `footer`. */
export function Modal({ show, onClose, title, children }: ModalProps): VNode {
	return (
		<Dialog open={show} onClose={() => onClose?.()} dismissible={!!onClose} title={title}>
			<div>
				{/* Enter would press the first button without a type, often "Cancel". A disabled default button stops it. */}
				<button type="submit" disabled hidden />
				{children}
			</div>
		</Dialog>
	);
}
