import type { VNode } from "preact";
import { useState } from "preact/hooks";
import { SearchInput, type SearchInputProps } from "../components/ui/Input";
import { useLayer } from "../components/ui/layers";

/** A search of the setup window. With a text in it, Escape clears it as in any search field, and does not close the window. */
export function SetupSearch(props: SearchInputProps): VNode {
	const [focused, setFocused] = useState(false);
	useLayer(focused && props.value !== "", { onEscape: () => props.onInput("") });
	return <SearchInput {...props} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />;
}
