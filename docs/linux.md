# Install Pocket Dev on Linux

Prefer your coding assistant? **[Copy the setup prompt](https://www.theani.me/work/pocket-dev/prompts)** and paste it into an agent running on your computer. [AI setup details](AI_SETUP.md).

Written from the code and not yet run on a real Linux machine. If something here is wrong, please report the exact error text.

## 1. Prerequisites

- Node.js 22 or newer with npm. Distribution packages are often older, so check. With [nvm](https://github.com/nvm-sh/nvm): `nvm install 22`. Or [NodeSource](https://github.com/nodesource/distributions), or the download at [nodejs.org](https://nodejs.org/en/download).
- Only if `node-pty` has to be built: a compiler and Python 3, for example `sudo apt install build-essential python3`.
- A phone on the same Wi-Fi as the computer.

```sh
node -v
npm -v
```

You should see `v22` or higher, then an npm version. Installing Node with nvm or fnm keeps npm's global folder in your home folder, so you never need `sudo` for npm.

## 2. Install

Keep the `@anisirji/` and the `-g`:

```sh
npm install -g @anisirji/pocket-dev
pocket-dev doctor
```

`pocket-dev doctor` checks Node, npm's global folder on PATH, the command, terminals, tools and port 7777, and prints the exact fix for each cross.

Installing also adds a **Pocket Dev Admin** entry, with the Pocket Dev logo, to your applications menu, and on GNOME to your favourites (the dock). It does this only when a desktop session is present, so a server installed over SSH is left alone. On other desktops it stops at the menu entry (KDE: right-click it, Pin to Task Manager). Undo: `pocket-dev admin unpin`. Skip: `POCKET_DEV_NO_PIN=1 npm install -g @anisirji/pocket-dev`, or `--ignore-scripts`; `pocket-dev setup` still offers it. This part is covered by tests with fixtures; it has not been run on a real Linux desktop.

Camera capture uses a tab in the computer browser, so there is no extra camera software to install. Before leaving the computer, open **Admin → This computer → Remote camera → Prepare remote camera** and allow a persistent browser camera permission. Later, Start camera on the phone opens or reuses the camera tab automatically; no one needs to operate the computer for each preview. [Camera details](CAMERA.md).

## 3. Start

```sh
pocket-dev start
```

You should see a QR code, then:

```
Pocket Dev running at http://192.168.1.20:7777
Password: Xk3p9QwR2tLm
```

The password is shown once, so copy it. Scan the QR code with the phone camera, or open the address and type the password. Missed the address? `hostname -I` prints the computer's addresses; use the Wi-Fi or LAN one. Add `--no-open` if you do not want the Admin page to open a browser (a server with no desktop).

## 4. Firewall

If a firewall is on, allow TCP port 7777 from your local network only.

```sh
# ufw (Ubuntu, Debian)
sudo ufw allow from 192.168.1.0/24 to any port 7777 proto tcp

# firewalld (Fedora, RHEL)
sudo firewall-cmd --add-port=7777/tcp --permanent && sudo firewall-cmd --reload
```

Change `192.168.1.0/24` to your own network. The firewalld command opens the port to all sources; use a rich rule if you want to limit it.

## 5. Optional tools

Chats need at least one of Claude Code or Codex. `pocket-dev setup --check` lists what is missing. `pocket-dev setup` shows each command first and prints (never runs) any command that needs `sudo`.

| Tool | Install | Log in |
| --- | --- | --- |
| Claude Code | `npm install -g @anthropic-ai/claude-code` | `claude auth login` |
| Codex | `npm install -g @openai/codex` | `codex login` |
| Git | `sudo apt install git`, `sudo dnf install git`, `sudo pacman -S git` or `sudo zypper install git` | none |
| GitHub CLI (`gh`) | `sudo apt install gh`, `sudo dnf install gh`, `sudo pacman -S github-cli`; or [install instructions](https://github.com/cli/cli/blob/trunk/docs/install_linux.md) | `gh auth login` |
| cloudflared (internet access only) | [download page](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/); `sudo pacman -S cloudflared` on Arch | none for a Quick link |

> **Experimental:** Google Antigravity CLI (`agy`) in Chat. Pocket Dev starts `agy acp` and talks to it over the Agent Client Protocol. It was tested by hand on macOS with Antigravity CLI 1.5.9, and not yet on this system, so it may not work here. See the [roadmap](ROADMAP.md).

> **Experimental:** GitHub Copilot CLI (`copilot`) in Chat. Pocket Dev starts `copilot --acp --stdio` and talks to it over the Agent Client Protocol, with the sign-in that `copilot login` made. It was tested on macOS with Copilot CLI 1.0.112, and not yet on this system. See the [roadmap](ROADMAP.md).

## 6. Keep it running, start at login

```sh
pocket-dev service install
pocket-dev service status
```

This writes the systemd user unit `~/.config/systemd/user/dev.pocket.server.service` and enables it. `pocket-dev setup --only autostart` and the **Service** section in local Admin (`pocket-dev admin`) do the same. Other commands: `service restart`, `service logs`, `service uninstall`, `service autostart on|off|status`. To start before you log in, run `loginctl enable-linger $USER` once. This path is covered by tests but has not been run on a real Linux machine.

Without systemd: `nohup pocket-dev start --no-open > ~/pocket-dev.log 2>&1 &`

## Connect another computer (optional)

Install Pocket Dev on the other computer the same way. In **Settings → Connected computers**, choose **Connect** next to it on the **Nearby** tab, or choose **Invite a computer** and open the link on the other computer with **Join using an invite**. Every connection starts restricted; both computers ask whether the other one is yours, and full access starts when both say yes. Then share Claude or Codex with one switch in **AI Tools**. [Connected computers and shared AI](UNIFIED_CONNECTIONS.md).

## 7. Update and uninstall

`pocket-dev update` installs the newest version from npm and restarts the background service. By hand: `npm install -g @anisirji/pocket-dev@latest`, then restart Pocket Dev. To remove it: `pocket-dev service uninstall`, then `npm uninstall -g @anisirji/pocket-dev`. Settings stay in `~/.pocket-dev` until you delete that folder.

## Errors and fixes

| You see | Cause and fix |
| --- | --- |
| `unknown command 'start'. See 'main --help'`, or `EEXIST` on install | A different npm package named `pocket-dev` owns the command. `npm uninstall -g pocket-dev`, then `npm install -g @anisirji/pocket-dev`. |
| `command not found: pocket-dev` | You skipped `-g`, or the terminal predates the install. Open a new terminal. `npm config get prefix` shows npm's global folder; its `bin` must be on PATH. Or run `npx -y @anisirji/pocket-dev doctor`. |
| 404, or it installs from GitHub | Use the scoped name with the `@`: `@anisirji/pocket-dev`. |
| `EACCES` writing npm's global folder | Install Node with nvm or fnm, or run the `sudo npm install -g @anisirji/pocket-dev` you are shown. |
| `node-pty` fails to build | `sudo apt install build-essential python3`, then `pocket-dev doctor --fix`. |
| "Terminals are not available on this computer" | `pocket-dev doctor --fix`, then restart Pocket Dev. |
| The phone cannot open the address | Same Wi-Fi (not mobile data or an isolated guest network)? Port 7777 allowed in step 4? Use the numeric address from `hostname -I`, not `localhost`. Run `pocket-dev doctor`. |
| Port 7777 is in use | `pocket-dev start --port 7780`, or `pocket-dev config set port 7780`. |
| Start at login says there is no `systemctl` | Your system has no systemd. Use the `nohup` line or your init system's own service file. |
| Forgot the password | `pocket-dev setup --only password`, or `pocket-dev admin` (needs a browser on that computer). |

More: [full guide](https://github.com/anisirji/pocket-dev/blob/main/docs/GUIDE.md), [reference](https://github.com/anisirji/pocket-dev/blob/main/docs/REFERENCE.md).
