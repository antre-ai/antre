import type { ComponentChildren, Ref, TargetedDragEvent, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatList } from "../../format";
import { t } from "../../i18n";
import { isAccepted } from "./accept";
import { Button, type ButtonProps } from "./Button";
import { blockedAttributes } from "./blocked";
import { classNames } from "./class-names";
import { cameThrough } from "./event-path";
import { useControlRef } from "./hooks";
import { Icon } from "./Icon";
import { LAYERS } from "./layers";
import { FormMessage } from "./Notice";
import type { RootProps } from "./root-props";
import { Spinner } from "./Spinner";

export interface FilePickerOptions {
	/** Kinds of files: ".tar.gz,.tgz", "image/png,image/jpeg". */
	accept?: string;
	multiple?: boolean;
	/** Picks a folder with all that is in it; `webkitRelativePath` gives the place of each file. */
	folder?: boolean;
	onPick: (files: File[]) => void;
	/** Names the hidden `<input type="file">`, for the tests that fill it. */
	inputLabel?: string;
}

interface FilePicker {
	/** Opens the picker of the system. Call it from a click. */
	open: () => void;
	/** The hidden input: draw it beside the button that opens it. */
	input: VNode;
}

/** The system's file picker, for a control that is not a `FileButton`: an icon button, an entry of a menu. */
export function useFilePicker({ accept, multiple, folder, onPick, inputLabel }: FilePickerOptions): FilePicker {
	const ref = useRef<HTMLInputElement>(null);
	return {
		open: () => ref.current?.click(),
		input: (
			<input
				ref={(element) => {
					ref.current = element;
					if (element) element.webkitdirectory = !!folder;
				}}
				type="file"
				hidden
				accept={accept}
				multiple={multiple || folder}
				aria-label={inputLabel}
				onChange={(event) => {
					const { currentTarget: input } = event;
					const files = [...(input.files ?? [])];
					// Else picking the same file again changes nothing, and says nothing.
					input.value = "";
					if (files.length > 0) onPick(files);
				}}
			/>
		),
	};
}

export interface FileButtonProps extends Omit<ButtonProps, "type" | "onClick" | "ref">, FilePickerOptions {}

/** A button that picks files from the computer. Where files are also dropped, use a `DropZone` or a `DropArea`. */
export function FileButton({
	accept,
	multiple,
	folder,
	onPick,
	inputLabel,
	icon = "upload",
	...button
}: FileButtonProps): VNode {
	const picker = useFilePicker({ accept, multiple, folder, onPick, inputLabel });
	return (
		<>
			<Button {...button} icon={icon} onClick={picker.open} />
			{picker.input}
		</>
	);
}

function hasFiles(event: DragEvent): boolean {
	return !!event.dataTransfer?.types.includes("Files");
}

type DragHandler = (event: TargetedDragEvent<HTMLElement>) => void;

interface FileDrop {
	/** Files are held over it. */
	over: boolean;
	/** For the element that takes the files. */
	handlers: Record<"onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop", DragHandler>;
}

/** The innermost place for files takes them: one inside this one has then prevented the default of the event. */
function useFileDrop(onDrop: (data: DataTransfer) => void, disabled: boolean | undefined): FileDrop {
	const [over, setOver] = useState(false);
	// What was entered last: leaving something else is moving inside.
	const entered = useRef<EventTarget | null>(null);
	const area = useRef<HTMLElement | null>(null);

	// What is drawn again under the pointer is never left, and the next thing entered may be somewhere else.
	useLayoutEffect(() => {
		if (!over) return;
		const onEnter = ({ target }: DragEvent): void => {
			if (!area.current?.contains(target as Node)) setOver(false);
		};
		window.addEventListener("dragenter", onEnter, true);
		return () => window.removeEventListener("dragenter", onEnter, true);
	}, [over]);

	// Behind an open dialog, nothing takes files.
	const isRefused = (event: DragEvent): boolean => !!disabled || cameThrough(event, LAYERS);
	const handlers: FileDrop["handlers"] = {
		onDragEnter: (event) => {
			if (!hasFiles(event)) return;
			area.current = event.currentTarget;
			entered.current = event.target;
			setOver(!(event.defaultPrevented || isRefused(event)));
			event.preventDefault();
		},
		onDragOver: (event) => {
			if (!hasFiles(event) || event.defaultPrevented) return;
			// Refused too, else the browser leaves the page to show the file.
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = isRefused(event) ? "none" : "copy";
		},
		onDragLeave: (event) => {
			if (event.target === entered.current) setOver(false);
		},
		onDrop: (event) => {
			setOver(false);
			if (!hasFiles(event) || event.defaultPrevented) return;
			event.preventDefault();
			if (event.dataTransfer && !isRefused(event)) onDrop(event.dataTransfer);
		},
	};
	return { over: over && !disabled, handlers };
}

export interface DropZoneProps extends RootProps, Omit<FilePickerOptions, "folder"> {
	/** What to do: "Drop an archive here, or click to choose one". The name of the file once there is one. */
	label: ComponentChildren;
	/** Kinds and size taken; what was picked. */
	hint?: ComponentChildren;
	busy?: boolean;
	disabled?: boolean;
	/** Takes the focus when it is drawn. */
	focusOnMount?: boolean;
	/** The button that opens the picker. */
	ref?: Ref<HTMLButtonElement>;
	/** Placement only. */
	className?: string;
}

/** A place for the file that a form is about. A click opens the picker, so it works without a mouse. */
export function DropZone({
	label,
	hint,
	busy,
	disabled,
	accept,
	multiple,
	onPick,
	inputLabel,
	focusOnMount,
	ref,
	className,
	...rest
}: DropZoneProps): VNode {
	const [, setControl] = useControlRef(ref, focusOnMount);
	const [refused, setRefused] = useState<string[]>([]);
	const take = (files: File[]): void => {
		const wrong = files.filter((file) => !isAccepted(file, accept));
		const right = files.filter((file) => isAccepted(file, accept));
		setRefused(wrong.map((file) => file.name));
		if (right.length > 0) onPick(multiple ? right : right.slice(0, 1));
	};
	const picker = useFilePicker({ accept, multiple, onPick: take, inputLabel });
	const { over, handlers } = useFileDrop((data) => take([...data.files]), disabled || busy);
	return (
		<div {...rest} className={classNames("an-drop", className)}>
			<button
				ref={setControl}
				type="button"
				disabled={disabled}
				onClick={picker.open}
				{...blockedAttributes({ busy })}
				{...handlers}
				className={classNames("an-drop__zone", over && "is-over")}
			>
				{busy ? <Spinner /> : <Icon name="upload" />}
				<span className="an-drop__label">{label}</span>
				{hint ? <span className="an-hint">{hint}</span> : null}
			</button>
			{picker.input}
			<FormMessage
				error={refused.length > 0 ? t("common:errors.fileKind", { files: formatList(refused), accept }) : undefined}
			/>
		</div>
	);
}

export interface DropAreaProps extends Omit<RootProps, "onDrop"> {
	/** Shown over the area while files are held above it: "Drop the files to add them to this folder". */
	label: string;
	/** Read it before the first `await`: the browser empties it after the event. */
	onDrop: (data: DataTransfer) => void;
	disabled?: boolean;
	/** Placement only. */
	className?: string;
	children: ComponentChildren;
}

/**
 * A part of a page that also takes files: a folder, a chat. There must be a
 * `FileButton` in it for those who do not drag. Put it around what scrolls,
 * not on it, so that its message stays in view. A `DropZone` inside it takes
 * its own files.
 */
export function DropArea({ label, onDrop, disabled, className, children, ...rest }: DropAreaProps): VNode {
	const { over, handlers } = useFileDrop(onDrop, disabled);
	return (
		<div {...rest} {...handlers} className={classNames("an-drop-area", className)}>
			{children}
			{over ? (
				<div className="an-drop-area__over">
					<Icon name="upload" />
					<span>{label}</span>
				</div>
			) : null}
		</div>
	);
}
