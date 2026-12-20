import { isFocusLost } from "../../components/ui/kept-focus";

let lastPress = 0;

/**
 * Runs what takes its own button away: an answer, a removal. The keyboard then goes on from `next`, else from the
 * message box, instead of the top of the page. A click needs nothing, and on a phone the message box would open the
 * keyboard of the screen.
 */
export async function keepFocusAfter<Result>(
	action: () => Result | Promise<Result>,
	next?: () => HTMLElement | null | undefined,
): Promise<Result> {
	const focused = document.activeElement;
	const byKeyboard = focused instanceof HTMLElement && focused.matches(":focus-visible");
	const press = ++lastPress;
	try {
		return await action();
	} finally {
		// A refusal too: the button was turned off while the server thought.
		if (byKeyboard) {
			// Once the page is drawn without it.
			requestAnimationFrame(() => {
				// A button pressed since, and turned off in its turn, looks after its own focus.
				if (press !== lastPress || !isFocusLost()) return;
				const stays = focused.isConnected && !focused.matches(":disabled");
				(stays ? focused : (next?.() ?? document.getElementById("chatInput")))?.focus();
			});
		}
	}
}
