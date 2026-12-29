//! The server that came with the app, for when none is running yet.
//!
//! An installed ProjectBot is one folder: this program, a Node runtime in `node/`, and the built
//! server in `app/` (`scripts/native-bundle.mjs` makes it). When no ProjectBot answers on this
//! computer the app starts that server, and stops it again when the app quits. A server somebody
//! else started is only ever joined, never stopped.

use std::fs::{self, File};
use std::io;
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

use crate::api::{PORTS_TRIED, first_port};

/// Where the bundled server and its runtime are.
pub struct Home {
    node: PathBuf,
    app: PathBuf,
}

/// The server this app started. Dropping it stops that server and what it started.
pub struct Own {
    child: Child,
    pub port: u16,
}

/// The bundle next to this program, when it is complete.
pub fn home() -> Option<Home> {
    let exe = std::env::current_exe().ok()?;
    home_in(exe.parent()?)
}

fn home_in(folder: &Path) -> Option<Home> {
    let node = folder
        .join("node")
        .join(if cfg!(windows) { "node.exe" } else { "node" });
    let app = folder.join("app");
    (node.is_file() && app.join("dist").join("server").join("index.js").is_file())
        .then_some(Home { node, app })
}

/// Where an installed app keeps what the owner makes. `PROJECTBOT_DATA` names another place.
pub fn data_dir() -> Option<PathBuf> {
    if let Some(named) = std::env::var_os("PROJECTBOT_DATA") {
        return Some(PathBuf::from(named));
    }
    let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let base = if cfg!(windows) {
        var("LOCALAPPDATA")?
    } else if cfg!(target_os = "macos") {
        var("HOME")?.join("Library").join("Application Support")
    } else {
        var("XDG_DATA_HOME")
            .or_else(|| var("HOME").map(|home| home.join(".local").join("share")))?
    };
    Some(base.join("ProjectBot").join("data"))
}

/// The first of the usual ports that nothing listens on, on either loopback address.
fn free_port() -> Option<u16> {
    let first = first_port();
    // A computer without the second loopback address still has the port free.
    let taken = |bound: io::Result<TcpListener>| {
        bound.is_err_and(|why| why.kind() == io::ErrorKind::AddrInUse)
    };
    (first..first + PORTS_TRIED).find(|port| {
        TcpListener::bind((Ipv4Addr::LOCALHOST, *port)).is_ok()
            && !taken(TcpListener::bind((Ipv6Addr::LOCALHOST, *port)))
    })
}

impl Home {
    /// Starts the bundled server on a free port. It answers a little later: the app keeps looking.
    pub fn start(&self) -> Result<Own, String> {
        let port = free_port().ok_or("Every port ProjectBot uses is taken on this computer")?;
        let data = data_dir().ok_or("There is no folder to keep ProjectBot's data in")?;
        let trouble = |why: io::Error| format!("ProjectBot could not be started: {why}");
        fs::create_dir_all(&data).map_err(trouble)?;
        // What the server prints, for when it does not come up. Each start begins the file anew.
        let log = File::create(data.join("server.log")).map_err(trouble)?;
        let mut command = Command::new(&self.node);
        command
            .args([
                "--disable-warning=ExperimentalWarning",
                "dist/server/index.js",
            ])
            .current_dir(&self.app)
            .env("NODE_ENV", "production")
            .env("HOST", "127.0.0.1")
            .env("PORT", port.to_string())
            .env("DATA_DIR", &data)
            // The server watches this id and ends by itself when the app is gone without a goodbye.
            .env("PM_LAUNCHER_PID", std::process::id().to_string())
            .stdin(Stdio::null())
            .stdout(log.try_clone().map_err(trouble)?)
            .stderr(log);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW: no console flashes up beside the app.
            command.creation_flags(0x0800_0000);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // A group of its own, so that stopping it takes the tools it started with it.
            command.process_group(0);
        }
        let child = command.spawn().map_err(trouble)?;
        Ok(Own { child, port })
    }
}

impl Drop for Own {
    /// Stops the server by the id it was started with, and the tools it started.
    fn drop(&mut self) {
        let id = self.child.id().to_string();
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let tree = Command::new("taskkill")
                .args(["/PID", &id, "/T", "/F"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(0x0800_0000)
                .status();
            if tree.is_ok_and(|status| status.success()) {
                self.child.wait().ok();
                return;
            }
        }
        #[cfg(unix)]
        {
            // The whole group, asked first so that the server can end its sessions itself.
            let group = format!("-{id}");
            Command::new("kill").args(["-TERM", &group]).status().ok();
            for _ in 0..30 {
                if matches!(self.child.try_wait(), Ok(Some(_))) {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Command::new("kill").args(["-KILL", &group]).status().ok();
        }
        self.child.kill().ok();
        self.child.wait().ok();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_a_folder_for_a_bundle_only_when_runtime_and_server_are_there() {
        let folder = std::env::temp_dir().join(format!("pb-home-{}", std::process::id()));
        let server = folder.join("app").join("dist").join("server");
        fs::create_dir_all(&server).unwrap();
        fs::create_dir_all(folder.join("node")).unwrap();
        assert!(home_in(&folder).is_none());
        fs::write(server.join("index.js"), "").unwrap();
        assert!(home_in(&folder).is_none());
        let node = if cfg!(windows) { "node.exe" } else { "node" };
        fs::write(folder.join("node").join(node), "").unwrap();
        let home = home_in(&folder).unwrap();
        assert!(home.app.ends_with("app") && home.node.ends_with(node));
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn finds_a_port_nothing_listens_on() {
        let port = free_port().unwrap();
        let taken = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).unwrap();
        assert_ne!(free_port(), Some(port));
        drop(taken);
    }
}
