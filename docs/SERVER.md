# On a server

ProjectBot runs on your own computer or on a Linux server (a VPS, a home server) that is always on. It is the same app
with the same data, so routines and bots go on while your computer is off.

**Tried on Ubuntu 24.04 in WSL, not on a rented server yet.** On 27 December 2026 both ways below worked there: installing an
AI tool from Settings, a chat, a bot that writes a file and opens a website, a terminal and a restart. The service was also
tried with the vault, going back to a backup, a crash, an update, a sign-in brought from another computer, and uninstalling.

## What you need

- Ubuntu 24.04 or newer, or Debian 12 or newer, with systemd, on x86-64 or ARM. 2 GB of memory at least, 4 GB when
  several bots work at once, and 5 GB of disk.
- A server that is yours alone. Everybody with an account on it can open ProjectBot there, and it can run commands.
- A way in over SSH.

## Install

Bring the ProjectBot folder to the server (with `git clone`, or copy it without `node_modules` and `data`), then:

```bash
sudo bash deploy/install.sh
```

It installs Node.js 22 (checked against the hash on nodejs.org), git, a compiler for the terminals and Google Chrome for
the bots' browser (leave that out with `--no-browser`), builds the app and starts it as the service `projectbot`, under a
user of that name without administrator rights. `--port 5500` chooses another port. An install that fails while it builds
leaves the running one as it is. It tries the build three times, because npm says nothing when a download fails.

| Where                          | What                              |
| ------------------------------ | --------------------------------- |
| `/opt/projectbot`              | The app. Only root can change it. |
| `/var/lib/projectbot/data`     | Bots, chats, settings, the vault  |
| `/var/lib/projectbot/projects` | A place for your project folders  |

## Docker on Linux

To test the image first, run `node deploy/check-container.mjs` from the repository root on Linux.
It builds the image, starts it twice with a temporary volume and checks health, the Host restriction, the bots' browser,
the server user and whether a project file survives replacement. It removes its own containers, volume
and image tag afterwards. This check runs without host networking.

From the repository root on a private Linux host with Docker Compose, run

```sh
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml ps
curl -fsS http://127.0.0.1:5480/api/health
```

Wait for the service to show as healthy. If the port is taken, set `PROJECTBOT_PORT` to a free port before
starting and use that port in the health check and SSH connection. Keep it set for later Compose commands.
The app runs as the image's unprivileged `node` user. Host networking puts its loopback listener on the
server's loopback. Processes in the container can reach other services on that host. Use a machine you
control and keep network access settings off unless you intend to enable them.

The named volume at `/home/node` keeps the database, sign-ins and projects across container replacements.
Create projects under `/home/node/projects`. Host folders are not mounted. Keep a separate backup of the
volume. Run the same build command to update or `docker compose -f deploy/compose.yaml down` to stop.
Adding `-v` would delete the volume. For logs use `docker compose -f deploy/compose.yaml logs projectbot`.
The `projectbot` service command below belongs to the systemd installation.

**The bots' browser in Docker.** Chromium shuts every website in a sandbox, and Docker's own filter does not let it build
one. `deploy/seccomp.json` does. In exchange the container has no capabilities and cannot gain any. Do not start Chromium
with `--no-sandbox` instead: bots open websites nobody here knows. Some systems forbid such sandboxes for
other reasons (AppArmor on Ubuntu, for one; the WSL used for the test has none). `check-container.mjs` tries the browser, so run it first.

## Open it

Nothing is open to the internet: ProjectBot listens on the server itself only.

**From the ProjectBot on your computer.** Settings, Access, **Your servers**: add the server by the name it has in your
SSH settings, or by its address (`you@203.0.113.7`), and press Connect. It opens in a tab of its own, with the server's
name at the top. The connection stays while ProjectBot runs here, and comes back by itself after a sleep or a lost network.

It uses your own `ssh` and keys and keeps only the name, address and port. `ssh you@your-server` has to work in a
terminal without a password first, because nobody could answer a question here. A server SSH does not know yet is refused,
so connect once in a terminal and confirm it. Settings from a file other than `~/.ssh/config` are read when
`PROJECTBOT_SSH_CONFIG` names it.

**Without ProjectBot on your computer.** Run this there and leave it open, then open `http://localhost:5480`:

```bash
ssh -N -L 5480:127.0.0.1:5480 you@your-server
```

**From a phone, or without SSH.** Open it over SSH once, then link it to your account in **Settings, Access** and allow
opening it from there ([WEB-APP.md](WEB-APP.md)). The server connects out to projectbot.me, so no port has to be open.

Never put a web server, a tunnel or a port forward in front of it: it has no sign-in of its own.

## First steps there

1. Settings installs the AI tools you use. Sign in to each under its Accounts.
2. Get a project: `sudo projectbot shell` opens a shell in the projects folder as the right user, for `git clone`. Then add
   the folder under Projects. A folder elsewhere works when the user `projectbot` may read and write it.
3. Sign-ins to websites that refuse servers can be taken along from your computer ([BROWSER.md](BROWSER.md)).

## Take your bots along

Settings, Access, Your servers, **Copy my bots there** makes a backup here and sends it over the same connection. It
then stands in Settings, Backups on the server, "From another computer", and nothing there changes until you press
**Put back**. What was on the server is backed up first.

- **Along:** bots, chats, channels, boards, skills, routines, settings, and the files in chats and cards.
- **Not along:** the projects' folders, sign-ins of AI tools, saved passwords and keys, connected tools' sign-ins, who may
  open the app, and the addresses of routines.
- **The folders:** clone each project on the server. Its page there says that the folder is not there, and **Choose its
  folder** points it to the new one. The same helps at home after you renamed or moved a folder.
- **Two copies:** afterwards both go their own way. Routines run in both, so switch them off in one.

The ProjectBot on the server must not be older than the one here.

## Look after it

| Command                                     | What it does                                              |
| ------------------------------------------- | --------------------------------------------------------- |
| `projectbot status`                         | Whether it runs, its address, version and folders         |
| `projectbot logs -f`                        | Its log                                                   |
| `sudo projectbot restart` (`start`, `stop`) | A message under way stops. **Send again** is beside it    |
| `sudo projectbot update`                    | The newest version, from the folder it was installed from |
| `sudo projectbot uninstall`                 | Removes it. The data stays in `/var/lib/projectbot`       |

It starts with the server and again after a crash. Backups work as at home ([BACKUPS.md](BACKUPS.md)); choose a folder on
another disk, because one on the same disk is lost with it.

On another Linux, do by hand what the script does: Node.js 22.13 or newer, `npm ci`, `npm run build`, and
`npm start -- --no-open` under a user of its own.
