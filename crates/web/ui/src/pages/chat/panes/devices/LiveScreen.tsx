// ── Live screen of a device or window, with optional control ─
//
// The server sends JPEG frames as binary messages and a `size` message when
// the frame size changes. Watching is passive; "Take control" forwards
// input as fractions of the screen, so it does not depend on the scale.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../../../../components/ui/Button";
import { classNames } from "../../../../components/ui/class-names";
import type { IconName } from "../../../../components/ui/Icon";
import { Notice } from "../../../../components/ui/Notice";
import { EmptyState, Loading } from "../../../../components/ui/States";
import { useTranslation } from "../../../../i18n";
import { Disconnected } from "./Disconnected";
import { clamp, gestureInput, keyInput, type ScreenInput, type ScreenMode, wheelInput } from "./input";

export type { ScreenInput } from "./input";

type ViewState = "connecting" | "live" | "unavailable" | "closed";

interface LiveScreenProps {
	/** WebSocket URL of the stream. */
	url: string;
	label: string;
	icon: IconName;
	/** `touch`: taps and swipes (emulators); `pointer`: clicks and scrolling (windows). */
	mode: ScreenMode;
	/** Chooses what to show, at the start of the bar. */
	picker: ComponentChildren;
	/** Shown under the bar while controlling, with the function that sends input. */
	controls?: (send: (input: ScreenInput) => void) => ComponentChildren;
	/** Server-side reason control is off (e.g. `allow_input = false`). */
	controlDisabledReason?: string;
}

export function LiveScreen({ url, label, icon, mode, picker, controls, controlDisabledReason }: LiveScreenProps) {
	const { t } = useTranslation("panes");
	const socketRef = useRef<WebSocket | null>(null);
	const imageRef = useRef<HTMLImageElement>(null);
	const pressRef = useRef<{ x: number; y: number; at: number; button: number } | null>(null);
	const [state, setState] = useState<ViewState>("connecting");
	const [frameSrc, setFrameSrc] = useState<string | null>(null);
	const [canControl, setCanControl] = useState(false);
	const [controlling, setControlling] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		setState("connecting");
		setFrameSrc(null);
		setCanControl(false);
		setControlling(false);
		setError(null);
		const socket = new WebSocket(url);
		socket.binaryType = "blob";
		socketRef.current = socket;
		let current: string | null = null;
		socket.onmessage = (event) => {
			if (event.data instanceof Blob) {
				const next = URL.createObjectURL(event.data);
				if (current) URL.revokeObjectURL(current);
				current = next;
				setFrameSrc(next);
				setState("live");
				setError(null);
				return;
			}
			const message = JSON.parse(String(event.data)) as { type: string; canControl?: boolean; message?: string };
			if (message.type === "ready") setCanControl(Boolean(message.canControl));
			else if (message.type === "unavailable") setState("unavailable");
			else if (message.type === "error") setError(message.message ?? null);
		};
		socket.onclose = () => {
			setControlling(false);
			setFrameSrc(null);
			setState((previous) => (previous === "unavailable" ? previous : "closed"));
		};
		return () => {
			// Its end comes once another stream may be loading.
			socket.onmessage = null;
			socket.onclose = null;
			socket.close();
			socketRef.current = null;
			if (current) URL.revokeObjectURL(current);
		};
	}, [url, attempt]);

	const send = (input: ScreenInput) => {
		const socket = socketRef.current;
		if (controlling && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "input", input }));
	};

	const point = (event: MouseEvent) => {
		const image = imageRef.current;
		if (!image) return null;
		const rect = image.getBoundingClientRect();
		return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
	};

	const onDown = (event: PointerEvent) => {
		if (!controlling) return;
		const at = point(event);
		if (!at) return;
		(event.currentTarget as HTMLElement).focus();
		pressRef.current = { ...at, at: event.timeStamp, button: event.button };
	};

	const onUp = (event: PointerEvent) => {
		const press = pressRef.current;
		pressRef.current = null;
		const at = point(event);
		if (!(controlling && press && at)) return;
		send(gestureInput(mode, press, at, event.timeStamp - press.at, press.button));
	};

	const onWheel = (event: WheelEvent) => {
		if (!controlling) return;
		event.preventDefault();
		const at = point(event);
		if (at && event.deltaY !== 0) send(wheelInput(mode, at, event.deltaY));
	};

	const onKey = (event: KeyboardEvent) => {
		if (!controlling) return;
		const input = keyInput(mode, event);
		if (!input) return;
		event.preventDefault();
		send(input);
	};

	const offersControl = canControl && state === "live" && !controlDisabledReason;

	return (
		<div className="side-screen">
			<div className="side-pane__bar">
				{picker}
				{offersControl ? (
					<Button
						size="sm"
						variant={controlling ? "primary" : "neutral"}
						pressed={controlling}
						onClick={() => setControlling(!controlling)}
					>
						{controlling ? t("releaseControl") : t("takeControl")}
					</Button>
				) : null}
			</div>
			{controlling && controls ? <div className="side-pane__bar">{controls(send)}</div> : null}
			{controlDisabledReason && state === "live" ? (
				<Notice className="side-pane__notice" tone="neutral" compact>
					{controlDisabledReason}
				</Notice>
			) : null}
			{controlling ? (
				<div className="side-pane__notice" role="status">
					<Notice tone="warn" compact>
						{t("devices.controlBanner")}
					</Notice>
				</div>
			) : null}
			{error ? (
				<Notice className="side-pane__notice" tone="error" compact>
					{error}
				</Notice>
			) : null}
			<div className="side-pane__body side-screen__stage">
				{state === "connecting" ? <Loading block /> : null}
				{state === "unavailable" ? <EmptyState icon={icon} title={t("devices.unavailable")} /> : null}
				{state === "closed" ? <Disconnected icon={icon} onReconnect={() => setAttempt(attempt + 1)} /> : null}
				{frameSrc ? (
					<img
						ref={imageRef}
						src={frameSrc}
						alt={label}
						className={classNames("side-screen__frame", controlling && "is-controlled")}
						data-testid="device-frame"
						data-takes-keys={controlling || undefined}
						draggable={false}
						tabIndex={controlling ? 0 : -1}
						onPointerDown={onDown}
						onPointerUp={onUp}
						onWheel={onWheel}
						onKeyDown={onKey}
						onContextMenu={(event) => controlling && event.preventDefault()}
					/>
				) : null}
			</div>
		</div>
	);
}
