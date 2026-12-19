import type { VNode } from "preact";
import { Button } from "../../../components/ui/Button";
import { t } from "../../../i18n";
import { breadcrumbParts } from "./paths";

interface FilePathNavProps {
	label: string;
	path: string;
	onOpen: (path: string) => void;
}

/** The folders above the one on screen; each opens with a click. */
export function FilePathNav({ label, path, onOpen }: FilePathNavProps): VNode {
	return (
		<nav className="flex min-w-0 flex-wrap items-center gap-1 text-small" aria-label={label}>
			<Button variant="link" onClick={() => onOpen("")}>
				{t("settings:nav.items.files")}
			</Button>
			{breadcrumbParts(path).map((part) => (
				<span key={part.path} className="flex min-w-0 items-center gap-1">
					<span className="text-ink-muted" aria-hidden="true">
						/
					</span>
					<Button variant="link" longLabel="wrap" onClick={() => onOpen(part.path)}>
						{part.label}
					</Button>
				</span>
			))}
		</nav>
	);
}
