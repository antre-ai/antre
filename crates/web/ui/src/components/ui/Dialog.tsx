// Modal dialog; a bottom sheet on phones. Keeps the focus inside, gives it
// back when it closes, and closes on Escape or a click outside.

import type { ComponentChildren, VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { t } from "../../i18n";
import { Button } from "./Button";
import { classNames } from "./class-names";
import { useUniqueId } from "./hooks";
import { IconButton } from "./IconButton";
import { useLayer } from "./layers";
import type { RootProps } from "./root-props";
import { isTouch } from "./viewport";

const FOCUSABLE =
	"a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]";
const TEXT_ENTRY = 'input:not([type="checkbox"], [type="radio"]), textarea';

function isSameRadioGroup(one: Element, other: Element): boolean {
	const both = [one, other].every((element) => element instanceof HTMLInputElement && element.type === "radio");
	return both && (one as HTMLInputElement).name === (other as HTMLInputElement).name;
}

/** Radios of one group are a single stop: the checked one. */
function isSkippedRadio(element: HTMLElement, root: HTMLElement): boolean {
	return [...root.querySelectorAll('input[type="radio"]:checked')].some(
		(checked) => checked !== element && isSameRadioGroup(checked, element),
	);
}

/** What Tab stops on, in order. */
function tabStops(root: HTMLElement): HTMLElement[] {
	return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
		(element) =>
			element.tabIndex >= 0 &&
			element.getClientRects().length > 0 &&
			// Content of a closed <details> still has a box in Chromium.
			!element.closest("details:not([open]) > :not(summary)") &&
			!isSkippedRadio(element, root),
	);
}

/** The marked element, else the first control after the close button, else the dialog itself. */
function initialFocus(dialog: HTMLElement): HTMLElement {
	const marked = dialog.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)");
	if (marked) return marked;
	const first = tabStops(dialog).find((element) => !element.closest(".an-modal__head"));
	// A focused text field opens the on-screen keyboard over the dialog before it was read.
	if (!first || (isTouch() && first.matches(TEXT_ENTRY))) return dialog;
	return first;
}

function trapTab(event: KeyboardEvent, dialog: HTMLElement): void {
	const stops = tabStops(dialog);
	const first = stops[0] ?? dialog;
	const last = stops[stops.length - 1] ?? dialog;
	const focused = document.activeElement;
	const side = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
	// The focus may be on something that is not a stop, such as a list that a click reached.
	const hasNext =
		focused !== dialog &&
		dialog.contains(focused) &&
		stops.some((stop) => focused && focused.compareDocumentPosition(stop) & side && !isSameRadioGroup(focused, stop));
	if (hasNext) return;
	event.preventDefault();
	(event.shiftKey ? last : first).focus();
}

export interface DialogProps extends RootProps {
	open: boolean;
	onClose: () => void;
	/** Names the task or asks the question. */
	title: ComponentChildren;
	/** One line under the title. */
	subtitle?: ComponentChildren;
	/** 400, 520, 720 or 960 px wide. */
	size?: "sm" | "md" | "lg" | "xl";
	/** Buttons: cancel first, the main action last. Stays visible while the body scrolls. */
	footer?: ComponentChildren;
	/** At the other end of the footer: a delete button, a step back. */
	footerStart?: ComponentChildren;
	/** False while closing would lose work or leave something half done. */
	dismissible?: boolean;
	/** Submits on Enter, with a `submit` button in the footer. */
	onSubmit?: () => void;
	/** `alertdialog` interrupts with a question that needs an answer. */
	role?: "dialog" | "alertdialog";
	/** No title bar and no padding: the content draws everything, as a command palette does. The title is still read out. */
	bare?: boolean;
	className?: string;
	children?: ComponentChildren;
}

export function Dialog(props: DialogProps): VNode | null {
	return props.open ? <OpenDialog {...props} /> : null;
}

function OpenDialog({
	open: _open,
	onClose,
	title,
	subtitle,
	size = "md",
	footer,
	footerStart,
	dismissible = true,
	onSubmit,
	role = "dialog",
	bare,
	className,
	children,
	"aria-describedby": describedBy,
	...rest
}: DialogProps): VNode {
	const titleId = useUniqueId();
	const bodyId = `${titleId}-body`;
	const ownDescription = role === "alertdialog" && children ? bodyId : undefined;
	const dialogRef = useRef<HTMLDivElement>(null);
	const pressedOutside = useRef(false);
	// Read while drawing: a child may take the focus before the effects of this component run.
	const opener = useRef(document.activeElement).current;

	useLayer(true, {
		onEscape: () => {
			if (dismissible) onClose();
		},
		onTab: (event) => {
			if (dialogRef.current) trapTab(event, dialogRef.current);
		},
	});

	useLayoutEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (!dialog.contains(document.activeElement)) initialFocus(dialog).focus();
		return () => {
			const focused = document.activeElement;
			// Two dialogs that close together: the outer one has already sent the focus further back.
			if (focused !== document.body && !dialog.contains(focused)) return;
			if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
		};
	}, []);

	return (
		<div
			className="an-scrim"
			onMouseDown={(event) => {
				pressedOutside.current = event.target === event.currentTarget;
			}}
			onClick={(event) => {
				// A selection dragged out of the dialog ends on the scrim, but did not start there.
				if (dismissible && pressedOutside.current && event.target === event.currentTarget) onClose();
			}}
		>
			<div
				{...rest}
				ref={dialogRef}
				{...{ role, "aria-modal": "true", "aria-labelledby": titleId }}
				aria-describedby={describedBy ?? ownDescription}
				tabIndex={-1}
				className={classNames("an-modal", `an-modal--${size}`, bare && "an-modal--bare", className)}
			>
				{bare ? (
					<h2 className="sr-only" id={titleId}>
						{title}
					</h2>
				) : (
					<div className="an-modal__head">
						<div className="an-grow">
							<h2 className="an-modal__title" id={titleId}>
								{title}
							</h2>
							{subtitle ? <div className="an-hint">{subtitle}</div> : null}
						</div>
						{dismissible ? <IconButton icon="x" label={t("common:actions.close")} onClick={onClose} /> : null}
					</div>
				)}
				{/* Always a form: the fields of a dialog drawn inside another would submit the outer one. */}
				<form
					className="an-modal__form"
					noValidate
					onSubmit={(event) => {
						if (event.target !== event.currentTarget) return;
						event.preventDefault();
						onSubmit?.();
					}}
				>
					<div className="an-modal__body" id={bodyId}>
						{children}
					</div>
					{footer || footerStart ? (
						<div className="an-modal__foot">
							{footerStart ? <div className="an-modal__foot-start">{footerStart}</div> : null}
							{footer}
						</div>
					) : null}
				</form>
			</div>
		</div>
	);
}

export interface ConfirmDialogProps extends RootProps {
	open: boolean;
	/** The question, with the name of the thing: "Delete API key “ci-runner”?" */
	title: ComponentChildren;
	/** The consequence. */
	children?: ComponentChildren;
	/** The verb of the title, never "OK". */
	confirmLabel: string;
	onConfirm: () => void;
	onCancel: () => void;
	/** For what cannot be undone. */
	danger?: boolean;
	/** A second way to go ahead. */
	alternative?: { label: string; onSelect: () => void };
	/** While the confirmed action runs. */
	busy?: boolean;
	className?: string;
}

export function ConfirmDialog({
	open,
	title,
	children,
	confirmLabel,
	onConfirm,
	onCancel,
	danger,
	alternative,
	busy,
	...rest
}: ConfirmDialogProps): VNode {
	// Not the native `disabled`, which would drop the focus out of the dialog.
	const blocked = busy ? ({ "aria-disabled": true, onClick: undefined } as const) : {};
	return (
		<Dialog
			{...rest}
			open={open}
			onClose={onCancel}
			title={title}
			size="sm"
			role="alertdialog"
			dismissible={!busy}
			footer={
				<>
					<Button onClick={onCancel} {...blocked} data-autofocus>
						{t("common:actions.cancel")}
					</Button>
					{alternative ? (
						<Button onClick={alternative.onSelect} {...blocked}>
							{alternative.label}
						</Button>
					) : null}
					<Button variant={danger ? "danger" : "primary"} onClick={onConfirm} busy={busy}>
						{confirmLabel}
					</Button>
				</>
			}
		>
			{children}
		</Dialog>
	);
}
