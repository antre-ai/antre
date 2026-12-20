// How to put Antre on the home screen of a phone.

import type { VNode } from "preact";
import { useTranslation } from "../i18n";
import { keepFocusAfter } from "../pages/chat/keep-focus-after";
import { Button } from "./ui/Button";
import { Icon } from "./ui/Icon";
import { Notice } from "./ui/Notice";
import { Steps } from "./ui/Steps";

/** `prompt` when the browser can install by itself; the others say where to tap. */
export type InstallWay = "prompt" | "ios" | "ios-other-browser" | "android";

interface InstallBannerProps {
	way: InstallWay;
	onInstall: () => void;
	onDismiss: () => void;
}

export function InstallBanner({ way, onInstall, onDismiss }: InstallBannerProps): VNode {
	const { t } = useTranslation("pwa");
	const { t: commonT } = useTranslation("common");
	const actions = (
		<>
			{way === "prompt" ? (
				<Button variant="primary" size="sm" onClick={onInstall}>
					{commonT("actions.install")}
				</Button>
			) : null}
			<Button size="sm" onClick={() => void keepFocusAfter(onDismiss)}>
				{commonT("actions.notNow")}
			</Button>
		</>
	);
	if (way === "prompt") {
		return (
			<Notice tone="neutral" title={t("install.quickAccessTitle")} actions={actions}>
				{t("install.quickAccessDesc")}
			</Notice>
		);
	}
	const steps =
		way === "android"
			? [
					<>
						{t("android.step1")}
						<Icon name="more" size="sm" />
					</>,
					t("android.step2"),
				]
			: [
					<>
						{t("ios.step1")}
						<strong>{t("ios.step1Button")}</strong>
						{t("ios.step1After")}
						<Icon name="share" size="sm" />
					</>,
					t("ios.step2"),
				];
	return (
		<Notice tone="neutral" title={t("install.title")} actions={actions}>
			<Steps steps={steps} />
			{way === "ios-other-browser" ? <p className="mt-2 text-ink-muted">{t("ios.safariTip")}</p> : null}
		</Notice>
	);
}
