# Access and permissions

Pocket Dev runs on your computer as the user who starts it. Some details below name macOS features; Windows and Linux use their own equivalents or report a feature as unavailable. An owner/Admin phone can use that user’s shell, files, configured Claude/Codex logins, and GitHub CLI permissions. Restricted collaborator sessions use a separate default-deny policy: Viewer sees only selected project files; Developer can edit a project copy and explicitly writable related-folder copies. Collaborators cannot use the host shell, owner AI, credentials, computer controls or other repositories. Legacy collaborator AI remains disabled. Connected computers start restricted. Computer access applies only when the owners of both computers answer "Yes, it's mine" for each other, each shared AI provider is a separate grant with workspace-side execution, and commands from someone else's shared AI need the separate AI terminal access switch and an approval per command; see [Connected computers](docs/UNIFIED_CONNECTIONS.md).

## Capabilities

- Terminals run commands as your user and can change or delete files you can access.
- Chat runs the installed Claude Code or Codex engine with your existing login. Approval and sandbox settings control what it can do.
- Git reads allowed repositories and can push, review, close, reopen, or merge pull requests when you request those actions.
- The owner folder browser lists directories the Mac user can access for Chat, Terminal and collaborator setup. Guest sessions cannot use it; selecting a folder does not itself grant access.
- Files reads configured roots, uploads and downloads files, renames entries, and moves them to the macOS Trash. It follows symlinks only inside the configured roots.
- Mac status reads CPU activity, memory availability, free storage and Pocket Dev response delay for owner devices. Monitoring does not close apps or restart the Mac.
- Open apps lists applications and can quit unprotected apps. Force quit can lose unsaved work.
- Power can keep the Mac awake, request sleep, or ask System Events to shut down.
- Port forwarding exposes a selected localhost service to the LAN. On the LAN, forwarded services have no Pocket Dev login. Opened from the internet address, a forwarded port gets its own Quick link behind a gate that needs a one-time key from a logged-in device (see docs/REFERENCE.md, Ports from outside the home network).

## Mac permissions and elevated commands

The Mac may ask for incoming network, Automation, Accessibility, or protected-folder access, depending on how you launch Pocket Dev and which features you use. Grant permissions to the application macOS identifies.

Lid-closed changes, sleep while lid sleep is off, and force shutdown ask for confirmation in Pocket Dev, then use the native macOS administrator prompt for one fixed command. Pocket Dev never sees or saves the administrator password. Terminal traffic still travels through the server, so use only a trusted network.

## Data stored locally

`room.json` retains the persistent computer ID and transport secrets and adds device signing keys. `connections.json` stores directional computer and provider grants, AI terminal access and any unanswered ownership questions; it contains no provider login credentials. Computer invitations are stored in `room.json` on the network host only as a hash of their secret, and expire after 10 minutes. `config.json` stores settings and a password hash. By default `~/.pocket-dev` stores hashed device records, a local secret, security logs, uploads, and chat history. `collaborators.json` stores grants and hashed guest sessions; `collaborator-workspaces` stores Developer project copies for owner review. Copies are retained after access changes/revocation and are never executed automatically. Invitation tokens live only in memory and expire within 10 minutes. Claude Code and Codex also maintain their own normal session files. These files are not part of the repository.

`POCKET_DEV_STATE_DIR` relocates authentication, security logs, Admin metadata, and chats; `POCKET_DEV_CHAT_DIR` can override chat storage separately. Terminal uploads remain under `~/.pocket-dev/uploads`.

Installing the optional background service writes a launchd agent and log under your Library folder on macOS, a Task Scheduler task on Windows, or a systemd user unit on Linux. A source update does not install or restart the service.

## Connection and login

The phone listener uses HTTP on the local network. Login uses a password or a one-time QR code. Devices can be revoked or blocked; optional approval requires the computer to approve new password logins. The Admin listener is loopback-only and rejects unexpected Host/Origin/proxy headers. Local processes remain trusted.

Lockdown revokes active and pending devices, cancels QR codes, closes forwards, and disconnects phone access. It can optionally close terminals or change the password. Only the computer itself can reconnect phone access.

For setup and all available controls, see [README.md](README.md) and the [guide](docs/GUIDE.md).
