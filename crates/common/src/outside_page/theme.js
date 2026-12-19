// The theme picked in the application (theme.ts), before the first paint.
(() => {
	let theme = null;
	try {
		theme = localStorage.getItem("antre-theme");
	} catch {}
	if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
})();
