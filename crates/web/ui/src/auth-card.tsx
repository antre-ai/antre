import type { ComponentChildren, VNode } from "preact";
import type { RootProps } from "./components/ui/root-props";

interface AuthCardProps extends Omit<RootProps, "title"> {
	title: string;
	subtitle: string;
	children: ComponentChildren;
}

/** The one card of the signed-out page. */
export function AuthCard({ title, subtitle, children, ...rest }: AuthCardProps): VNode {
	return (
		<div {...rest} className="auth-card an-type-body">
			<div className="flex flex-col gap-1 text-center">
				<h1 className="an-type-title text-ink-strong">{title}</h1>
				<p className="text-ink-muted">{subtitle}</p>
			</div>
			{children}
		</div>
	);
}
