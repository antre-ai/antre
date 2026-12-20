import type { VNode } from "preact";
import { BrandIcon } from "../../src/components/ui/BrandIcon";
import { Icon } from "../../src/components/ui/Icon";
import { brandNames, iconNames } from "../../src/theme/icons";
import { colorTokens, controlTokens, radiusTokens, spaceTokens } from "../../src/theme/tokens";
import { Section, Show } from "../show";

export function TokensPage(): VNode {
	return (
		<>
			<Section name="Colours">
				<div className="g-grid g-tokens">
					{colorTokens.map((name) => (
						<div key={name} className="g-line">
							<span className="g-swatch" style={{ background: `var(--${name})` }} />
							<code className="an-mono">{name}</code>
						</div>
					))}
				</div>
			</Section>
			<Section name="Space, corners, control heights">
				<Show title="--space-*">
					{spaceTokens.map((name) => (
						<span key={name} className="g-measure">
							<span className="g-bar" style={{ width: `var(--${name.replace(".", "\\.")})` }} />
							<code className="an-mono">{name}</code>
						</span>
					))}
				</Show>
				<Show title="--corner-*">
					{radiusTokens.map((name) => (
						<span key={name} className="g-measure">
							<span className="g-corner" style={{ borderRadius: `var(--${name})` }} />
							<code className="an-mono">{name}</code>
						</span>
					))}
				</Show>
				<Show title="--control-*: they grow on touch screens">
					{controlTokens.map((name) => (
						<span key={name} className="g-measure">
							<span className="g-corner" style={{ height: `var(--${name})`, width: `var(--${name})` }} />
							<code className="an-mono">{name}</code>
						</span>
					))}
				</Show>
			</Section>
			<Section name="Icons">
				<div className="g-grid g-icons">
					{iconNames.map((name) => (
						<div key={name} className="g-line">
							<Icon name={name} size="lg" />
							<code className="an-mono">{name}</code>
						</div>
					))}
				</div>
				<Show title="BrandIcon: the services that have a logo, and one without">
					{[...brandNames, "other"].map((name) => (
						<span key={name} className="g-line" data-testid="brand">
							<BrandIcon name={name} size="lg" />
							<code className="an-mono">{name}</code>
						</span>
					))}
				</Show>
			</Section>
		</>
	);
}
