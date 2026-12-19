import type { ComponentChildren, VNode } from "preact";
import { keepFocus } from "./components/ui/kept-focus";
import type { RootProps } from "./components/ui/root-props";
import { EntryBrand } from "./entry-brand";

interface AuthCardProps extends Omit<RootProps, "title"> {
	/** Left out while the page does not know yet what to ask. */
	title?: string;
	subtitle?: string;
	children: ComponentChildren;
}

/** The one card of the signed-out page, under the logo. */
export function AuthCard({ title, subtitle, children, ...rest }: AuthCardProps): VNode {
	return (
		<>
			<EntryBrand />
			<div {...rest} ref={keepFocus} className="entry-card auth-card an-type-body">
				{title ? (
					<div className="flex flex-col gap-1 text-center">
						<h1 className="an-type-title text-ink-strong">{title}</h1>
						{subtitle ? <p className="text-ink-muted">{subtitle}</p> : null}
					</div>
				) : null}
				{children}
			</div>
		</>
	);
}
