// Modal dialog; a bottom sheet on phones. Keeps the focus inside, gives it
// back when it closes, and closes on Escape or a click outside. A form asks
// before it closes that way with unsaved changes; its "Cancel" does not.

import type { ComponentChildren, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../../i18n";
import { Button } from "./Button";
import { classNames } from "./class-names";
import { hasNextStop, TEXT_ENTRY, tabStops } from "./focus-stops";
import { useUniqueId } from "./hooks";
import { IconButton } from "./IconButton";
import { useLayer } from "./layers";
import type { RootProps } from "./root-props";
import { useUnsavedFields } from "./unsaved-fields";
import { raisesScreenKeyboard } from "./viewport";

/** The marked element, else the first control that neither closes nor goes back, else the dialog itself. */
function initialFocus(dialog: HTMLElement): HTMLElement {
	const marked = dialog.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)");
	if (marked) return marked;
	const stops = tabStops(dialog).filter((element) => !element.closest(".an-modal__head"));
	const first = stops.find((element) => !element.closest(".an-modal__foot-start")) ?? stops[0];
	// A focused text field opens the on-screen keyboard over the dialog before it was read.
	if (!first || (raisesScreenKeyboard() && first.matches(TEXT_ENTRY))) return dialog;
	return first;
}

function trapTab(event: KeyboardEvent, dialog: HTMLElement): void {
	if (hasNextStop(dialog, event.shiftKey)) return;
	event.preventDefault();
	const stops = tabStops(dialog);
	(stops[event.shiftKey ? stops.length - 1 : 0] ?? dialog).focus();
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
	/** The `FormMessage` of the form: beside the buttons, above them on a phone, in sight whatever part of the form is. */
	message?: ComponentChildren;
	/** The part that is shown, in a dialog of several: each new one takes the focus, as the dialog did when it opened. */
	step?: unknown;
	/** False while closing would lose work or leave something half done. */
	dismissible?: boolean;
	/** Makes it a form. Submits on Enter, with a `submit` button in the footer. */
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
	message,
	step,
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
	const shownStep = useRef(step);
	// Read while drawing: a child may take the focus before the effects of this component run.
	const opener = useRef(document.activeElement).current;

	const [asksToClose, setAsksToClose] = useState(false);
	const unsaved = useUnsavedFields(step);
	const remember = (event: Event): void => unsaved.remember(event.currentTarget as HTMLElement);
	const dismiss = (): void => {
		if (onSubmit && unsaved.hasChanges()) setAsksToClose(true);
		else onClose();
	};

	useLayer(true, {
		onEscape: () => {
			if (dismissible) dismiss();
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

	useLayoutEffect(() => {
		if (shownStep.current === step || !dialogRef.current) return;
		shownStep.current = step;
		initialFocus(dialogRef.current).focus();
	}, [step]);

	return (
		<>
			<div
				className="an-scrim"
				onMouseDown={(event) => {
					pressedOutside.current = event.target === event.currentTarget;
				}}
				onClick={(event) => {
					// A selection dragged out of the dialog ends on the scrim, but did not start there.
					if (dismissible && pressedOutside.current && event.target === event.currentTarget) dismiss();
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
							{dismissible ? <IconButton icon="x" label={t("common:actions.close")} onClick={dismiss} /> : null}
						</div>
					)}
					{/* Always a form: the fields of a dialog drawn inside another would submit the outer one. */}
					<form
						className="an-modal__form"
						noValidate
						onPointerDownCapture={remember}
						onKeyDownCapture={remember}
						onClickCapture={remember}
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
								{message}
								{footer}
							</div>
						) : null}
					</form>
				</div>
			</div>
			<ConfirmDialog
				open={asksToClose}
				title={t("common:unsavedChanges.title")}
				confirmLabel={t("common:unsavedChanges.discard")}
				cancelLabel={t("common:unsavedChanges.keepEditing")}
				danger
				onConfirm={onClose}
				onCancel={() => setAsksToClose(false)}
			>
				{t("common:unsavedChanges.text")}
			</ConfirmDialog>
		</>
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
	/** When "Cancel" does not say what happens to the thing. */
	cancelLabel?: string;
	onConfirm: () => void;
	onCancel: () => void;
	/** For what cannot be undone. */
	danger?: boolean;
	/** A second way to go ahead. */
	alternative?: { label: string; onSelect: () => void };
	className?: string;
}

export function ConfirmDialog({
	open,
	title,
	children,
	confirmLabel,
	cancelLabel = t("common:actions.cancel"),
	onConfirm,
	onCancel,
	danger,
	alternative,
	...rest
}: ConfirmDialogProps): VNode {
	return (
		<Dialog
			{...rest}
			open={open}
			onClose={onCancel}
			title={title}
			size="sm"
			role="alertdialog"
			footer={
				<>
					<Button onClick={onCancel} data-autofocus>
						{cancelLabel}
					</Button>
					{alternative ? <Button onClick={alternative.onSelect}>{alternative.label}</Button> : null}
					<Button variant={danger ? "danger" : "primary"} onClick={onConfirm}>
						{confirmLabel}
					</Button>
				</>
			}
		>
			{children}
		</Dialog>
	);
}
