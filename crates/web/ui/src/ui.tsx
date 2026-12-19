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

export function dismissToast(id: number): void {
	toasts.value = toasts.value.filter((toast) => toast.id !== id);
}

/** `type` is `info`, `success`, `warning` or `error`. The same message twice shows once. */
export function showToast(message: string, type = "info", options: ToastOptions = {}): number {
	const tone = TONES[type] ?? "info";
	const toast: ShownToast = {
		id: ++lastToastId,
		message,
		tone,
		action: options.action,
		durationMs: options.durationMs ?? (tone === "error" ? ERROR_DURATION_MS : DURATION_MS),
	};
	const others = toasts.value.filter((other) => other.message !== message || other.tone !== tone);
	toasts.value = [...others, toast].slice(-MAX_TOASTS);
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
	onDismiss: () => void;
}

function TimedToast({ toast, paused, onDismiss }: TimedToastProps): VNode {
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
			action={
				action && {
					label: action.label,
					onClick: () => {
						onDismiss();
						action.onClick();
					},
				}
			}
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

	const dismiss = (id: number): void => {
		const hasFocus = hostRef.current?.contains(document.activeElement);
		if (hasFocus && cameFrom.current instanceof HTMLElement) cameFrom.current.focus({ preventScroll: true });
		setHovered(false);
		dismissToast(id);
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
					<TimedToast key={toast.id} toast={toast} paused={hovered || focused} onDismiss={() => dismiss(toast.id)} />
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
