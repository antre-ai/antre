// The app's own page: reach the current server, or choose another one. It is the only page with Tauri IPC
// (src/server_switch.rs, src/mobile/app.rs). On success the app leaves it for the daemon's pages.

const SLOW_MS = 4000;
const RETRY_MS = 10_000;
const REACH_TIMEOUT_MS = 8000;
const BACK_FALLBACK_MS = 700;
const SERVER_ICON =
  "M5 4h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM5 13h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2zM7 7.5h.5M7 16.5h.5";
const COMPUTER_ICON = "M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 20h8M12 16v4";
/** Codes of `AddressError` and `PageError`. */
const ERRORS = {
  empty: "errorEmpty",
  invalid: "errorInvalid",
  insecure: "errorInsecure",
  credentials: "errorCredentials",
  unreachable: "errorUnreachable",
};

function pickLanguage(wanted) {
  for (const tag of wanted) {
    const language = tag.toLowerCase();
    if (/^zh\b.*(tw|hk|mo|hant)/.test(language)) return "zh-TW";
    const [base] = language.split("-");
    if (window.ANTRE_TEXT[base]) return base;
  }
  return "en";
}

const language = pickLanguage(navigator.languages?.length ? navigator.languages : [navigator.language ?? "en"]);
const text = (key, name = "") => window.ANTRE_TEXT[language][key].replace("{name}", () => name);
const el = (id) => document.getElementById(id);
const invoke = (command, args) => window.__TAURI__.core.invoke(command, args);

/** @type {{ platform: string, local: boolean, servers: {name: string, url: string}[], current: {name: string | null, url: string | null} | null, inUse: boolean }} */
let view;
/** What is being reached: `url` is null for this computer. `chosen` makes it the server of the next launch. */
let target = null;
let shown = "";
/** Only the last attempt may change the screen. */
let attempt = 0;
let slowTimer;
let retryTimer;

const localName = () => text(view.platform === "macos" ? "thisMac" : "thisComputer");
const nameOf = (server) => (server.url === null ? localName() : server.name);
const isSaved = (url) => view.servers.some((server) => server.url === url);

function show(id, focus) {
  for (const section of document.querySelectorAll("section")) section.hidden = section.id !== id;
  shown = id;
  (focus ?? el(id).querySelector("h1"))?.focus();
}

/** Resolves when the server answers at all. Cross-origin, so the answer is opaque; a network or TLS failure rejects. */
async function reach(url) {
  const signal = AbortSignal.timeout(REACH_TIMEOUT_MS);
  await fetch(new URL("health", url), { mode: "no-cors", cache: "no-store", signal });
}

/** A desktop app checks the server itself: its web view may not reach it from here. */
async function reachFromPage(url) {
  if (view.local || url === null) return;
  try {
    await reach(url);
  } catch {
    throw { code: "unreachable" };
  }
}

function stopWaiting() {
  attempt += 1;
  clearTimeout(slowTimer);
  clearTimeout(retryTimer);
}

async function open(next, { quietly = false } = {}) {
  stopWaiting();
  const mine = attempt;
  target = next;
  if (!quietly) showConnecting();
  try {
    await reachFromPage(next.url);
    if (mine !== attempt) return;
    await invoke("open_server", { url: next.url, chosen: next.chosen });
  } catch (failure) {
    if (mine !== attempt) return;
    clearTimeout(slowTimer);
    if (shown !== "down") showDown(failure);
    // A sidecar that does not start will not start by itself.
    if (next.url !== null) retryTimer = setTimeout(() => open(next, { quietly: true }), RETRY_MS);
  }
}

function showConnecting() {
  const isLocal = target.url === null;
  el("connecting-title").textContent = isLocal ? text("starting") : text("connecting", target.name);
  el("slow-text").textContent = "";
  el("slow-change").hidden = true;
  show("connecting");
  slowTimer = setTimeout(() => {
    el("slow-text").textContent = text(isLocal ? "slowLocal" : "slow");
    el("slow-change").hidden = false;
  }, SLOW_MS);
}

function showDown(failure) {
  const isLocal = target.url === null;
  el("down-title").textContent = isLocal ? text("downLocalTitle") : text("downTitle", target.name);
  el("down-text").textContent = text(isLocal ? "downLocalText" : "downText");
  el("down-detail").textContent = isLocal ? (failure?.message ?? "") : "";
  el("down-detail").hidden = !el("down-detail").textContent;
  el("down-forget").hidden = isLocal || !isSaved(target.url);
  show("down");
}

function serverRow(server, where, icon) {
  const row = el("server-row").content.cloneNode(true);
  const button = row.querySelector("button");
  const isCurrent = !!view.current && view.current.url === server.url;
  row.querySelector("path").setAttribute("d", icon);
  row.querySelector(".server__name").textContent = nameOf(server);
  row.querySelector(".server__where").textContent = where;
  row.querySelector(".icon--check").toggleAttribute("hidden", !isCurrent);
  if (isCurrent) button.setAttribute("aria-current", "true");
  button.addEventListener("click", () => open({ url: server.url, name: nameOf(server), chosen: true }));
  return row;
}

/** With nothing to choose from, the first launch. */
function showList() {
  stopWaiting();
  if (view.local) void invoke("cancel_open");
  if (!view.local && view.servers.length === 0) {
    showForm();
    return;
  }
  const rows = view.servers.map((server) => serverRow(server, server.url.replace(/\/$/, ""), SERVER_ICON));
  if (view.local) rows.unshift(serverRow({ url: null }, text("thisText"), COMPUTER_ICON));
  el("servers").replaceChildren(...rows);
  el("list-back").hidden = !view.inUse;
  show("list");
}

function showForm() {
  const first = !view.local && view.servers.length === 0;
  el("form-back").hidden = first;
  el("form-mark").toggleAttribute("hidden", !first);
  el("form-text").hidden = !first;
  el("form-title").textContent = text(first ? "firstTitle" : "addTitle");
  el("address").value = "";
  setAddressError("");
  // The keyboard would hide the welcome of a first launch.
  show("form", first ? undefined : el("address"));
}

function setAddressError(message) {
  el("address-error").textContent = message;
  el("address").setAttribute("aria-invalid", String(!!message));
}

async function addServer(event) {
  event.preventDefault();
  const button = el("connect");
  if (button.disabled) return;
  stopWaiting();
  const mine = attempt;
  button.disabled = true;
  button.textContent = text("checking");
  setAddressError("");
  try {
    const url = await invoke("check_address", { address: el("address").value });
    await reachFromPage(url);
    if (mine !== attempt) return;
    view = await invoke("add_server", { url });
    if (mine !== attempt) return;
    const added = view.servers.find((server) => server.url === url);
    void open({ url, name: added.name, chosen: true });
  } catch (failure) {
    if (mine !== attempt) return;
    setAddressError(text(ERRORS[failure?.code] ?? "errorUnknown"));
    el("address").focus();
  } finally {
    button.disabled = false;
    button.textContent = text("connect");
  }
}

let toForget = null;
let afterCancel = showList;

function showForget(server, cancel) {
  stopWaiting();
  toForget = server;
  afterCancel = cancel;
  el("forget-title").textContent = text("forgetTitle", server.name);
  show("forget");
}

async function forget() {
  view = await invoke("forget_server", { url: toForget.url });
  showList();
}

/** To the page the user came from, or else to the start of the server in use. */
function goBack() {
  const fallback = setTimeout(() => open({ ...view.current, name: nameOf(view.current), chosen: false }), BACK_FALLBACK_MS);
  addEventListener("pagehide", () => clearTimeout(fallback), { once: true });
  history.back();
}

async function start() {
  document.documentElement.lang = language;
  for (const node of document.querySelectorAll("[data-text]")) node.textContent = text(node.dataset.text);
  el("slow-change").addEventListener("click", showList);
  el("down-change").addEventListener("click", showList);
  el("down-forget").addEventListener("click", () => {
    const left = target;
    showForget(left, () => open(left));
  });
  el("retry").addEventListener("click", () => open(target));
  el("list-back").addEventListener("click", goBack);
  el("add").addEventListener("click", showForm);
  el("form-back").addEventListener("click", showList);
  el("address-form").addEventListener("submit", addServer);
  el("address").addEventListener("input", () => setAddressError(""));
  el("forget-confirm").addEventListener("click", forget);
  el("forget-cancel").addEventListener("click", () => afterCancel());

  view = await invoke("servers_state");
  const asked = new URLSearchParams(location.search);
  const { current } = view;
  if (asked.has("change")) {
    // Any page can open this address: it only asks, the user forgets.
    if (asked.has("forget") && current && isSaved(current.url)) showForget(current, view.inUse ? goBack : showList);
    else showList();
  } else if (current) void open({ url: current.url, name: nameOf(current), chosen: false });
  else showList();
}

// Restored from the history as it was left, in the middle of an attempt.
addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
void start();
