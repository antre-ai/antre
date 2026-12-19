import type { VNode } from "preact";

interface EntryBrandProps {
	tagline?: string;
}

/** The logo above the cards people meet before the app: sign-in, pairing, setup. */
export function EntryBrand({ tagline }: EntryBrandProps): VNode {
	return (
		<div className="entry-brand" data-testid="entry-brand">
			<svg className="entry-brand-mark" viewBox="0 0 32 32" aria-hidden="true">
				<path
					d="M7 25.5V16a9 9 0 0 1 18 0v9.5"
					fill="none"
					stroke="currentColor"
					stroke-width="3.2"
					stroke-linecap="round"
				/>
				<path d="M4 25.5h24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" />
				<circle className="entry-brand-dot" cx="16" cy="20" r="2.6" />
			</svg>
			{tagline ? <p className="entry-brand-tagline">{tagline}</p> : null}
		</div>
	);
}
