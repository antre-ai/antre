// Blocking theme init — prevents flash of wrong theme on share pages.
(() => {
	let theme = null;
	// Throws when the browser refuses the data of sites.
	try {
		theme = localStorage.getItem("antre-theme");
	} catch {}
	if (theme !== "light" && theme !== "dark") {
		theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
	}
	document.documentElement.dataset.theme = theme;
})();
