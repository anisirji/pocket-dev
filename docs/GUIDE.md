# Pocket Dev guide

How to install, use and fix Pocket Dev 3.0.3. For a quick overview with screenshots, see the [README](../README.md) and [all features](FEATURES.md). What changed in this version: [release notes](RELEASE_3.0.3.md).

Pocket Dev is one Node.js server that runs on your computer as your user. Your phone opens `http://<computer-address>:7777` on the same Wi-Fi, logs in with a password or a one-time QR code, and gets a mobile web app. Nothing is installed on the phone. macOS is the best tested system, Windows 11 is tested for the main features on a real PC, and Linux is written but not tested on a real machine.

## Set it up in 5 minutes

Prefer your coding assistant? **[Copy the setup prompt](https://www.theani.me/work/pocket-dev/prompts)** and paste it into an agent running on your own computer. [AI setup details](AI_SETUP.md) explain what it can automate and how to verify the phone connection.

<p align="center"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/diagrams/install-flow.png" width="860" alt="Five steps: install Node, install Pocket Dev, start it, open the address on the phone, log in"></p>

You need a computer (Mac, Windows 11 or Linux) and a phone on the same Wi-Fi. You do not need to know Node. Pick your system, follow the numbered steps, and compare what you see with the line under each step.

> **New to the terminal? Follow the picture-by-picture beginner guide:** the full guide ships inside the package at `docs/INSTALL_BEGINNERS.md`. Its contents and first three steps are right below, under **Beginner guide**.

> **Use the name with the `@` and `-g`: `npm install -g @anisirji/pocket-dev`.** `npm i anisirji/pocket-dev` (no `@`) installs from GitHub, not from npm, into the current folder, and does not create the `pocket-dev` command.

Want to try it first without installing? `npx -y @anisirji/pocket-dev start` runs it once and leaves nothing behind (it is slower to start).

> **Guided setup on the first start.** On a Mac desktop, the first interactive `pocket-dev start` opens the existing local Admin setup dialog. Check tools, explicitly install the ones you need, connect a phone and review permissions. Pausing saves the step; **Admin → This computer → Run setup** resumes it. Sign-ins use each tool’s own command. `pocket-dev setup` retains the full terminal guide, including Always on options; SSH and `--no-open` keep that flow. Without a terminal or in CI, startup only reports status. `--no-setup` or `POCKET_DEV_NO_SETUP=1` skips first-run setup, and `pocket-dev setup --check` stays read-only. See [setup details](SETUP.md).

### Beginner guide

<p align="center"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/install-guide/open-powershell.png" width="520" alt="Illustration: Windows search with PowerShell typed"></p>

The full guide (Windows, Mac and Linux, with pictures, a glossary and a fix for each common error) is the file `docs/INSTALL_BEGINNERS.md` in this package. The pictures are drawings that show what to look for. In short:

1. **Open the command window.** Windows: press the Windows key, type **PowerShell**, press Enter (not "as administrator"). Mac: press Cmd+Space, type **Terminal**, press Enter. Linux: press Ctrl+Alt+T. It is safe: it does only what you type.
2. **Check Node.js.** Type **`node -v`** and press Enter. `v22` or higher is good. "Not recognized" or "command not found" means it is not installed.
3. **Install Node.js** (skip if step 2 was good). Open [nodejs.org](https://nodejs.org), click the big green **LTS** button, run the installer (Next, Next, Next; tick nothing special), then **close the window and open a new one** and check `node -v` again. Windows can also use `winget install OpenJS.NodeJS.LTS`; Mac can use `brew install node`; Linux can use [nvm](https://github.com/nvm-sh/nvm) and `nvm install 22`.

Then: **4** `npm install -g @anisirji/pocket-dev`, **5** `pocket-dev start` (the first time, the guided setup opens; copy the one-time password), **6** allow it through the firewall, **7** open the address on your phone, **8** start by itself (the Always on step of the setup), **9** `pocket-dev setup` again any time, **10** add a second computer (optional). Then, if stuck: **If something goes wrong** and **How to ask for help**, both in the guide.

### macOS

1. **Install Node 22 or newer.** Easiest with [Homebrew](https://brew.sh): **`brew install node`**. Or download the LTS installer from [nodejs.org](https://nodejs.org). Check with **`node -v`**: it should print `v22` or higher.
2. **Install Pocket Dev:** **`npm install -g @anisirji/pocket-dev`**. If it fails while building `node-pty`, run **`xcode-select --install`** once and repeat.
3. **Start it:** **`pocket-dev start`**. It prints a QR code, then lines like these (the password appears this one time only, so copy it):
   ```
   Pocket Dev running at http://192.168.1.20:7777
   Password: Xk3p9QwR2tLm
   ```
   The Admin page also opens in your Mac's browser (add `--no-open` to stop that).
4. **Find the address** if you missed it: **`ipconfig getifaddr en0`** prints the Wi-Fi address (use `en1` if `en0` prints nothing). The URL is `http://<that address>:7777`. If macOS asks whether `node` may accept incoming connections, choose **Allow**.
5. **Open the URL on the phone** (same Wi-Fi) and log in with the password, or scan the QR code with the phone camera (it logs you in once, for 10 minutes). Forgot the password? Run **`pocket-dev admin`**, open **Password**, and set a new one. No old password is needed.
6. **Approve the device if asked.** If **Approve new devices** is on, the phone waits and the Mac Admin page (**Waiting**) shows a 4-character code to compare. It is off by default. While collaborator sharing is on, every new password login waits, even with the switch off. A QR login never waits.
7. **Keep it running** in the background and at login: **`pocket-dev service install`**. Check with **`pocket-dev service status`**.
8. **Optional:** connect a second computer, see [AI Sharing and connected computers](#ai-sharing-and-connected-computers).
9. **Update:** `npm install -g @anisirji/pocket-dev@latest` then `pocket-dev service restart`. **Uninstall:** `pocket-dev service uninstall` then `npm uninstall -g @anisirji/pocket-dev`. Settings stay in `~/.pocket-dev` until you delete that folder.

### Windows 11

1. **Install Node 22 or newer.** In PowerShell: **`winget install OpenJS.NodeJS.LTS`**, or use the installer from [nodejs.org](https://nodejs.org). Close PowerShell and open a new one, then **`node -v`** should print `v22` or higher. For the Git view also install Git: `winget install --id Git.Git -e`.
2. **Install Pocket Dev:** **`npm install -g @anisirji/pocket-dev`**. A prebuilt `node-pty` is used when one exists. If the install fails on `node-pty`, install **Visual Studio Build Tools** (the "Desktop development with C++" workload) and **Python 3**, then run the command again.
3. **Start it:** **`pocket-dev start`**. You should see `Pocket Dev running at http://192.168.…:7777` and a `Password:` line (shown once, copy it).
4. **Firewall:** Windows asks whether Node may accept connections. Choose **Private networks** and Allow. Find the PC's address with **`ipconfig`** (the IPv4 address of your Wi-Fi). On the PC itself you can use `http://localhost:7777`.
5. **Open the URL on the phone** (same Wi-Fi) and log in with the password, or scan the QR code the start printed. Forgot the password? Run **`pocket-dev admin`** and set a new one under **Password**.
6. **Approve the device if asked** (when **Approve new devices** is on, or collaborator sharing is on): approve it on the PC's Admin page, **Waiting**.
7. **Keep it running in the background and at login:** **`pocket-dev service install`** creates a Task Scheduler task. Check with **`pocket-dev service status`**. For this session only, without a window: **`Start-Process pocket-dev.cmd -ArgumentList 'start','--no-open' -WindowStyle Hidden`**. After installing a tool such as Git, restart Pocket Dev so its terminals see the new PATH.
8. **Optional:** connect it to your other computer, see [AI Sharing and connected computers](#ai-sharing-and-connected-computers).
9. **Update:** `npm install -g @anisirji/pocket-dev@latest`, then stop and start it again. **Uninstall:** `npm uninstall -g @anisirji/pocket-dev`. Settings and data live in `%USERPROFILE%\.pocket-dev` until you delete that folder.

Do not use the remote **Sleep** button on a Windows PC unless you know it wakes: Windows may hibernate, and nothing remote can wake it. Temperature, lid control and window names are not available on Windows.

### Linux

Written for Linux and not yet tested on a real machine. Tell us what breaks.

1. **Install Node 22 or newer.** With [nvm](https://github.com/nvm-sh/nvm): **`nvm install 22`**. Or use your distribution's package or [NodeSource](https://github.com/nodesource/distributions); distribution packages are often older, so check **`node -v`**.
2. **Install Pocket Dev:** **`npm install -g @anisirji/pocket-dev`**. If `node-pty` has to be built, install **`build-essential`** and **Python 3** first (for example `sudo apt install build-essential python3`).
3. **Start it:** **`pocket-dev start`**. It prints the URL and a `Password:` line (shown once).
4. **Find the address:** **`hostname -I`** prints the computer's addresses; use the Wi-Fi or LAN one: `http://<address>:7777`. If a firewall is on, allow TCP port 7777 from your local network.
5. **Open the URL on the phone** (same Wi-Fi) and log in, or scan the printed QR code. Forgot the password? Run **`pocket-dev admin`** (needs a browser on that computer) and set a new one.
6. **Approve the device if asked** on the Admin page, **Waiting**.
7. **Keep it running:** **`pocket-dev service install`** writes and enables a systemd user unit (written, not run on a real machine). A simple alternative is **`nohup pocket-dev start --no-open > ~/pocket-dev.log 2>&1 &`**.
8. **Optional:** connect it to your other computer, see [AI Sharing and connected computers](#ai-sharing-and-connected-computers).
9. **Update:** `npm install -g @anisirji/pocket-dev@latest`, then restart. **Uninstall:** `npm uninstall -g @anisirji/pocket-dev`; settings stay in `~/.pocket-dev`.

### What you should see

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/01-login.png" width="240" alt="The Pocket Dev login page on a phone"><br><sub>Log in with the printed password</sub></td><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/02-terminal.png" width="240" alt="A terminal tab on a phone with the key bar"><br><sub>Your first terminal</sub></td><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/10-settings.png" width="240" alt="The Settings screen with Connection and Room"><br><sub>Settings</sub></td></tr></table>

### Common first-time mistakes

| What happened | Fix |
| --- | --- |
| `pocket-dev` is "not recognized" or "command not found" | You skipped `-g`, or the terminal is older than the install. Open a **new** terminal. Check that npm's global folder is on your PATH: `npm config get prefix` (the command lives there, in `bin` or the folder itself on Windows). |
| `npm i anisirji/pocket-dev` was used | That installs from GitHub into the current folder and makes no command. Delete the stray `node_modules` and `package.json` it created, then run `npm install -g @anisirji/pocket-dev`. |
| Windows: `ENOENT`, `TAR_ENTRY_ERROR` or `spawn cmd.exe ... node-pty` | Files went missing while npm unpacked. See the Windows ENOENT entry in [Troubleshooting](#troubleshooting). |
| The phone cannot open the address | Same Wi-Fi? Firewall prompt answered? See [Troubleshooting](#troubleshooting). |
| The phone's Terminal view says "Terminals are not available on this computer" | The optional terminal part (`node-pty`) is missing. On the computer run **`pocket-dev doctor --fix`**, then restart Pocket Dev. Everything else works meanwhile. |

**Something not working?** Run **`pocket-dev doctor`** on the computer. It checks Node, npm's PATH, terminals, tools and the port, and prints the exact command for each problem. See also [Troubleshooting](#troubleshooting).

## Why Pocket Dev

- **Your own computer, from your pocket.** Real terminals, your Claude Code and Codex logins, Git, files and open apps, on the machine where your work already is.
- **No cloud in the middle.** Each computer runs its own server and talks to your phone over your Wi-Fi. Nothing is installed on the phone. Internet access is optional and off by default.
- **Several computers, one phone.** Connect them from the Nearby list or with an invitation link, switch between the ones you own, and share AI between them. Each computer decides what the others may use.

  [See the Nearby list on desktop](media/v3.1/nearby/01-nearby-1280-light.png) or [on a phone](media/v3.1/nearby/01-nearby-390-dark.png). These are sample computers on disposable test servers; [discovery controls](FEATURES.md#nearby-screens) are shown separately.

<p align="center"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/diagrams/architecture.png" width="860" alt="Phone talking to a Mac, a Windows PC and a Linux box over Wi-Fi, each running its own Pocket Dev"></p>

## Tour

Details for every feature are in [docs/REFERENCE.md](REFERENCE.md). A one-page summary of what Pocket Dev can reach on the computer is in [ACCESS.md](../ACCESS.md).

### Terminals

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/02-terminal.png" width="240" alt="Terminal tab with the key bar"><br><sub>Terminal with the compact key bar</sub></td></tr></table>

Each tab is a login shell in a real pty (zsh or your `$SHELL` on macOS and Linux, PowerShell on Windows). Terminals keep running when the phone sleeps or you change tabs, and reconnect with recent output replayed. A folder picker, shortcuts, uploads and a Copy view are built in. Terminals do not survive a computer restart.

**Agents in a terminal.** When Claude Code runs in a terminal tab and starts helper agents, a slim strip above the terminal says how many are running (for example "2 agents running"). Tap it to see each agent, whether it is running, finished or failed, and the last thing a running agent did. It shows while an agent runs and for about half a minute after the last one ends, and it is hidden in every other view. Pocket Dev reads this from the conversation files Claude Code keeps on the computer, so nothing is added to the terminal and nothing is sent anywhere. Limits: it only works for Claude Code (a Codex tab shows no strip). An agent that was running when its session was closed is shown as stopped after about 90 seconds, or 15 minutes if Claude Code recorded it as unfinished. Collaborators never see it.

### Files

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/03-files.png" width="240" alt="Files browser"><br><sub>Browse and upload</sub></td><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/04-files-preview.png" width="240" alt="File preview"><br><sub>Preview a file</sub></td></tr></table>

Browse the folders you allow (your home folder by default), upload several files with progress, four at a time (no size limit on the Wi-Fi, 2 GB each over the internet; never overwriting) (on a phone, **Upload** and the paperclips in Chat, the terminal and Messages first ask **Take photo** (camera), **Photos and videos** or **Files**, so Android opens its document browser instead of only your pictures; the paperclips in Chat and the terminal take files up to 25 MB), download or zip, rename, search by name, and move to the Trash or Recycle Bin. Previews cover images, video, audio, PDF and text, in a sandbox. Every path is checked again after symlinks resolve.

<a id="project-workspace"></a>

### Workspace

Open **More → Workspace** for an editor layout around Pocket Dev's existing tools. **Open folder** selects a project on the computer and opens a terminal in that folder. Browse the Explorer, open files in tabs, create files or folders, upload files, and save text with **Save** or **Ctrl/Cmd+S**. **Ctrl/Cmd+P** focuses file search. The local editor provides line numbers, syntax highlighting, undo and search; it supports UTF-8 text files up to 1 MB. Images and PDFs open as previews where supported.

Workspace, New Chat, Terminal, Files and Git share the same folder selector. It opens as a dialog on desktop and fills the screen on phones, with the action button kept at the bottom. Choose a location, tap a folder to enter it, or search within the current directory. The three-dot menu holds sorting, hidden folders, creation, path entry, copying and refresh. Recent projects open in one tap when no folder is already selected; each connected computer has its own recent list. The picker always browses the selected workspace computer, including when another computer supplies the AI.

The desktop layout has an activity bar, file explorer, central editor, AI conversations on the right and terminals below the editor. Toggle each panel independently or choose an editor, AI or terminal focus layout from **Workspace settings**. Drag dividers, use their arrow keys, or double-click to restore a default size. Phones have separate **Files**, **Editor**, **AI** and **Terminal** views. Dark is the default theme. The settings menu also offers light and system themes and optional auto-save.

One project supplies the root directory to file search, new terminals and new AI conversations. **Switch project** restores that project's own files, drafts, layout, active chat and terminal sessions. The device control chooses the workspace computer independently of the AI provider. Terminal options include rename and the existing Codex/Claude CLI sessions. Hiding a panel or leaving Workspace keeps remote processes running, subject to normal session expiry and host restarts.

Workspace snapshots use IndexedDB, isolated by login, computer and project. Open text files, cursor/scroll positions, unsaved drafts, expanded directories and layout recover after refresh. The default clean snapshot budget is 32 MB with seven-day retention; unsaved drafts are protected from eviction. **Clear saved workspace data** removes the current login's saved workspaces. Signing out clears workspace data throughout the browser origin. Credential filenames such as `.env`, SSH keys and PEM files are excluded from persistent file snapshots and automatic preloading. Browser storage is a working copy, not a secure vault.

The host sends directory-change events for the project root, expanded directories and open-file parents. Clean open files update automatically; dirty or deleted files keep their local draft and offer comparison, remote reload and saving a separate copy. Saved files remain authoritative on the computer. Offline typing stays local. An explicitly requested offline save is retried with its original revision after reconnection; a conflicting remote edit keeps the draft instead of overwriting the host. Previously authorized cached files can also recover after a refresh while the workspace computer is unreachable, provided the front-door login is still valid. Access refusals clear cached content.

### Git

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/05-git-changes.png" width="240" alt="Git changes tab"><br><sub>Changes, commit and push</sub></td><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/06-git-history.png" width="240" alt="Git history graph"><br><sub>History graph</sub></td></tr></table>

A commit graph of all branches, per-file diffs, and a Changes tab that commits everything with your message and pushes (never forcing). Switch and create branches, stash and apply stashes, and work with GitHub pull requests: review, merge, close, reopen and create (through `gh`).

The repository list holds the repositories found under `repoRoots`. To open another one, choose **Open folder…** at the end of the list and pick any folder inside it. Every Chat and Terminal page also has a Git graph button that opens the Graph for that chat's or terminal's folder. Opened repositories stay in the list.

### The Admin shortcut and the logo

Installing adds a **Pocket Dev Admin** shortcut with the Pocket Dev logo (the orange square with a prompt): a Dock tile on macOS, Desktop and Start menu shortcuts on Windows, an applications menu entry on Linux (also a GNOME favourite). Clicking it opens the Admin page of the Pocket Dev that is running, whatever its port, and says so if Pocket Dev is not running. Windows does not let a program pin itself to the taskbar, so right-click the shortcut and choose Pin to taskbar. Undo: `pocket-dev admin unpin`. Skip at install: `POCKET_DEV_NO_PIN=1` or `--ignore-scripts`. The same logo is the browser tab icon on the phone pages and the Admin page.

<a id="chat-with-claude-code-codex-antigravity-and-copilot"></a>

### AI Chat

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/07-chat.png" width="240" alt="Chat with an approval card"><br><sub>Chat with approval cards</sub></td><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/08-chat-agents.png" width="240" alt="The agents panel in a chat"><br><sub>Agents panel</sub></td></tr></table>

Start or continue Claude Code and Codex conversations from the phone, with your existing logins. Antigravity and GitHub Copilot work the same way and are experimental. Approval cards (**Allow once**, **Always allow in this chat**, **Always allow in this project** when Claude offers it, and **Deny**; Codex shows **Approve**, **Approve for this chat** and **Deny**), permission modes, a message queue, limits notices and a Copy button are built in, with an agents panel in the chat. Open **Chats** to see **In Pocket Dev** and **From your computer** in the same list. Recent Claude Code, Codex, Antigravity and Copilot conversations appear automatically. Search by title, folder or provider, or tap **Show more**. Tap a computer conversation to open it in chat. If a program on the computer still has it open, the chat reads along and leaves that program running. Sending a message continues the conversation in the chat and closes the program on the computer. Readable earlier messages are saved in Pocket Dev too. Antigravity conversations show their title and step count, because agy does not keep its text in a form Pocket Dev can read. To go the other way, open the chat settings and tap **Continue on computer**, then run the command it shows. Reopen the conversation from the Chats list to bring back readable messages added on your computer. Each message, answer and finished turn shows the time it happened (the date too when it was not today); press and hold the time for the full date. The copy icon under each message copies it.

**Switch the provider and the model in the same chat.** The settings row under the chat title starts with a **Provider** pill, then the **Model** pill, then the engine's other pills. Tap Provider to pick Claude Code, Codex, Antigravity or any other engine Pocket Dev lists (a chat with no messages yet can switch too); right after you pick one, its model list opens, and the model you last used with that provider comes back by itself. An engine that is not installed (or not signed in) is marked and is not greyed out: tap it to see the commands to run on your computer, then `pocket-dev setup`. The provider cannot change while a reply is running, a permission or question waits, a message is queued or the engine is waking: the Provider pill is dimmed and says "Stop the reply first.", and the server refuses the switch for any client. The model can change at any time. During a reply the change is saved and remembered at once, the running reply is left alone, and the model sheet says "Applies to the next reply". Pocket Dev keeps the whole conversation in its own copy, so the next provider starts a fresh session with everything said so far and carries on. Each answer shows which provider wrote it. Longer chats are digested rather than cut: the newest turns go word for word and older ones become a short digest, with no extra model call. If Claude reports a usage limit, the chat also offers a one-tap **Continue with** button for each other installed engine, including AI shared by another computer. The Provider menu and these buttons refresh when they open, so a shared AI that was turned off or went offline drops out of the list.

**GitHub Copilot (experimental).** Pocket Dev starts `copilot --acp --stdio` and shows what Copilot does: the answer as it streams, file changes with their diff, and permission questions you answer from the phone (**Approve**, **Approve for this chat**, **Deny**). Model (Auto or a name you type), Mode (Agent or Plan) and Effort are settings above the chat. Copilot keeps its sessions in `~/.copilot/session-state`, so they appear directly in **Chats**, with the real messages, and continuing on your computer works for them (`copilot --resume <id>` on the Mac). It needs a GitHub Copilot plan, `copilot` installed and `copilot login` done on the computer, and every prompt counts against your premium requests. Copilot offers no model list, shows no reasoning, and Autopilot and Allow all stay in the terminal. If Copilot no longer has a chat's saved session, Pocket Dev starts a new one and gives it the conversation so far. What was and was not run for real is in [the roadmap](ROADMAP.md).

### Messages

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/09-messages.png" width="240" alt="Messages between devices"><br><sub>WhatsApp-style messages</sub></td></tr></table>

A WhatsApp-style chat between your computers, your phones and the people you invite: text, photos, videos and files. Direct and group chats, delete for everyone, hide for me. From a terminal: `pocket-dev message "build finished"`.

**Documents.** Any file can go either way. PDFs and plain-text files (`.txt`, `.md`, `.csv`, `.json` and similar) open in the browser from the message; Word, Excel and other files download. Where the phone has a share sheet, a **Share or save** button hands the file to Files, Drive or another app. In **Files**, open a file and tap **Send in Messages**: the computer copies it into Messages (the phone does not carry it), then you pick who gets it and send. Receiving a document shared *into* Pocket Dev from another phone app is not built yet.

<a id="open-apps-health-and-power"></a>

### Computer Management

<table><tr><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/11-health.png" width="240" alt="Health panel with battery and CPU"><br><sub>Health and alerts</sub></td><td align="center" valign="top"><img src="https://raw.githubusercontent.com/anisirji/pocket-dev/main/docs/screenshots/12-power.png" width="240" alt="Power screen with keep awake and sleep"><br><sub>Power</sub></td></tr></table>

Open apps lists what is running with memory and CPU and can quit or force quit. The health panel and the strip at the top show battery, temperature, CPU, memory and disk, with alerts when something is off. Power can keep the computer awake (`off`, `plugged`, `always`), put it to sleep or shut it down. **Screen** shows the computer's display; see [Remote Screen & Control](#remote-screen--control). **Device camera** previews a connected camera with Start/Stop and Snapshot controls. Prepare camera permission once in Admin → This computer → Remote camera before leaving the computer. Later Start camera requests automatically open or reuse the computer camera tab, with continuous video and an automatic image fallback; no extra camera installation is needed. See [Camera setup](CAMERA.md).

### Connected computers and the Admin page

Settings uses six categories: **Connected computers**, **Connection**, **AI Tools**, **Computer controls**, **Security & Devices**, and **Service & Updates**. Desktop keeps the sidebar visible inside a spacious dialog; phones use full-screen pages with a common Back button. Browser Back and Android Back return one level and restore the previous scroll position. Pages refresh while visible; leaving camera or screen stops their previews. The workspace status strip pauses while Settings is open and resumes when it closes. Dark remains the default theme.

Refreshing keeps the current Settings category and detail, Files folder and preview, Messages conversation, and mobile workspace panel. Settings also restores its scroll position. Repeated refreshes preserve the Back sequence; closed pages stay closed. A detail that no longer exists falls back to its list. Password fields, confirmation dialogs and generated connection codes are not restored.

**AI Tools** shows Claude, Codex, Antigravity and Copilot on one page, with one sharing switch per provider and the receiving computer shown above the switches. Setup and login commands are folded below. Local Admin opens the same page from a connected computer's details. Setup and sharing describe the computer the phone is logged into; computer controls operate on the selected workspace computer. Unsupported provider sharing and platform-specific controls stay disabled or carry their actual capability message. Password, logged-in devices, approval controls, login QR and device limit stay together in **Security & Devices**.

**Connection QR codes** use the same Local/Remote selector in Admin, setup and Settings. Local is selected first for devices on the same Wi-Fi. Enabling Internet access adds a Remote tab; it keeps the local URL and QR available. With Internet access disabled, only Local is shown. Scan, copy or open the selected link. Local codes update when the computer's network address changes. A remote failure does not disable local access; an explicitly disabled Wi-Fi listener stays disabled. A share QR opens the address and still requires the normal login. A login QR grants one login, expires at the displayed time and is cleared when Settings closes.

**Settings → Connected computers** manages your own computers and other people's, and shows which computer hosts the network. **AI Tools** turns sharing on or off per provider. The Admin page on `http://localhost:7778` continues to manage login devices, the security log, internet access, service and lockdown. Existing collaborator project copies remain available there for review and revocation during migration.

### Update Pocket Dev

`pocket-dev update` asks the npm registry for the newest version, shows `Version X is available, you have Y`, and installs it with `npm install -g @anisirji/pocket-dev@latest` after you say yes (`--yes` skips the question, `--check` only reports). If Pocket Dev runs as the background service it is restarted for you. A copy from a git checkout, `npm link` or `npx` is not touched. If npm answers `EACCES`, use the own-folder fix in the [beginner guide](INSTALL_BEGINNERS.md#eacces-permission-denied-on-mac-or-linux) and never `sudo`. The guided setup starts with the same check, so a fresh install is current before anything else.

Every six hours (a failed look-up is retried after one hour, and the Admin page asks again when its last look is over an hour old) Pocket Dev looks up the newest version on npm: one plain request, nothing about you or your computer. When a newer one exists:

- **On the phone** an update icon (an arrow in a circle with a warm dot) appears beside the Settings gear. Tapping it opens a sheet that shows `You have X → Y is available` and three numbered steps worded for your computer: open Pocket Dev Admin (the Dock tile on a Mac, the Desktop or Start menu shortcut on Windows, the app menu on Linux, or `pocket-dev admin`), tap **Update** and confirm, then wait a few seconds while the page reconnects by itself. It also gives the one-line alternative, `pocket-dev update` in a terminal on the computer. Every time you open Pocket Dev, and when you come back to the tab after more than ten minutes away, a notice says `Pocket Dev X is available` with **Details** and **Later**. **Later** hides it only until the page is opened again, so it keeps asking until you update. The phone has no install button: installing software is done on the computer.
- **On the Admin page** (this computer only) a banner stays at the top on every load, the tab title starts with `• Update available`, and the **Update** button installs it. It first shows exactly what will happen: `npm install -g @anisirji/pocket-dev@latest`, then a restart of the background service, so phone terminals and chats reconnect after a few seconds and nothing is deleted. The banner shows npm's last lines while it runs. If npm answers `EACCES` it shows the own-folder fix. A copy from a git checkout, `npm link` or `npx` has the button switched off with the reason. If Pocket Dev is not running as the background service, it says `Restart Pocket Dev to finish: pocket-dev start`. Only one update runs at a time.
- **In the terminal** `pocket-dev start` and `pocket-dev admin` print one line, `Pocket Dev X is available (you have Y)`, when the last look-up found one.
- **On the computer's desktop** a notification says `Pocket Dev X is available. Open Pocket Dev Admin and tap Update.` once when Pocket Dev starts with an update waiting, and then at most once every six hours, until the update is installed. It uses the system's own notifications (macOS `display notification`, never a dialog; a Windows toast through the built-in notification API; `notify-send` on Linux, and nothing if it is missing). Turn only this off with `pocket-dev config set updateNotify false`.

Turn all of it off with `pocket-dev config set updateCheck false` or `POCKET_DEV_NO_UPDATE_CHECK=1`; `updateNotify false` turns off only the desktop notification.

<a id="rooms-several-computers-one-phone"></a>

## AI Sharing and connected computers

<a id="connected-computers"></a>

Phones are listed separately as logged-in devices; they never join the network. A phone acts for the computer it is logged in to. Pocket Dev asks for your name once; other computers show it. Change it under **Connected Computers → ⋯ → Change display name**.

**Connect a nearby computer.** Open **Settings → Connected computers** (local Admin: **Devices & access → Connect or manage computers**). The **Nearby** tab lists computers on the same network that run Pocket Dev. Choose **Connect**; the other computer chooses **Accept**; both show the same 6-digit code, and both choose **Codes match**. Turn off **Discoverable on local network** to stop this computer appearing in other lists.

**Invite with a link.** Choose **Invite a computer**, then **Same Wi-Fi**, **Quick Link** (a temporary internet address, turned on only from local Admin on this computer) or **Custom domain**, and **Create invite**. Send the link with **Share link** or **Copy link**, or choose **Show QR**; the QR holds the same link. It works once, within 10 minutes. On the other computer choose **Join using an invite**, paste the link (or **Scan QR code**, or **Choose QR photo** on a plain Wi-Fi `http://` page), then **Accept invitation**. Opening the link in a browser shows **Open Pocket Dev**, which opens local Admin at **Join computer**; on a phone, copy the link and paste it into Pocket Dev.

**Two trust levels.** Every new connection starts restricted. Both computers ask "Is this your computer?". **My computer** takes effect only when both answer **Yes, it’s mine**; then each can use the other's files, terminals, conversations and every supported AI. **Someone else’s** computer can use only the AI you share with it, and run commands only if you turn on **AI terminal access** in its details; each of its commands then needs your approval in the chat. **Change to restricted access** ends full access in both directions.

**Share AI.** In **AI Tools**, turn on the switch for Claude or Codex to share it with every connected computer, including ones that connect later. On the receiving computer, the shared AI appears with its source computer's name in **New chat**, the chat's **Provider** menu, usage-limit **Continue with** buttons and **Workspace → AI provider**. The **Work on** switcher still chooses the project computer. The chat header shows **AI from**, **Working on** and whether the terminal is on. When both computers are yours, the AI can also use its own tools on the computer it comes from; every tool card names the computer it runs on.

**Network and connection.** One computer hosts the network. **⋯ → Manage network** offers **Transfer hosting**, **Leave network** and **End network for everyone**. A computer's **Connection** row shows how it is reached (**Local network**, **Quick Link** or **Custom domain**), with **Test connection**. Pocket Dev prefers a working local connection and follows address changes; when nothing works it shows **Connection interrupted** with **Retry now** and reconnects by itself.

Shared Claude and compatible Codex versions use the source’s existing login. Antigravity and Copilot work locally; sharing them is not available yet. Commands from shared AI run as the workspace computer's user with network access and are not sandboxed. The network host must stay online. Task boards, Room chats, message replication, assigned controllers and room-wide modes have been retired; existing local data and project copies are preserved. See [setup, compatibility, migration and verification](UNIFIED_CONNECTIONS.md).

## Use it away from home

Pocket Dev works on your Wi-Fi with none of this. Internet access adds a second address through a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) that `cloudflared` on the computer opens outward, so the router needs no port forwarding and the phone gets https. Only the computer itself can turn it on (Admin page, **Internet access**, or `pocket-dev internet`); a phone can only turn it off. Install the connector once (`brew install cloudflared` on macOS), then choose:

| Choice | Needs | What you get |
| --- | --- | --- |
| **Off** (default) | nothing | Wi-Fi only. |
| **Quick link** | `cloudflared` | A random `https://….trycloudflare.com` address that lasts until you turn it off or Pocket Dev restarts. No account. After a restart you turn it on again and get a new address; phones say so and offer to link again. Saved bookmarks to the old address stop working. |
| **My own domain** | `cloudflared`, a free Cloudflare account, a domain on Cloudflare DNS | A fixed `https://pocket.example.com` that stays. |

```sh
pocket-dev internet status          # show it
pocket-dev internet quick           # allow a Quick link, then Turn on in Admin
pbpaste | pocket-dev internet domain --hostname pocket.example.com --token-stdin
pocket-dev internet off
```

Link the phone while it is at home (the phone offers **Link this phone**), because each address has its own login cookie. Afterwards **Settings, Connection** shows both addresses with **Switch to local** and **Switch to remote**. Nothing switches by itself. The full steps (tunnel token, HTTPS, linking, Wi-Fi access off) are in [docs/REFERENCE.md](REFERENCE.md#internet-access-in-detail).

## Security model

- **Wi-Fi is plain http.** Anyone who can read the traffic on that network can see the cookie and terminal contents. Use a trusted network. Through the optional internet link the phone talks https to Cloudflare, which can read the traffic it relays.
- **A logged-in device has the full rights of your user:** shell, files, and your Claude, Codex and GitHub logins (limited by the credentials and permissions you configured).
- **Port 7777 listens on all interfaces** (`0.0.0.0`), or on the computer itself only with Wi-Fi access off. Forwarded ports listen on the LAN IP and have no password there. From the internet address, a port opens through its own Quick link behind the Pocket Dev login.
- **Protections:** hashed password (scrypt) and cookies, one-time QR keys only from the computer, a device limit, a `SameSite=Strict` HttpOnly cookie, the `x-pocket-dev` header and JSON content-type for every change, a WebSocket `Origin` check, a Git repository allowlist, path checks after symlink resolution, sandboxed previews, and typed Messages attachments (only PNG, JPEG, GIF, WebP, MP4, WebM, MOV, MP3, M4A, Ogg, WAV, PDF and plain text display; everything else downloads, with `nosniff` and a sandbox policy).
- **Admin page:** `127.0.0.1:7778`, with a Host allowlist that resists DNS rebinding. It has no password, so any local process can use it.
- **Connected computers:** a computer joins only with a single-use invitation (10 minutes, stored hashed), or after both owners accept a nearby request and compare a 6-digit code. New connections are restricted; full access needs a yes from both computers, and each shared provider and AI terminal access is a separate grant that the receiving computer controls. Every network request carries a secret per device, failed secrets are rate limited, and leaving or disconnecting closes open connections. Shared AI uses an end-to-end encrypted channel. The network host is a single point of failure for member-to-member work.
- **Not protected:** traffic sniffing on the LAN, forwarded ports, an unlocked logged-in phone, local processes on the computer, or a malicious program on it. The login throttles wrong passwords (10 per IP in 15 minutes, then a 15-minute lock).

Full table (cookies, CSRF, approval, block, lockdown, security log): [docs/REFERENCE.md](REFERENCE.md#collaborators-login-and-security).

## Commands

| Command | What it does |
| --- | --- |
| `pocket-dev start [--port N] [--admin-port N] [--no-open]` | Run the server in this terminal. The flags override `config.json` for this run. |
| `pocket-dev config list` | Show every setting and the file it is saved in. The password hash shows as `<set>`. |
| `pocket-dev config get <key>` | Show one setting. |
| `pocket-dev config set <key> <value>` | Change a setting. The value is checked first, and a bad value changes nothing. |
| `pocket-dev config unset <key>` | Go back to the default. |
| `pocket-dev config path` | Print the config file path. |
| `pocket-dev service install\|restart\|uninstall\|status\|logs` | Run it in the background and start at login (launchd on macOS, Task Scheduler on Windows, a systemd user unit on Linux), or manage that. |
| `pocket-dev service autostart on\|off\|status` | Start at login or not. |
| `pocket-dev update [--check] [--yes]` | Install the newest version from npm and restart the background service. |
| `pocket-dev doctor [--fix]`, `pocket-dev setup [--check]` | Check the installation and print the fix for each problem, or run the guided setup. |
| `pocket-dev internet status\|off\|quick` | Show internet access and the link's status, turn it off, or allow a Quick link. |
| `pocket-dev internet domain --hostname <host> --token-stdin` | Use your own domain through a Cloudflare tunnel. The token comes from stdin, or from a file with `--token-file <path>`, never as an argument. |
| `pocket-dev qr [--link <address>]`, `admin`, `connect`, `disconnect`, `awake` | Print a one-time login QR (for an internet address with `--link`), open the Admin page, turn phone access on or off, set Keep awake (`on\|plugged\|off\|status`). |
| `pocket-dev message [text] [--to NAME] [--file PATH]` | Send to Messages as this computer. Text comes from the argument or piped stdin. |
| `pocket-dev version`, `pocket-dev help` | Show the version, or the command list. |

## Configuration

`config.json` lives in `~/.pocket-dev/` (or `POCKET_DEV_STATE_DIR`, or exactly at `POCKET_DEV_CONFIG`; on Windows `%USERPROFILE%\.pocket-dev`). Edit it by hand or with `pocket-dev config`. `config set` accepts `port`, `adminPort`, `awake`, `requireApproval`, `approveFromDevices`, `maxDevices`, `chatIdleMinutes`, `batteryAlertPercent`, `temperatureAlertC`, `screenView`, `cameraView`, `cameraBackend`, `allowedHosts` (comma separated), `messagesReserveGB` and `greeting`. `port`, `adminPort` and `cameraBackend` apply after a restart; the rest apply right away. Change the password on the Admin page (`pocket-dev admin`). Pocket Dev rereads the file at use, so you can edit it while the server runs.

| Key | Default | Meaning |
| --- | --- | --- |
| `port` | `7777` | Phone port. `PORT` overrides it. |
| `passwordHash` | generated | scrypt hash of the password. |
| `password` | none | Plaintext password to migrate. Converted to `passwordHash` at start. |
| `maxDevices` | `2` | Device limit, 1 to 20. |
| `folders` | `[]` | Pinned folders (terminal picker and Files). |
| `recentFolders` | `[]` | Last 5 terminal folders. |
| `shortcuts` | `claude`, `codex`, `npm run dev`, `git status`, `git pull` | Shortcut commands. |
| `repoRoots` | `~/Desktop`, `~/Desktop/Projects`, `~` | Git scan roots. `POCKET_DEV_REPO_ROOTS` (colon-separated) overrides it. |
| `gitRepos` | saved by Git | Repositories opened by hand (**Open folder…**, or the Git graph button on a chat or terminal), newest first, at most 20. |
| `awake` | `plugged` | Keep awake mode: `off`, `plugged`, or `always`. |
| `allowedHosts` | `[]` | Additional hostnames accepted by the phone listener. |
| `greeting` | `personal` | The note at the end of setup. `plain` leaves out your first name, the system and the time of day. It is made on the computer and never sent. |
| `chatDefaults` | saved by Chat | Last safe tool, folder, model, mode, and effort choices. Bypass and Full access are never silently remembered. |
| `chatIdleMinutes` | `10` | Idle minutes before a chat engine stops. |
| `batteryAlertPercent` | `20` | Alert when the battery is at or below this percent and not charging, 5 to 90. |
| `temperatureAlertC` | `40` | Alert when the battery temperature reaches this many °C, 30 to 70. |
| `messagesReserveGB` | `5` | While less than this is free, Messages files over 50 MB wait. 0 to 1000. |
| `screenView` | `true` | Whether a logged-in phone may see the computer's screen. `false` refuses with 403. |
| `cameraView` | `true` | Whether a logged-in phone may start the computer's camera. `false` ends capture and refuses access. |
| `cameraBackend` | `browser` | Computer browser capture (no helper installation), or legacy `ffmpeg`. Changing this needs a restart. |
| `requireApproval` | `false` | New devices wait for approval on the computer. |
| `approveFromDevices` | `false` | A logged-in owner phone may approve or deny waiting logins. Only the computer turns it on. |
| `fileRoots` | home folder | Folders Files may show. |
| `fileUploadMax` | 2 GiB | Files upload limit in bytes over the internet. Wi-Fi uploads have no limit. |
| `fileZipMax` | 4 GiB | Zip limit in bytes, before compression. |
| `adminPort` | phone port + 1 (`7778`) | Admin page port. `POCKET_DEV_ADMIN_PORT` overrides it. |
| `access` | `{"connected": true, "keepOpen": true}` | Phone access and Keep connection open. |
| `network` | `{"wifi": true, "internet": {"kind": "off"}}` | Wi-Fi access and the kind of [internet access](#use-it-away-from-home): `off`, `quick`, or `domain` with a `hostname`. `wifi: false` applies after a restart and is refused while internet is off. |

Environment variables: `PORT`, `POCKET_DEV_CONFIG`, `POCKET_DEV_PASSWORD` (overrides the stored password and is printed at start), `POCKET_DEV_REPO_ROOTS`, `POCKET_DEV_STATE_DIR`, `POCKET_DEV_CHAT_DIR`, `POCKET_DEV_ADMIN_PORT`, `POCKET_DEV_NO_OPEN`, `POCKET_DEV_CLOUDFLARED`, and for Codex `POCKET_DEV_CODEX_SOCKET` and `POCKET_DEV_CODEX`. See [docs/REFERENCE.md](REFERENCE.md#environment-variables).

### Permissions it needs

Pocket Dev runs as your user. Privileged Mac power actions ask after an in-app confirmation. In a browser on the Mac itself, macOS asks in its own administrator prompt. From a phone or another computer nobody is at the Mac, so the confirm box asks for the Mac account password instead. The password goes with that one request to `sudo` for one fixed power command, and Pocket Dev never stores or logs it. On a Wi-Fi (HTTP) link the box warns that the password crosses the network unencrypted; the internet link is encrypted. Five wrong passwords lock password entry for 5 minutes.

| Permission | Needed for |
| --- | --- |
| Firewall: incoming connections for `node` | The phone can connect (only when the firewall is on). Windows: choose Private networks. |
| macOS Automation: control **System Events** | Normal shutdown, window names in Open apps. |
| macOS Accessibility | Window names in Open apps. |
| macOS Screen Recording | Screen view (without it the picture shows only the wallpaper). |
| macOS Full Disk Access (maybe) | Files, for protected folders. |
| Your `claude`, `codex`, and `gh` logins | Chat, terminals, Git. |
| macOS administrator approval: the native prompt on the Mac, or the Mac password typed on the phone | Lid-closed sleep changes, sleep while lid sleep is disabled, and force shutdown. Confirm inside Pocket Dev first; these controls keep you on the current page. The account must be an administrator. |

The Admin page has a **Permissions** panel that shows each of these. Details: [docs/REFERENCE.md](REFERENCE.md#permissions-it-needs).

## Troubleshooting

**The phone cannot open the address.** Check that the phone is on the same Wi-Fi (not mobile data, not a guest network that isolates devices), that the address is the computer's Wi-Fi address (`ipconfig getifaddr en0`, `ipconfig`, `hostname -I`), and that Pocket Dev is running (`pocket-dev start` shows the URL). Plain `localhost` only works on the computer itself. Some Android phones cannot open `.local` names: use the numeric address.

**Firewall.** Windows: when the prompt appeared you must choose **Private networks**. If you dismissed it, open Windows Defender Firewall, Allow an app, and allow Node.js on Private. macOS: allow incoming connections for `node`. Linux: allow TCP 7777 from your network.

**`pocket-dev doctor`.** Run it on the computer where Pocket Dev is installed. It prints a table of ticks and crosses (Node version, how Pocket Dev was installed, npm's global folder on PATH, the `pocket-dev` command, terminals, Git/Claude Code/Codex/GitHub CLI/cloudflared, the settings folder, port 7777, with a tick when this Pocket Dev holds it) with the exact next command for each cross. When Pocket Dev is running it also reminds you to restart it after installing a tool, because a running copy keeps the PATH it started with. It exits 0 when everything required works and 1 otherwise. `pocket-dev doctor --fix` repairs terminals after showing the command and asking `[Y/n]` (`--yes` skips the question); it never uses `sudo`.

**`pocket-dev` is not recognized / command not found.** You skipped `-g`, or the terminal was opened before the install. Open a new terminal and run `npm config get prefix` to see where npm puts global commands; that folder (or its `bin`) must be on your PATH. `pocket-dev doctor` shows that folder and the command that adds it; if the command itself is missing, run `npx -y @anisirji/pocket-dev doctor` instead.

**Terminals are not available on this computer.** `node-pty`, the part that runs shells, is an optional dependency: if npm cannot download or build it, the install still succeeds and Pocket Dev starts with everything except terminals. The phone's Terminal view then shows a card with the repair command. Run **`pocket-dev doctor --fix`** on the computer, then restart Pocket Dev. If the repair reports a missing compiler: macOS `xcode-select --install`; Windows Visual Studio Build Tools (C++ workload) and Python 3; Linux `sudo apt install build-essential python3`.

**Windows: ENOENT / TAR_ENTRY_ERROR / spawn cmd.exe ... node-pty.** npm lost files while unpacking (antivirus or a bad cache; installs from GitHub make it likelier). In PowerShell:

1. Remove the half-installed folder: `Remove-Item -Recurse -Force "$env:APPDATA\npm\node_modules\@anisirji"`
2. `npm cache clean --force`
3. Retry with the scoped name (not `anisirji/pocket-dev`, which installs from GitHub) and see the real error: `npm install -g @anisirji/pocket-dev --foreground-scripts`. A failing `node-pty` no longer fails the install.
   Then run `pocket-dev doctor --fix` to add the terminals back.
4. Pause real-time antivirus for the install, or add an exclusion for the npm folders (`%APPDATA%\npm` and `%LOCALAPPDATA%\npm-cache`).
5. If `node-pty` has to build, install Visual Studio Build Tools (C++ workload) and Python 3, then retry.
6. If it still fails, run it without installing: `npx -y @anisirji/pocket-dev start`.

**`node-pty` fails to build.** macOS: `xcode-select --install`. Windows: Visual Studio Build Tools with the C++ workload and Python 3. Linux: `build-essential` and Python 3. A prebuilt binary is used first when one exists.

**Port 7777 is in use.** `pocket-dev doctor` shows a tick when the program on it is this Pocket Dev, and then nothing is wrong: `pocket-dev start` says it already runs and prints the address and a QR code. Otherwise another program (or an older Pocket Dev) has it, and the doctor suggests a free port that is never 7778 (the Admin page). Use `pocket-dev start --port 7780`, or `pocket-dev config set port 7780` and restart. On macOS `pocket-dev service install --force` takes over the port from a stray copy.

**I forgot the password.** Run `pocket-dev admin` on the computer and set a new one under **Password** (no old password needed). Or start once with `POCKET_DEV_PASSWORD=<new>` (PowerShell: `$env:POCKET_DEV_PASSWORD='<new>'`), which overrides the stored one.

**Device limit.** `maxDevices` defaults to 2: a third password login is refused. Log an old device out on the Admin page (**Devices**), or raise it: `pocket-dev config set maxDevices 5`. A QR login evicts the least recently used device instead.

**Same Wi-Fi shows Not on Wi-Fi.** Another computer can never use `localhost` or `127.0.0.1`. Connect this computer to the network, or invite with **Quick Link** instead.

**Scan QR code says Camera unavailable.** Browsers allow live camera scanning only on HTTPS or `localhost`. On a Wi-Fi `http://` address, use **Choose QR photo**, or paste the invitation link. The photo is decoded in the browser.

**"Invitation already used" or "Invitation expired".** Each invitation works once, within 10 minutes. Ask for a new one.

**"Can’t connect".** The other computer may be off or on a different network. Try again, or ask for a **Quick Link** invitation. "Connected, but the other computer cannot reach this one yet" means this computer's firewall or network blocks the reply.

**"You’re already connected".** This computer is in a network with other computers. Choose **Keep current connections**, or **Leave and continue**. Joining never silently replaces existing connections.

**Nearby shows no computers.** Both computers must run Pocket Dev on the same network with **Discoverable on local network** on. macOS 15 and later ask for **Local Network** permission; Windows Firewall must allow UDP 5353 for Node.js. Invitation links work either way.

**The other computer cannot open my files.** Full access needs **Yes, it’s mine** on both computers. Open that computer's details and choose **Mark as my computer**; the other computer is asked again.

**Connection interrupted.** Pocket Dev keeps trying every route and reconnects by itself. **Retry now** tries at once; the **Connection** screen shows which routes work.

**Shared AI does not appear in Chat.** Check that both computers are online and that the source computer's **AI Tools** switch is on for this computer. Reopen the Provider menu or New chat to refresh. Only Claude and compatible Codex versions can be shared; Antigravity and Copilot stay local. Workspace marks a shared AI that was turned off as **Unavailable** rather than switching to another one.

**The Sleep button on Windows.** Do not use it remotely unless you know that PC wakes: it may hibernate, and nothing remote can wake it. This is true for any system: Pocket Dev cannot wake a computer.

**Screen view shows only the wallpaper (macOS).** Allow Screen Recording for the program that runs Pocket Dev (Terminal, VS Code, or `node` for the service). The Admin page's Permissions panel opens the right page.

## Limitations

- No passkeys yet. Internet access needs `cloudflared` and, for a fixed address, a Cloudflare account and a domain on Cloudflare DNS.
- Terminals and port forwards do not survive a computer restart.
- Old uploads in `~/.pocket-dev/uploads` are never deleted.
- Agent services such as Claude and Codex still need internet access on the computer.
- Pocket Dev cannot wake or power on any device, and the remote Sleep button can leave a device unreachable until someone presses its power button.
- Connected computers work over the Wi-Fi, a Quick Link or your own domain. Failover when the network host goes offline is not built, and a computer that is asleep or off is offline until it wakes. Sharing Antigravity and Copilot between computers is not available.
- Files over the internet connector are limited to 100 MB in Messages (a Cloudflare free-plan limit). On the internet address, Messages shows the limit under the message box and names any larger file before it uploads.
- Windows: main features tested on a real PC; temperature, lid control and window names are unavailable. Linux: written and partly tested, not run on a real machine. `pocket-dev service` uses launchd on macOS and the Task Scheduler on Windows (tested on a real PC), and systemd on Linux (not run on a real machine).
- Experimental: Antigravity and GitHub Copilot in Chat, tested by hand on macOS only. Upcoming, not built: passkeys and fingerprint login, an Android share target, failover when the network host goes offline. See [the roadmap](ROADMAP.md).

## Develop and test

From a clone of the repository:

```sh
npm install
npm start          # run in the foreground
npm test           # node --test test/*.test.mjs
```

The npm `postinstall` script only adds the Admin shortcut and never fails the install (`|| exit 0`); node-pty 1.1.0 ships its `spawn-helper` without the execute bit and `src/core/pty-loader.js` fixes that when it loads node-pty. The first start writes `~/.pocket-dev/config.json` (mode 0600) and prints the password once, a login QR and the URL. Other `npm run` scripts (`qr`, `admin`, `connect`, `disconnect`, `awake`, `lid`, `sleep`, `shutdown`, `service:*`, `autostart`) are listed in [docs/REFERENCE.md](REFERENCE.md#commands). To try a build as a package: `npm pack`, then `npm install -g ./anisirji-pocket-dev-*.tgz`; or `npm link` to use your working copy as `pocket-dev`.

The server code is in `src/`, one folder per area: `core` (config, paths, platform and service), `auth`, `chat`, `conversations` (history and take over), `terminals`, `workspace` (files and Git), `machine`, `network`, `rooms` and `setup`. The root `server.js` only loads `src/server.js`, because an installed service starts `<package folder>/server.js`. The phone and Admin pages are in `public/`. The service and power shell scripts are in `scripts/service/` and `scripts/power/`, and the Playwright checks are in `test/browser/`.

The suite starts disposable phone and Admin listeners, uses fixture folders, stubbed power commands and a stand-in for `cloudflared`, and exercises authentication, Host/Origin/CSRF checks, terminals, chat persistence, Files, devices, lockdown, the tunnel kinds, rooms and modes. It makes no model calls, opens no real tunnel, and does not install a service or quit user apps.

Before publishing, run `npm test`, `node scripts/render-feature-docs.mjs --check`, `node scripts/check-feature-docs.mjs`, `node test/browser/check-responsive.mjs` and `npm pack --dry-run`. The README, FEATURES, verification page, `llms.txt`, website page and in-app help are generated from `docs/feature-catalog.json`: change the catalogue and run `node scripts/render-feature-docs.mjs`, never edit those files by hand. Release notes are in `docs/RELEASE_<version>.md`.

<a id="device-screen"></a>

## Remote Screen & Control

**Settings → Computer controls → Screen** offers bounded image quality, supported Mac display selection and snapshot downloads. Optional Mac input requires Python 3, Screen Recording and Accessibility permission, plus one computer-wide approval in local Admin. That approval covers every authorized remote connection and survives service restarts. Admin can be closed afterwards. Each connection still needs an explicit Control request and fresh, scoped session credentials; inputs never replay after reconnecting. Admin → This computer → Permissions has switches for screen viewing, screen control, camera and microphone/audio. Turning one off stops affected active sessions and rejects new remote access. **Stop and revoke** clears the global control approval, including when the previous session has already ended. Turning off screen viewing also revokes input approval.

Prepare camera and microphone permission once in the existing Remote camera panel. Their browser permissions apply to the computer's localhost origin, rather than each phone login. Select persistent browser permission when offered. Pocket Dev does not add per-device prompts; the browser or OS can still ask again after its permissions are revoked or expire. Camera and microphone/audio switches are independent, and disabling either terminates affected WebRTC streams as well as relay access. Reenabling a feature does not revive old session credentials.

<a id="task-alerts"></a>

## Smart Notifications

Chats show confirmed task states: Working, Awaiting approval, Awaiting input, Completed or Interrupted. Task completion and input requests can show a short alert while Pocket is open. The same event is deduplicated across tabs, and reconnecting does not replay old alerts. Messages use the same alerts and retain their recipient permissions.

On Mac, Terminal → Shortcuts offers **Notify when finished · run in a new terminal**, off by default. Choose it before running a build or test shortcut. The command runs once in a separate supported Mac shell, and its confirmed exit produces one alert for the initiating login. Tapping opens that terminal and its output. Ordinary terminal activity stays quiet. A monitored terminal ends with its command; its exit code remains available in Terminals. Reconnecting never reruns the command. Monitoring is not restored after a Pocket Dev server restart; existing persistent terminal output remains available.

Open **Settings → Service & Updates → Notifications** to choose alerts, optional sounds, desktop update reminders, in-app update reminders and automatic update checks. Checking for updates is independent of reminding you about them. The local Admin page exposes the same preferences.

**Browser notifications** are a separate opt-in for the current browser and login. They require a supported browser in a secure context, normally HTTPS. On iPhone, open Pocket from a Home Screen installation. Pocket sends encrypted notifications through the browser vendor's push service, without a Pocket cloud account. The computer must remain awake, running and reachable; expired, offline or revoked sessions drop alerts rather than storing notification history. Wi-Fi HTTP pages keep live in-app alerts. Browser push across physical phones has not yet been validated.

## Follow

[YouTube](https://www.youtube.com/@afk_pocket_dev) · [Instagram](https://www.instagram.com/afk_pocket_dev) · [Ani on Instagram](https://www.instagram.com/hap.pyani) · [Rohit Kumar Das on LinkedIn](https://www.linkedin.com/in/rohit-kumar-das-583b28223)

## Licence

ISC. See [LICENSE](../LICENSE).
