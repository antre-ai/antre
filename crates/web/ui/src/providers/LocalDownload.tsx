// A local model being downloaded, then loaded by its backend.

import { type Signal, signal } from "@preact/signals";
import type { VNode } from "preact";
import { Progress } from "../components/ui/Progress";
import { onEvent } from "../events";
import { formatBytes } from "../format";
import { sendRpc } from "../helpers";
import { t } from "../i18n";
import { reasonOf } from "../refusal";
import type { RpcResponse } from "../types";
import { showFailure, showOutcome } from "./outcome";
import { refreshProviderViews } from "./refresh-views";
import { isShown, type SetupStep, showStep } from "./setup";
import type { LocalLlmDownloadPayload, ProviderInfo } from "./types";

const POLL_MS = 2000;
/** Ten minutes. */
const POLL_ATTEMPTS = 300;

interface DownloadedModel {
	id: string;
	displayName: string;
}

interface Download {
	model: DownloadedModel;
	/** 0 to 100, undefined until the server says so. */
	percent: Signal<number | undefined>;
	amount: Signal<string>;
}

interface LocalStatus {
	status: string;
	error?: string;
}

function DownloadProgress({ download }: { download: Download }): VNode {
	const { model, percent, amount } = download;
	const text = percent.value === undefined ? "configuringModel" : "downloading";
	return (
		<>
			<Progress
				label={t(`providers:localModels.${text}`, { model: model.displayName })}
				value={percent.value}
				detail={amount.value}
			/>
			<p className="text-small text-ink-muted">{t("providers:localModels.goesOn")}</p>
		</>
	);
}

function amountText({ downloaded, total }: LocalLlmDownloadPayload): string {
	if (downloaded == null) return "";
	if (total == null) return t("providers:localModels.downloadedAmount", { downloaded: formatBytes(downloaded) });
	return t("providers:localModels.downloadProgress", {
		downloaded: formatBytes(downloaded),
		total: formatBytes(total),
	});
}

/** Null while the model is still being loaded. */
async function readLoadState(): Promise<{ error?: string } | null> {
	const res = await sendRpc<LocalStatus>("providers.local.status", {});
	const status = res?.ok ? res.payload : undefined;
	if (status?.status === "ready" || status?.status === "loaded") return {};
	if (status?.status !== "error") return null;
	return { error: status.error || t("providers:localModels.configureFailed") };
}

/**
 * Follow the download of a model that the server is configuring. `request` is the
 * call that asked for it, when its answer is still awaited. The download goes on
 * when the window closes, and the pages learn its end all the same.
 */
export function showModelDownloadProgress(
	model: DownloadedModel,
	provider: ProviderInfo,
	onBack?: () => void,
	request?: Promise<RpcResponse>,
): void {
	const download: Download = { model, percent: signal(undefined), amount: signal("") };
	const title = provider.displayName;
	let timer: ReturnType<typeof setInterval> | undefined;

	function stop(): void {
		clearInterval(timer);
		stopListening();
	}

	function fail(message: string): void {
		stop();
		if (isShown(step)) showFailure({ title, message }, onBack);
	}

	function succeed(text: "downloadedSuccessfully" | "configuredSuccessfully"): void {
		refreshProviderViews();
		if (!isShown(step)) return;
		showOutcome({ title, message: t(`providers:localModels.${text}`, { model: model.displayName }) });
	}

	const stopListening = onEvent("local-llm.download", (payload: unknown) => {
		const event = payload as LocalLlmDownloadPayload;
		if (event.modelId !== model.id) return;
		if (event.error) {
			fail(event.error);
			return;
		}
		if (event.complete) {
			stopListening();
			succeed("downloadedSuccessfully");
			return;
		}
		if (event.progress != null) download.percent.value = event.progress;
		download.amount.value = amountText(event) || download.amount.value;
	});

	/** The events can be missed, and only the status says that the model is loaded. */
	function poll(): void {
		let attempts = 0;
		let ended = false;
		timer = setInterval(() => {
			attempts++;
			if (attempts > POLL_ATTEMPTS) {
				fail(t("providers:localModels.configurationTimedOut"));
				return;
			}
			void readLoadState().then((state) => {
				if (ended || !state) return;
				ended = true;
				if (state.error) {
					fail(state.error);
				} else {
					stop();
					succeed("configuredSuccessfully");
				}
			});
		}, POLL_MS);
	}

	const step: SetupStep = {
		title: () => title,
		content: () => <DownloadProgress download={download} />,
	};
	showStep(step);
	if (!request) {
		poll();
		return;
	}
	void request.then((res) => {
		if (res?.ok) poll();
		else fail(reasonOf(res?.error, t("providers:localModels.configureFailed")));
	});
}
