// ── Waveform audio player ───────────────────────────────────
//
// Also on the page of a shared conversation: nothing of the app is imported here.

// Extend Window for webkitAudioContext (Safari)
declare global {
	interface Window {
		webkitAudioContext?: typeof AudioContext;
	}
}

type AudioContextConstructor = typeof AudioContext;

const WAVEFORM_BAR_COUNT = 48;
const WAVEFORM_MIN_HEIGHT = 0.08;

function audioContextConstructor(): AudioContextConstructor | null {
	return window.AudioContext ?? window.webkitAudioContext ?? null;
}

async function extractWaveform(audioSrc: string, barCount: number): Promise<number[]> {
	const AudioContextCtor = audioContextConstructor();
	if (!AudioContextCtor) {
		return new Array<number>(barCount).fill(WAVEFORM_MIN_HEIGHT);
	}
	const ctx = new AudioContextCtor();
	try {
		const response = await fetch(audioSrc);
		const buf = await response.arrayBuffer();
		const audioBuffer = await ctx.decodeAudioData(buf);
		const data = audioBuffer.getChannelData(0);
		if (data.length < barCount) {
			return new Array<number>(barCount).fill(WAVEFORM_MIN_HEIGHT);
		}
		const step = Math.floor(data.length / barCount);
		const peaks: number[] = [];
		for (let i = 0; i < barCount; i++) {
			const start = i * step;
			const end = Math.min(start + step, data.length);
			let max = 0;
			for (let j = start; j < end; j++) {
				const abs = Math.abs(data[j]);
				if (abs > max) max = abs;
			}
			peaks.push(max);
		}
		let maxPeak = 0;
		for (const pk of peaks) {
			if (pk > maxPeak) maxPeak = pk;
		}
		maxPeak = maxPeak || 1;
		return peaks.map((v) => Math.max(WAVEFORM_MIN_HEIGHT, v / maxPeak));
	} finally {
		ctx.close();
	}
}

export function formatAudioDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
	const totalSeconds = Math.floor(seconds);
	const m = Math.floor(totalSeconds / 60);
	const s = totalSeconds % 60;
	return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function createPlaySvg(): SVGSVGElement {
	const NS = "http://www.w3.org/2000/svg";
	const el = document.createElementNS(NS, "svg");
	el.setAttribute("viewBox", "0 0 24 24");
	el.setAttribute("aria-hidden", "true");
	el.setAttribute("focusable", "false");
	el.setAttribute("fill", "currentColor");
	el.setAttribute("preserveAspectRatio", "xMidYMid meet");

	const path = document.createElementNS(NS, "path");
	path.setAttribute("d", "M8 5v14l11-7z");
	el.appendChild(path);
	return el;
}

function createPauseSvg(): SVGSVGElement {
	const NS = "http://www.w3.org/2000/svg";
	const el = document.createElementNS(NS, "svg");
	el.setAttribute("viewBox", "0 0 24 24");
	el.setAttribute("aria-hidden", "true");
	el.setAttribute("focusable", "false");
	el.setAttribute("fill", "currentColor");
	el.setAttribute("preserveAspectRatio", "xMidYMid meet");

	const left = document.createElementNS(NS, "rect");
	left.setAttribute("x", "6");
	left.setAttribute("y", "4");
	left.setAttribute("width", "4");
	left.setAttribute("height", "16");
	left.setAttribute("rx", "1");
	el.appendChild(left);

	const right = document.createElementNS(NS, "rect");
	right.setAttribute("x", "14");
	right.setAttribute("y", "4");
	right.setAttribute("width", "4");
	right.setAttribute("height", "16");
	right.setAttribute("rx", "1");
	el.appendChild(right);
	return el;
}

// ── Audio autoplay unlock ────────────────────────────────────
// Browsers block audio.play() without a recent user gesture. We "unlock"
// playback by creating a shared AudioContext on the first user action
// (sending a message / clicking record). Once resumed, all subsequent
// audio.play() calls on the page are allowed.
let _audioCtx: AudioContext | null = null;

/**
 * Call from a user-gesture handler (click / keydown) to unlock audio
 * playback for the current page session. Idempotent -- safe to call
 * multiple times.
 */
export function warmAudioPlayback(): void {
	if (!_audioCtx) {
		const AudioContextCtor = audioContextConstructor();
		if (!AudioContextCtor) return;
		_audioCtx = new AudioContextCtor();
		console.debug("[audio] created AudioContext, state:", _audioCtx.state);
	}
	if (_audioCtx.state === "suspended") {
		console.debug("[audio] resuming suspended AudioContext");
		_audioCtx.resume().catch((e: unknown) => console.warn("[audio] resume failed:", e));
	}
}

// Track the most recently played audio element so spacebar can toggle it.
let _activeAudio: HTMLAudioElement | null = null;

/** Space already does something there: it types, or presses the button. */
function ownsSpaceKey(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return target.isContentEditable || target.closest("input, textarea, select, button, summary") !== null;
}

document.addEventListener("keydown", (e: KeyboardEvent) => {
	if (e.key !== " " || e.repeat) return;
	if (ownsSpaceKey(e.target)) return;
	if (!_activeAudio) return;
	e.preventDefault();
	if (_activeAudio.paused) {
		_activeAudio.play().catch(() => undefined);
	} else {
		_activeAudio.pause();
	}
});

interface AudioPlayerOptions {
	/** Names of the button, which only shows an icon. */
	labels: { play: string; pause: string };
	autoplay?: boolean;
	onEnded?: () => void;
}

/** A play button, the waveform and the time (Telegram-style bars), added to `container`. */
export function renderAudioPlayer(
	container: HTMLElement,
	audioSrc: string,
	{ labels, autoplay = false, onEnded }: AudioPlayerOptions,
): void {
	const wrap = document.createElement("div");
	wrap.className = "waveform-player mt-2";

	const audio = document.createElement("audio");
	audio.preload = "auto";
	audio.src = audioSrc;

	const playBtn = document.createElement("button");
	playBtn.className = "waveform-play-btn";
	playBtn.type = "button";
	const showPlaying = (playing: boolean): void => {
		playBtn.replaceChildren(playing ? createPauseSvg() : createPlaySvg());
		playBtn.setAttribute("aria-label", playing ? labels.pause : labels.play);
	};
	showPlaying(false);

	const barsWrap = document.createElement("div");
	barsWrap.className = "waveform-bars";

	const durEl = document.createElement("span");
	durEl.className = "waveform-duration";
	durEl.textContent = "00:00";

	wrap.appendChild(playBtn);
	wrap.appendChild(barsWrap);
	wrap.appendChild(durEl);
	container.appendChild(wrap);

	const bars: HTMLElement[] = [];
	for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
		const bar = document.createElement("div");
		bar.className = "waveform-bar";
		bar.style.height = "20%";
		barsWrap.appendChild(bar);
		bars.push(bar);
	}

	extractWaveform(audioSrc, WAVEFORM_BAR_COUNT)
		.then((peaks) => {
			peaks.forEach((p, idx) => {
				bars[idx].style.height = `${p * 100}%`;
			});
		})
		.catch(() => {
			for (const b of bars) {
				b.style.height = `${20 + Math.random() * 60}%`;
			}
		});

	function syncDurationLabel(): void {
		if (!Number.isFinite(audio.duration) || audio.duration < 0) return;
		durEl.textContent = formatAudioDuration(audio.duration);
	}

	audio.addEventListener("loadedmetadata", syncDurationLabel);
	audio.addEventListener("durationchange", syncDurationLabel);
	audio.addEventListener("canplay", syncDurationLabel);

	playBtn.onclick = (): void => {
		if (audio.paused) {
			audio.play().catch(() => undefined);
		} else {
			audio.pause();
		}
	};

	let rafId = 0;
	let prevPlayed = -1;

	function tick(): void {
		if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
			rafId = requestAnimationFrame(tick);
			return;
		}
		const progress = audio.currentTime / audio.duration;
		const playedCount = Math.floor(progress * WAVEFORM_BAR_COUNT);
		if (playedCount !== prevPlayed) {
			const lo = Math.min(playedCount, prevPlayed < 0 ? 0 : prevPlayed);
			const hi = Math.max(playedCount, prevPlayed < 0 ? WAVEFORM_BAR_COUNT : prevPlayed);
			for (let idx = lo; idx < hi; idx++) {
				bars[idx].classList.toggle("played", idx < playedCount);
			}
			prevPlayed = playedCount;
		}
		durEl.textContent = formatAudioDuration(audio.currentTime);
		rafId = requestAnimationFrame(tick);
	}

	audio.addEventListener("play", () => {
		_activeAudio = audio;
		showPlaying(true);
		prevPlayed = -1;
		rafId = requestAnimationFrame(tick);
	});

	audio.addEventListener("pause", () => {
		showPlaying(false);
		cancelAnimationFrame(rafId);
	});

	audio.addEventListener("ended", () => {
		if (_activeAudio === audio) _activeAudio = null;
		showPlaying(false);
		cancelAnimationFrame(rafId);
		for (const b of bars) b.classList.remove("played");
		prevPlayed = -1;
		if (Number.isFinite(audio.duration) && audio.duration >= 0) {
			durEl.textContent = formatAudioDuration(audio.duration);
		}
		onEnded?.();
	});

	barsWrap.onclick = (e: MouseEvent): void => {
		if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
		const rect = barsWrap.getBoundingClientRect();
		const fraction = (e.clientX - rect.left) / rect.width;
		audio.currentTime = Math.max(0, Math.min(1, fraction)) * audio.duration;
		if (audio.paused) audio.play().catch(() => undefined);
	};

	if (autoplay) {
		// Ensure AudioContext is resumed (may have been unlocked by warmAudioPlayback).
		warmAudioPlayback();
		console.debug(
			"[audio] autoplay requested, readyState:",
			audio.readyState,
			"audioCtx:",
			_audioCtx?.state,
			"src:",
			audioSrc.substring(0, 60),
		);
		const doPlay = (): void => {
			console.debug("[audio] attempting play(), readyState:", audio.readyState, "paused:", audio.paused);
			audio
				.play()
				.then(() => console.debug("[audio] play() succeeded"))
				.catch((e: DOMException) => console.warn("[audio] play() rejected:", e.name, e.message));
		};
		// Wait for enough data to be buffered before starting playback.
		if (audio.readyState >= 3) {
			doPlay();
		} else {
			console.debug("[audio] waiting for canplay event");
			audio.addEventListener("canplay", doPlay, { once: true });
		}
	}
}
