//! The daemons the app knows: their addresses, kept in the app's config
//! directory (no secret in them), and which one it opens.

use std::{
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use {
    anyhow::Context,
    serde::{Deserialize, Serialize},
    url::Url,
};

use crate::remote_url::{self, AddressError};

const FILE: &str = "servers.json";
/// The one server of the first mobile versions.
const LEGACY_FILE: &str = "server.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Server {
    pub name: String,
    pub url: Url,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerList {
    servers: Vec<Server>,
    /// The one to open at launch. Without one, the desktop app opens the
    /// daemon of this computer.
    current: Option<Url>,
}

impl ServerList {
    pub fn get(&self, url: &Url) -> Option<&Server> {
        self.servers.iter().find(|server| server.url == *url)
    }

    pub fn current(&self) -> Option<&Server> {
        self.get(self.current.as_ref()?)
    }

    /// Adds nothing when the server is already there.
    fn add(&mut self, url: Url) {
        if self.get(&url).is_some() {
            return;
        }
        let mut name = default_name(&url);
        if self.servers.iter().any(|server| server.name == name) {
            name = authority(&url);
        }
        self.servers.push(Server { name, url });
    }

    fn remove(&mut self, url: &Url) {
        self.servers.retain(|server| server.url != *url);
        if self.current.as_ref() == Some(url) {
            self.current = None;
        }
    }

    /// What a hand-edited or damaged file may hold is checked again.
    fn checked(self) -> Self {
        let mut list = Self::default();
        for Server { name, url } in self.servers {
            let Ok(url) = normalize(url.as_str()) else {
                continue;
            };
            if list.get(&url).is_none() {
                let name = match name.trim() {
                    "" => default_name(&url),
                    name => name.to_owned(),
                };
                list.servers.push(Server { name, url });
            }
        }
        list.current = self.current.filter(|url| list.get(url).is_some());
        list
    }
}

#[derive(Deserialize)]
struct LegacyServer {
    url: Url,
}

/// The list and its file, as Tauri state.
pub struct ServerBook {
    dir: PathBuf,
    list: Mutex<ServerList>,
}

impl ServerBook {
    /// A file that cannot be read counts as an empty list.
    pub fn open(dir: PathBuf) -> Self {
        let list = match std::fs::read_to_string(dir.join(FILE)) {
            Ok(text) => serde_json::from_str::<ServerList>(&text)
                .inspect_err(|error| tracing::warn!(%error, "the list of servers is damaged"))
                .unwrap_or_default()
                .checked(),
            Err(_) => migrate(&dir),
        };
        Self {
            dir,
            list: Mutex::new(list),
        }
    }

    fn lock(&self) -> MutexGuard<'_, ServerList> {
        self.list.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn list(&self) -> ServerList {
        self.lock().clone()
    }

    /// Saved first: the app never shows a list that the next launch loses.
    fn change(&self, edit: impl FnOnce(&mut ServerList)) -> anyhow::Result<()> {
        let mut list = self.lock();
        let mut edited = list.clone();
        edit(&mut edited);
        if edited != *list {
            save(&self.dir, &edited)?;
            *list = edited;
        }
        Ok(())
    }

    pub fn add(&self, url: Url) -> anyhow::Result<()> {
        self.change(|list| list.add(url))
    }

    pub fn remove(&self, url: &Url) -> anyhow::Result<()> {
        self.change(|list| list.remove(url))
    }

    /// `None` for the daemon of this computer.
    pub fn set_current(&self, url: Option<Url>) -> anyhow::Result<()> {
        self.change(|list| list.current = url.filter(|url| list.get(url).is_some()))
    }
}

fn migrate(dir: &Path) -> ServerList {
    let legacy = dir.join(LEGACY_FILE);
    let mut list = ServerList::default();
    let Ok(text) = std::fs::read_to_string(&legacy) else {
        return list;
    };
    if let Some(url) = serde_json::from_str::<LegacyServer>(&text)
        .ok()
        .and_then(|saved| normalize(saved.url.as_str()).ok())
    {
        list.add(url.clone());
        list.current = Some(url);
    }
    match save(dir, &list) {
        Ok(()) => {
            let _ = std::fs::remove_file(legacy);
        },
        Err(error) => tracing::warn!(error = format!("{error:#}"), "kept the old server file"),
    }
    list
}

fn save(dir: &Path, list: &ServerList) -> anyhow::Result<()> {
    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    let draft = dir.join(format!("{FILE}.new"));
    std::fs::write(&draft, serde_json::to_string_pretty(list)?)
        .and_then(|()| std::fs::rename(&draft, dir.join(FILE)))
        .context("saving the list of servers")
}

/// "box" for `https://box.example/`; an IP address stays whole.
pub fn default_name(url: &Url) -> String {
    match url.host() {
        Some(url::Host::Domain(domain)) => domain
            .split('.')
            .find(|label| !label.is_empty())
            .unwrap_or(domain)
            .to_owned(),
        _ => url.host_str().unwrap_or_default().to_owned(),
    }
}

fn authority(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    }
}

/// What the app's own page draws (`pages/servers.js`).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServersView {
    platform: &'static str,
    /// Whether the app can run the daemon on this device.
    local: bool,
    servers: Vec<Server>,
    current: Option<CurrentServer>,
    /// A server was opened since the launch: there is a page to go back to.
    in_use: bool,
}

/// Both are `null` for the daemon of this computer.
#[derive(Debug, Serialize)]
pub struct CurrentServer {
    pub name: Option<String>,
    pub url: Option<Url>,
}

impl ServersView {
    pub fn new(list: ServerList, current: Option<CurrentServer>, in_use: bool) -> Self {
        Self {
            platform: std::env::consts::OS,
            local: cfg!(desktop),
            servers: list.servers,
            current,
            in_use,
        }
    }
}

impl From<&Server> for CurrentServer {
    fn from(server: &Server) -> Self {
        Self {
            name: Some(server.name.clone()),
            url: Some(server.url.clone()),
        }
    }
}

/// Normalise what the user typed: `https://` is assumed, query and fragment
/// are dropped, and the path ends with `/` so relative joins stay under it.
pub fn normalize(input: &str) -> Result<Url, AddressError> {
    let input = input.trim();
    if input.is_empty() {
        return Err(AddressError::Empty);
    }
    let with_scheme = if input.contains("://") {
        input.to_owned()
    } else {
        format!("https://{input}")
    };
    let mut url = remote_url::parse(&with_scheme)?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AddressError::Credentials);
    }
    url.set_query(None);
    url.set_fragment(None);
    if !url.path().ends_with('/') {
        let path = format!("{}/", url.path());
        url.set_path(&path);
    }
    Ok(url)
}

/// Whether `page` is served by the daemon at `server` (same origin, under
/// its path). Only those pages get the session restored, the push
/// registration and the presence reports.
#[cfg(any(mobile, test))]
#[must_use]
pub fn serves(server: &Url, page: &Url) -> bool {
    page.origin() == server.origin() && page.path().starts_with(server.path())
}

/// The daemon's sign-in page, where there is no session yet.
#[cfg(any(mobile, test))]
#[must_use]
pub fn is_sign_in(server: &Url, page: &Url) -> bool {
    serves(server, page)
        && server
            .join("login")
            .is_ok_and(|login| login.path() == page.path())
}

/// Where a tapped notification leads: a path on the daemon, never another
/// origin.
#[cfg(any(mobile, test))]
#[must_use]
pub fn notification_target(server: &Url, path: Option<&str>) -> Url {
    path.filter(|path| path.starts_with('/') && !path.starts_with("//"))
        .and_then(|path| server.join(path.trim_start_matches('/')).ok())
        .filter(|target| serves(server, target))
        .unwrap_or_else(|| server.clone())
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn typed_addresses_are_normalised() {
        assert_eq!(
            normalize("box.example").unwrap().as_str(),
            "https://box.example/"
        );
        assert_eq!(
            normalize(" https://box.example:8443/antre?x=1#y ")
                .unwrap()
                .as_str(),
            "https://box.example:8443/antre/"
        );
        assert_eq!(
            normalize("http://localhost:13131").unwrap().as_str(),
            "http://localhost:13131/"
        );
    }

    #[test]
    fn unsafe_or_empty_addresses_are_refused() {
        assert!(normalize("").is_err());
        assert!(normalize("http://box.example").is_err());
        assert!(normalize("https://me:secret@box.example").is_err());
        assert!(normalize("javascript:alert(1)").is_err());
    }

    #[test]
    fn several_servers_survive_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let book = ServerBook::open(dir.path().to_owned());
        assert_eq!(book.list(), ServerList::default());
        let (one, two) = (
            url("https://one.example/"),
            url("https://two.example/antre/"),
        );
        for server in [&one, &two, &one] {
            book.add(server.clone()).unwrap();
        }
        book.set_current(Some(two.clone())).unwrap();

        let book = ServerBook::open(dir.path().to_owned());
        let list = book.list();
        assert_eq!(list.servers.len(), 2);
        assert_eq!(list.current().unwrap().name, "two");
        book.set_current(None).unwrap();
        assert!(
            ServerBook::open(dir.path().to_owned())
                .list()
                .current()
                .is_none()
        );
    }

    #[test]
    fn forgetting_a_server_leaves_the_others() {
        let dir = tempfile::tempdir().unwrap();
        let book = ServerBook::open(dir.path().to_owned());
        let (one, two) = (url("https://one.example/"), url("https://two.example/"));
        book.add(one.clone()).unwrap();
        book.add(two.clone()).unwrap();
        book.set_current(Some(two.clone())).unwrap();
        book.remove(&one).unwrap();
        assert_eq!(book.list().current().unwrap().url, two);
        book.remove(&two).unwrap();
        assert_eq!(book.list(), ServerList::default());
    }

    #[test]
    fn an_unknown_server_never_becomes_the_current_one() {
        let dir = tempfile::tempdir().unwrap();
        let book = ServerBook::open(dir.path().to_owned());
        book.set_current(Some(url("https://evil.example/")))
            .unwrap();
        assert!(book.list().current().is_none());
    }

    #[test]
    fn the_server_of_the_first_versions_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join(LEGACY_FILE);
        std::fs::write(&legacy, r#"{"url":"https://box.example/antre"}"#).unwrap();
        for _ in 0..2 {
            let list = ServerBook::open(dir.path().to_owned()).list();
            let current = list.current().unwrap();
            assert_eq!(current.url.as_str(), "https://box.example/antre/");
            assert_eq!(current.name, "box");
            assert!(!legacy.exists());
        }
    }

    #[test]
    fn a_damaged_file_reads_as_no_server() {
        for file in [FILE, LEGACY_FILE] {
            let dir = tempfile::tempdir().unwrap();
            std::fs::write(dir.path().join(file), "{not json").unwrap();
            assert_eq!(
                ServerBook::open(dir.path().to_owned()).list(),
                ServerList::default()
            );
        }
    }

    #[test]
    fn unsafe_entries_of_the_file_are_dropped() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join(FILE),
            r#"{"servers":[{"name":"a","url":"http://box.example/"},{"name":" ","url":"https://ok.example/"}],
                "current":"http://box.example/"}"#,
        )
        .unwrap();
        let list = ServerBook::open(dir.path().to_owned()).list();
        assert_eq!(list.servers, [Server {
            name: "ok".into(),
            url: url("https://ok.example/")
        }]);
        assert!(list.current().is_none());
    }

    #[test]
    fn servers_are_named_after_their_host() {
        for (address, name) in [
            ("https://homelab.example/", "homelab"),
            ("https://localhost:8443/", "localhost"),
            ("https://192.168.1.20:18789/", "192.168.1.20"),
            ("https://[::1]/", "[::1]"),
        ] {
            assert_eq!(default_name(&url(address)), name);
        }
        let mut list = ServerList::default();
        list.add(url("https://antre.one.example/"));
        list.add(url("https://antre.two.example:8443/"));
        assert_eq!(list.servers[1].name, "antre.two.example:8443");
    }

    #[test]
    fn the_page_gets_the_names_it_reads() {
        let mut list = ServerList::default();
        list.add(url("https://box.example/"));
        let current = Some(CurrentServer {
            name: None,
            url: None,
        });
        let view = serde_json::to_value(ServersView::new(list, current, true)).unwrap();
        assert_eq!(view["servers"][0]["url"], "https://box.example/");
        assert_eq!(view["inUse"], true);
        assert_eq!(view["local"], true);
        assert!(view["current"]["url"].is_null());
    }

    #[test]
    fn only_the_daemon_pages_count_as_the_daemon() {
        let server = url("https://box.example/antre/");
        assert!(serves(
            &server,
            &url("https://box.example/antre/chats/main")
        ));
        assert!(!serves(&server, &url("https://box.example/other")));
        assert!(!serves(&server, &url("https://evil.example/antre/")));
        assert!(!serves(&server, &url("http://box.example/antre/")));
        assert!(!serves(&server, &url("tauri://localhost/index.html")));
    }

    #[test]
    fn the_sign_in_page_is_recognised() {
        let server = url("https://box.example/");
        assert!(is_sign_in(&server, &url("https://box.example/login?pair")));
        assert!(!is_sign_in(&server, &url("https://box.example/chats/main")));
    }

    #[test]
    fn notifications_only_open_daemon_paths() {
        let server = url("https://box.example/antre/");
        assert_eq!(
            notification_target(&server, Some("/chats/main")).as_str(),
            "https://box.example/antre/chats/main"
        );
        assert_eq!(notification_target(&server, None), server);
        assert_eq!(
            notification_target(&server, Some("//evil.example/x")),
            server
        );
        assert_eq!(
            notification_target(&server, Some("https://evil.example/")),
            server
        );
        assert_eq!(notification_target(&server, Some("/../../etc")), server);
    }
}
