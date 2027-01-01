//! The server this app is a face of: ProjectBot's own, on this computer's loopback address.
//!
//! The app talks to it the way the browser does, with the same routes. Only `127.0.0.1` is ever
//! called, so plain sockets do: no TLS, and no HTTP library to carry.

use serde::Deserialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

/// Where the server usually listens. The launcher goes up from here when a port is taken.
const FIRST_PORT: u16 = 5480;
pub const PORTS_TRIED: u16 = 10;

/// The first port ProjectBot is looked for on, and started on. `PROJECTBOT_PORT` names another,
/// for a second ProjectBot beside the first.
pub fn first_port() -> u16 {
    std::env::var("PROJECTBOT_PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .filter(|port| *port >= 1024 && *port <= u16::MAX - PORTS_TRIED)
        .unwrap_or(FIRST_PORT)
}
const ANSWER: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, PartialEq)]
pub struct Server {
    pub port: u16,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Git {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub dirty_files: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: i64,
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub card_counts: HashMap<String, i64>,
    pub board_preset: String,
    #[serde(default)]
    pub running_sessions: i64,
    #[serde(default)]
    pub missing: bool,
    pub git: Option<Git>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: i64,
    pub key: String,
    pub title: String,
    /// Its notes.
    #[serde(default)]
    pub description: String,
    /// The project it belongs to. 0: none, a card of the board for all projects.
    #[serde(default, rename = "projectId")]
    pub project_id: i64,
    /// Only the board for all projects says it.
    #[serde(default, rename = "projectName")]
    pub project_name: Option<String>,
    pub status: String,
    pub position: f64,
}

/// One conversation of a bot.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Thread {
    pub id: i64,
    pub title: String,
    #[serde(default)]
    pub archived: bool,
    /// new, idle, working, waiting, needs-you or stopped.
    pub state: String,
    #[serde(default)]
    pub unread: i64,
    /// What its bot waits for the owner to allow or answer.
    #[serde(default)]
    pub asks: Vec<Ask>,
    /// Its bot's own browser, when a page is open in it.
    #[serde(default)]
    pub browser: Option<Page>,
    /// The apps of this computer its bot works in, or wants to (Screen Use).
    #[serde(default)]
    pub desktop: Option<Apps>,
}

/// A page in a bot's own browser, as `browser` of `TeamThread` in `shared/team.ts`.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Page {
    pub title: String,
    pub url: String,
    /// bot or owner: who works in it now.
    pub control: String,
    /// What the bot needs the owner for.
    pub asked: Option<String>,
    pub wants_sign_in: bool,
    /// The id of the question whether it may use a saved sign-in.
    pub sign_in: Option<String>,
    /// The id of a press that pays, sends, publishes or deletes, waiting for a yes.
    pub press: Option<String>,
    /// Something the bot marked on the page for the owner.
    pub mark: Option<String>,
}

/// What a bot does in the apps of this computer, as `DesktopState` in `shared/desktop.ts`.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Apps {
    pub asked: Option<AppAsk>,
}

/// May it use this app (app), or press this (press).
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct AppAsk {
    pub id: String,
    pub kind: String,
    pub text: String,
    #[serde(default)]
    pub about: String,
}

/// Something a bot waits for the owner to allow or answer, as `BotAsk` in `shared/team.ts`.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Ask {
    pub id: String,
    /// approval or question.
    pub kind: String,
    #[serde(default)]
    pub title: String,
    /// The command, file or address it is about.
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub files: Vec<AskFile>,
    #[serde(default)]
    pub questions: Vec<AskQuestion>,
}

/// A file a bot wants to change.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct AskFile {
    pub path: String,
    /// add, change or delete.
    pub kind: String,
    pub patch: Option<String>,
    #[serde(default)]
    pub cut: bool,
    /// outside or guarded.
    pub place: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct AskQuestion {
    pub id: String,
    pub question: String,
    #[serde(default)]
    pub options: Vec<AskOption>,
    #[serde(default)]
    pub several: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct AskOption {
    pub label: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bot {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub instructions: String,
    /// Its models, when it moves on and its rules, kept as they came: the form gives them back.
    #[serde(default)]
    pub targets: serde_json::Value,
    #[serde(default)]
    pub switch_at_percent: serde_json::Value,
    #[serde(default)]
    pub rules: serde_json::Value,
    pub threads: Vec<Thread>,
}

/// The AI tools with their names for people, in the owner's order (`TOOL_ORDER`, `shared/tools.ts`).
pub const TOOLS: [(&str, &str); 10] = [
    ("claude", "Claude Code"),
    ("codex", "Codex"),
    ("antigravity", "Antigravity"),
    ("grok", "Grok"),
    ("muse", "Muse"),
    ("opencode", "OpenCode"),
    ("copilot", "GitHub Copilot"),
    ("cline", "Cline"),
    ("devin", "Devin"),
    ("mistral", "Mistral Vibe"),
];

pub fn tool_name(id: &str) -> &str {
    TOOLS
        .iter()
        .find(|(tool, _)| *tool == id)
        .map_or(id, |(_, name)| name)
}

/// The bots of one project.
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub project_id: i64,
    pub project_name: String,
    pub agents: Vec<Bot>,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Sender {
    /// owner or agent.
    pub kind: String,
    pub name: Option<String>,
}

/// One message to a bot with what came of it, as `TeamDelivery` in `shared/team.ts`.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Delivery {
    pub id: i64,
    pub from: Sender,
    pub body: String,
    /// One of `DELIVERY_STATUSES`.
    pub status: String,
    /// Why it failed or was held, in words for people.
    pub reason: Option<String>,
    pub answer: Option<String>,
    /// request, update, result or routine.
    #[serde(default)]
    pub kind: String,
    /// The owner sent it again: a later message took its place.
    #[serde(default)]
    pub again: bool,
}

impl Delivery {
    /// It did not get through, and sending it again is offered, as in the browser.
    pub fn bad(&self) -> bool {
        !self.again
            && self.kind != "result"
            && matches!(
                self.status.as_str(),
                "failed" | "interrupted" | "unconfirmed"
            )
    }

    /// The bot is still on it, so the screen asks again soon.
    pub fn open(&self) -> bool {
        matches!(
            self.status.as_str(),
            "queued" | "starting" | "running" | "waiting"
        )
    }
}

/// A bot the floating icon may hand what is said to.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct IconBot {
    pub id: i64,
    pub name: String,
    pub project: String,
    /// It may use the apps of this computer.
    pub apps: bool,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Voice {
    /// none, fetching or ready.
    pub state: String,
    pub percent: f64,
    pub problem: Option<String>,
}

/// Screen Use as `shared/screenUse.ts` has it: the floating icon over every window.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct ScreenUse {
    pub available: bool,
    pub on: bool,
    pub shortcut: String,
    /// The shortcut belongs to another program, so it does nothing here.
    pub taken: bool,
    pub fast: bool,
    pub bot: Option<i64>,
    pub bots: Vec<IconBot>,
    pub problem: Option<String>,
    pub voice: Voice,
}

/// The shortcuts on offer, in the order of `SHORTCUTS` in `shared/screenUse.ts`.
pub const SHORTCUTS: [&str; 5] = [
    "Ctrl+Alt+Space",
    "Alt+Shift+Space",
    "Ctrl+Alt+S",
    "Ctrl+Alt+B",
    "Ctrl+Shift+Space",
];

/// The board's columns in order, as `shared/types.ts` has them.
pub const STATUSES: [(&str, &str); 5] = [
    ("backlog", "Backlog"),
    ("todo", "To do"),
    ("in_progress", "In progress"),
    ("review", "Review"),
    ("done", "Done"),
];

/// Which columns a board shows. Cards in a hidden column keep their status.
pub fn columns(preset: &str) -> &'static [&'static str] {
    match preset {
        "simple" => &["todo", "in_progress", "done"],
        "capture" => &["backlog", "in_progress", "done"],
        _ => &["backlog", "todo", "in_progress", "review", "done"],
    }
}

pub fn label(status: &str) -> &'static str {
    STATUSES
        .iter()
        .find(|(id, _)| *id == status)
        .map(|(_, label)| *label)
        .unwrap_or("Other")
}

impl Server {
    pub fn address(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// The server named by `PROJECTBOT_URL`, or the first ProjectBot that answers on the usual ports.
    pub fn find() -> Option<Server> {
        if let Ok(named) = std::env::var("PROJECTBOT_URL") {
            let port = named
                .trim_end_matches('/')
                .rsplit(':')
                .next()
                .and_then(|p| p.parse().ok())?;
            let server = Server { port };
            return server.is_projectbot().then_some(server);
        }
        // All ports at once: a port nobody listens on takes Windows two seconds to say so, and ten
        // of them in a row kept a first start waiting for twenty.
        let first = first_port();
        let asked: Vec<_> = (first..first + PORTS_TRIED)
            .map(|port| {
                std::thread::spawn(move || {
                    let server = Server { port };
                    server.is_projectbot().then_some(server)
                })
            })
            .collect();
        // Read in order, so that the lowest port wins as it did before.
        asked
            .into_iter()
            .find_map(|answer| answer.join().ok().flatten())
    }

    /// Other apps answer `/api/health` too. Only ProjectBot knows this route.
    fn is_projectbot(&self) -> bool {
        matches!(self.send("GET", "/api/site-link", None, Duration::from_secs(2)), Ok((200, body)) if body.contains("\"state\""))
    }

    pub fn projects(&self) -> Result<Vec<Project>, String> {
        self.json("GET", "/api/projects", None)
    }

    pub fn cards(&self, project: i64) -> Result<Vec<Card>, String> {
        self.json("GET", &format!("/api/projects/{project}/cards"), None)
    }

    /// With no position the server puts a card that changes column on top of it.
    pub fn move_card(&self, card: i64, status: &str) -> Result<Card, String> {
        let body = serde_json::json!({ "status": status }).to_string();
        self.json("PATCH", &format!("/api/cards/{card}"), Some(&body))
    }

    /// Every project's cards, and those that belong to none.
    pub fn all_cards(&self) -> Result<Vec<Card>, String> {
        self.json("GET", "/api/cards", None)
    }

    /// A card that belongs to no project.
    pub fn add_loose_card(&self, title: &str, status: &str) -> Result<Card, String> {
        let body = serde_json::json!({ "title": title, "status": status }).to_string();
        self.json("POST", "/api/cards", Some(&body))
    }

    /// Changes what is named in a card: its title, its notes (`description`) or its column.
    pub fn change_card(&self, card: i64, patch: &serde_json::Value) -> Result<Card, String> {
        self.json(
            "PATCH",
            &format!("/api/cards/{card}"),
            Some(&patch.to_string()),
        )
    }

    pub fn delete_card(&self, card: i64) -> Result<(), String> {
        self.done("DELETE", &format!("/api/cards/{card}"), None)
    }

    /// A yes or no to what a bot asks in its browser ("browser") or in Screen Use ("desktop").
    pub fn allow(&self, thread: i64, place: &str, id: &str, allow: bool) -> Result<(), String> {
        let body = serde_json::json!({ "id": id, "allow": allow }).to_string();
        self.done(
            "POST",
            &format!("/api/team/threads/{thread}/{place}/allow"),
            Some(&body),
        )
    }

    /// A request the server answers with no words at all (204).
    fn done(&self, method: &str, path: &str, body: Option<&str>) -> Result<(), String> {
        let (status, text) = self.send(method, path, body, ANSWER)?;
        if (200..300).contains(&status) {
            return Ok(());
        }
        let said = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned));
        Err(said.unwrap_or_else(|| format!("The server answered {status}")))
    }

    pub fn add_card(&self, project: i64, title: &str, status: &str) -> Result<Card, String> {
        let body = serde_json::json!({ "title": title, "status": status }).to_string();
        self.json(
            "POST",
            &format!("/api/projects/{project}/cards"),
            Some(&body),
        )
    }

    /// Adds a folder of this computer as a project and gives the project's id.
    pub fn add_project(&self, folder: &str) -> Result<i64, String> {
        let body = serde_json::json!({ "path": folder }).to_string();
        let added: serde_json::Value = self.json("POST", "/api/projects", Some(&body))?;
        added["id"]
            .as_i64()
            .ok_or_else(|| "ProjectBot did not say which project it added".to_owned())
    }

    /// Every project's bots with their threads.
    pub fn teams(&self) -> Result<Vec<Team>, String> {
        self.json("GET", "/api/team", None)
    }

    pub fn history(&self, thread: i64) -> Result<Vec<Delivery>, String> {
        self.json("GET", &format!("/api/team/threads/{thread}/messages"), None)
    }

    /// What the owner writes to a bot. The answer is the message as the server took it.
    pub fn say(&self, thread: i64, text: &str) -> Result<Delivery, String> {
        let body = serde_json::json!({ "text": text }).to_string();
        self.json(
            "POST",
            &format!("/api/team/threads/{thread}/messages"),
            Some(&body),
        )
    }

    /// One of the things a thread or a message can be told with no more words: `read` and `stop`
    /// for a thread, `cancel` and `retry` for a message.
    pub fn tell(&self, what: &str, id: i64, to: &str) -> Result<(), String> {
        self.json::<serde_json::Value>("POST", &format!("/api/team/{what}/{id}/{to}"), Some("{}"))
            .map(|_| ())
    }

    /// What the owner chose for new bots to start with. None: no AI tool is installed.
    pub fn new_bot_model(&self) -> Result<Option<serde_json::Value>, String> {
        self.json("GET", "/api/team/new-bot-model", None)
    }

    /// Makes a bot in a project, or changes the one named.
    pub fn save_bot(
        &self,
        project: i64,
        bot: Option<i64>,
        body: &serde_json::Value,
    ) -> Result<Bot, String> {
        let body = body.to_string();
        match bot {
            Some(bot) => self.json("PUT", &format!("/api/team/agents/{bot}"), Some(&body)),
            None => self.json(
                "POST",
                &format!("/api/projects/{project}/team/agents"),
                Some(&body),
            ),
        }
    }

    pub fn delete_bot(&self, bot: i64) -> Result<(), String> {
        self.json::<serde_json::Value>("DELETE", &format!("/api/team/agents/{bot}"), None)
            .map(|_| ())
    }

    /// The owner's yes or no to what a bot asked, with the answers to its questions.
    pub fn answer_ask(
        &self,
        thread: i64,
        ask: &str,
        allow: bool,
        answers: Option<&std::collections::BTreeMap<String, String>>,
    ) -> Result<(), String> {
        let mut body = serde_json::json!({ "ask": ask, "allow": allow });
        if let Some(answers) = answers {
            body["answers"] = serde_json::json!(answers);
        }
        self.json::<serde_json::Value>(
            "POST",
            &format!("/api/team/threads/{thread}/asks"),
            Some(&body.to_string()),
        )
        .map(|_| ())
    }

    /// A second conversation with a bot. Gives the new thread's id.
    pub fn new_thread(&self, bot: i64) -> Result<i64, String> {
        let made: serde_json::Value = self.json(
            "POST",
            &format!("/api/team/agents/{bot}/threads"),
            Some("{}"),
        )?;
        made["id"]
            .as_i64()
            .ok_or_else(|| "ProjectBot did not say which thread it made".to_owned())
    }

    pub fn screen_use(&self) -> Result<ScreenUse, String> {
        self.json("GET", "/api/screen-use", None)
    }

    /// One or more of on, shortcut, bot, fast, use and practice. The answer is how it is set now.
    pub fn set_screen_use(&self, change: &serde_json::Value) -> Result<ScreenUse, String> {
        self.json("PUT", "/api/screen-use", Some(&change.to_string()))
    }

    /// Starts getting what understands speech on this computer.
    pub fn fetch_voice(&self) -> Result<ScreenUse, String> {
        self.json("POST", "/api/screen-use/voice", Some("{}"))
    }

    fn json<T: for<'a> Deserialize<'a>>(
        &self,
        method: &str,
        path: &str,
        body: Option<&str>,
    ) -> Result<T, String> {
        let (status, text) = self.send(method, path, body, ANSWER)?;
        if !(200..300).contains(&status) {
            // The server's errors are `{ "error": "..." }`, written for people.
            let said = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned));
            return Err(said.unwrap_or_else(|| format!("The server answered {status}")));
        }
        serde_json::from_str(&text)
            .map_err(|e| format!("The server's answer could not be read: {e}"))
    }

    fn send(
        &self,
        method: &str,
        path: &str,
        body: Option<&str>,
        wait: Duration,
    ) -> Result<(u16, String), String> {
        let unreachable = |_| "ProjectBot is not running on this computer".to_owned();
        let to = SocketAddr::from(([127, 0, 0, 1], self.port));
        let mut stream = TcpStream::connect_timeout(&to, wait.min(Duration::from_secs(3)))
            .map_err(unreachable)?;
        stream.set_read_timeout(Some(wait)).ok();
        stream.set_write_timeout(Some(wait)).ok();
        let body = body.unwrap_or("");
        let mut head = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAccept: application/json\r\nConnection: close\r\n",
            self.port
        );
        if method != "GET" {
            head.push_str(&format!(
                "Content-Type: application/json\r\nContent-Length: {}\r\n",
                body.len()
            ));
        }
        head.push_str("\r\n");
        stream
            .write_all(head.as_bytes())
            .and_then(|_| stream.write_all(body.as_bytes()))
            .map_err(unreachable)?;
        let mut raw = Vec::new();
        stream
            .read_to_end(&mut raw)
            .map_err(|_| "ProjectBot did not answer in time".to_owned())?;
        parse(&raw).ok_or_else(|| "The server's answer could not be read".to_owned())
    }
}

/// A whole HTTP/1.1 answer, read to its end: the status and the body as text.
fn parse(raw: &[u8]) -> Option<(u16, String)> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..split]).ok()?;
    let body = &raw[split + 4..];
    let status = head.split_whitespace().nth(1)?.parse().ok()?;
    let chunked = head.lines().any(|line| {
        let line = line.to_ascii_lowercase();
        line.starts_with("transfer-encoding:") && line.contains("chunked")
    });
    let body = if chunked {
        unchunk(body)?
    } else {
        body.to_vec()
    };
    Some((status, String::from_utf8_lossy(&body).into_owned()))
}

fn unchunk(mut rest: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let line = rest.windows(2).position(|w| w == b"\r\n")?;
        let size = std::str::from_utf8(&rest[..line]).ok()?;
        let size = usize::from_str_radix(size.split(';').next()?.trim(), 16).ok()?;
        rest = &rest[line + 2..];
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(rest.get(..size)?);
        rest = rest.get(size + 2..)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_answer_with_a_length() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n[]";
        assert_eq!(parse(raw), Some((200, "[]".to_owned())));
    }

    #[test]
    fn reads_an_answer_in_chunks() {
        let raw = b"HTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n5\r\n{\"err\r\n8;x=1\r\nor\":\"n\"}\r\n0\r\n\r\n";
        assert_eq!(parse(raw), Some((404, "{\"error\":\"n\"}".to_owned())));
    }

    #[test]
    fn refuses_what_is_cut_short() {
        assert_eq!(parse(b"HTTP/1.1 200 OK\r\nContent-Le"), None);
        assert_eq!(
            parse(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\nabc"),
            None
        );
    }

    #[test]
    fn knows_the_columns_of_each_board() {
        assert_eq!(columns("simple"), ["todo", "in_progress", "done"]);
        assert_eq!(columns("full").len(), 5);
        assert_eq!(columns("something new").len(), 5);
        assert_eq!(label("in_progress"), "In progress");
    }

    #[test]
    fn reads_bots_threads_and_messages_as_the_server_writes_them() {
        let teams: Vec<Team> = serde_json::from_str(
            r#"[{"projectId":1,"projectName":"atlas","rooms":[],"agents":[{"id":1,"projectId":1,"name":"Ada",
                "title":"","canSend":true,"threads":[{"id":3,"agentId":1,"title":"Main","main":true,
                "archived":false,"state":"new","unread":2,"queued":0,"last":null}]}]}]"#,
        )
        .unwrap();
        assert_eq!(teams[0].agents[0].threads[0].unread, 2);
        let history: Vec<Delivery> = serde_json::from_str(
            r#"[{"id":7,"kind":"request","from":{"kind":"owner"},"to":{"agentId":1,"threadId":3,"name":"Ada"},
                "body":"Hello","status":"running","reason":null,"answer":null,"quiet":false,"held":false},
               {"id":8,"kind":"update","from":{"kind":"agent","agentId":2,"threadId":4,"name":"Bo"},
                "body":"Done","status":"completed","reason":null,"answer":"Thanks"}]"#,
        )
        .unwrap();
        assert!(history[0].open() && !history[1].open());
        assert_eq!(history[1].from.name.as_deref(), Some("Bo"));
    }

    #[test]
    fn reads_a_project_and_a_card_as_the_server_writes_them() {
        let project: Project = serde_json::from_str(
            r#"{"id":1,"name":"atlas","path":"C:\\a","cardCounts":{"todo":2},"boardPreset":"full",
                "runningSessions":0,"missing":false,"git":{"isRepo":true,"branch":"main","dirtyFiles":0},"more":1}"#,
        )
        .unwrap();
        assert_eq!(project.card_counts["todo"], 2);
        assert_eq!(project.git.unwrap().branch.as_deref(), Some("main"));
        let card: Card = serde_json::from_str(
            r#"{"id":8,"projectId":1,"key":"PB-8","title":"T","description":"","status":"todo","position":10}"#,
        )
        .unwrap();
        assert_eq!((card.key.as_str(), card.position), ("PB-8", 10.0));
    }
}
