(() => {
	const root = document.documentElement;
	const main = document.querySelector("main");

	// The language picked in the application (i18n.ts) wins over the one of the request.
	let language = null;
	try {
		language = localStorage.getItem("antre-locale");
	} catch {}
	for (const other of document.querySelectorAll("template[lang]")) {
		if (other.lang !== language) continue;
		root.lang = other.lang;
		document.title = other.dataset.title;
		main.replaceChildren(other.content.cloneNode(true));
	}

	const status = main.querySelector("[data-offline]");
	if (status) {
		const sayOffline = () => {
			status.textContent = status.dataset.offline;
		};
		addEventListener("offline", sayOffline);
		addEventListener("online", () => {
			status.textContent = status.dataset.online;
			location.reload();
		});
		if (!navigator.onLine) sayOffline();
	}

	// Only works in a window that Antre opened; the text covers the other cases.
	if (main.dataset.close !== undefined) close();
})();
