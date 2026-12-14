# Pocket Dev 3.1.0

Released 14 December 2026. Owner hand checks still open are listed under [Tested](#tested).

3.1.0 rebuilds **Connected Computers** around one name, one invitation, two trust levels and one place to manage everything. It adds nearby discovery, invitation links that work across networks, a switch for AI terminal access, automatic reconnection, and lets a shared AI use its own tools when both computers are yours. It adds no cloud service and no account.

```sh
npm install -g @anisirji/pocket-dev
pocket-dev start
```

Already installed? Run `pocket-dev update`, or use **Update** in local Admin. Your settings, logins and chats are kept. Computers connected before the update stay connected but restricted: mark each one as yours again.

## Highlights

- **Find computers nearby.** Computers on the same network that run Pocket Dev appear on the **Nearby** tab. Choose **Connect**, the other owner accepts, and you both check the same 6-digit code.

  [Nearby on desktop](media/v3.1/nearby/01-nearby-1280-light.png) · [Nearby on phone](media/v3.1/nearby/01-nearby-390-dark.png) · [Discovery controls](FEATURES.md#nearby-screens). These screenshots use sample computers on disposable test servers.
- **Invite with a link.** One single-use link replaces the QR and code exchange. It works on the same Wi-Fi, through a Quick Link from anywhere, or through your own domain. A QR, when you want one, holds the same link.
- **Two trust levels.** **My computer** needs a yes from both computers. **Someone else’s** computer gets only the AI you share with it.
- **AI terminal access.** A separate switch decides whether someone else’s shared AI may run commands on your computer. Each command needs your approval. Commands run only on the computer using the AI, never on the computer sharing it.
- **Stays connected.** Pocket Dev prefers the local network, follows address changes, and reconnects by itself.
- **Your AI, your tools.** When both computers are yours, a shared AI can also use its own tools on the computer it comes from. Every tool card says which computer it runs on.

## Changes since 3.0.3

### Your name

- Pocket Dev asks for your name once, on new and upgraded installs (in the browser and in `pocket-dev setup`). Other computers show it.
- Change it in **Connected Computers → ⋯ → Change display name**, from Admin, or with `pocket-dev config set displayName`.
- Each computer also shares its system, hostname and whether it is a laptop or desktop. The machine switcher uses these to tell computers with the same name apart.
- A name is a label. It never proves who owns a computer.

### Connected Computers screen

- One screen in Settings, on the phone and in local Admin, with a **Nearby** tab and a **Connected** tab. **Connected** lists **My computers** and **Other computers**, each with its system and status.
- Each computer has a details page: what it can use, what you share with it, its connection, and **Mark as my computer**, **Change to restricted access** and **Disconnect**.
- **⋯** opens **Change display name**, **Manage network**, **Leave network** and **Help & Permissions**. Small (i) buttons explain each setting in place.
- "Room" is now "network". **Manage network** offers **Transfer hosting**, **Leave network** and **End network for everyone**, each confirmed first.
- **Disconnect** removes a computer's access and shared AI. **Reconnect** brings the connection back without the old access.

### Nearby computers

- Pocket Dev advertises itself on the local network (mDNS, `_pocketdev._tcp`) with its name, system and port, and nothing secret.
- **Connect**, then **Accept** on the other computer, then **Codes match** on both when the 6-digit codes agree. A decline, a cancel, a code that differs or a request left for two minutes stores nothing.
- **Discoverable on local network** turns advertising off. Being seen grants nothing.

### Invitations

- **Invite a computer** offers **Same Wi-Fi**, **Quick Link** and **Custom domain**. Quick Link starts only when you choose **Enable Quick Link** in local Admin on that computer; a phone is told where to turn it on.
- **Share link** uses the share sheet, or WhatsApp, Telegram, Email and **Copy link** where there is none. **Show QR** shows the same link. A countdown waits for the other computer, and **Cancel invitation** stops the link at once.
- An invitation works once, within 10 minutes. Only a hash of its secret is stored.
- Opening the link in a browser shows who invited you, **Open Pocket Dev** (local Admin on your computer) and **Copy invitation link**. That page never logs anyone in, and a chat app's link preview cannot use the invitation up.
- **Join using an invite** takes a pasted link, a scanned QR or a QR photo. There are no address, port or code fields any more. Links and connection lines from older versions still work.
- Clear screens for **Invitation already used**, **Invitation expired**, **Invitation not valid**, **Can’t connect** and **You’re already connected**. A failed join keeps your existing connections.

### Trust and terminal access

- Every new connection starts restricted. Both computers ask "Is this your computer?", and **My computer** applies only when both answer **Yes, it’s mine**. The computer that said yes first shows **Waiting for approval**; the other is asked "Trust this computer?".
- **Change to restricted access** on either computer ends full access in both directions. Trust never spreads to a third computer.
- **AI terminal access** is off by default and asks before it turns on. Off, someone else’s shared AI gets no command tool. On, each command needs your approval in the chat, even in Bypass.
- Shared AI commands now run as your user account with network access on macOS, Linux and Windows. The old macOS and Linux no-network sandbox is gone, so all three systems follow one rule.
- Turning the switch off, lowering trust or disconnecting stops running commands at once, with their whole process tree.

### Sharing AI

- The AI Tools switch shares a provider with every connected computer, including computers that connect later.
- A computer's details have a sharing switch for each AI, for that computer only, and list the AI it shares with you, with **Use**.

### Chat and Workspace

- A chat that uses shared AI shows **AI from**, **Working on**, **Terminal on** or **Terminal off**, and **Full access**. It updates while the chat is open.
- When both computers are yours, the AI also gets its own built-in tools, which run on the computer it comes from. Restricted chats keep them off.
- Every tool card and approval card names the computer it runs on, for example "Runs on Laptop (macOS)".
- When something is refused, a card says what to change and where, for example "Turn on AI terminal access for Ani's Mac in Connected Computers on Studio."
- Shared AI commands also run on a Windows workspace, in PowerShell.

### Connection and reconnection

- A computer's **Connection** screen shows how it is reached (**Local network**, **Quick Link** or **Custom domain**), each route's state, and **Test connection**.
- Pocket Dev prefers a working local connection, then the internet routes.
- When a computer's Wi-Fi address changes or its Quick Link restarts with a new address, the other computers learn the new one. You do not pair again.
- When nothing works, **Connection interrupted** shows with **Retry now**, and Pocket Dev reconnects by itself.
- A clock difference of more than a minute between two computers is now explained instead of being counted as a wrong secret.

### Admin and help

- Local Admin opens the same Connected Computers screen. An invitation link opened on the computer lands on **Join computer**.
- Help & Permissions, the in-app guides, the README and the feature pages describe the new screens.

### Fixes

- **Admin shortcut said "not running" while Pocket Dev was running.** The Dock, Start menu or app-menu shortcut remembered the folder Pocket Dev was installed in. When that folder went away (a Node version switch, or a trial install into a temporary folder), every click said Pocket Dev was not running. The shortcut now finds `pocket-dev` on the usual paths. If it finds none, it says the install moved and to run `pocket-dev admin pin`. An install into a temporary folder no longer adds a shortcut. Already affected? Run `pocket-dev admin pin` once.

### Windows

- **Connecting by name.** A computer's own `<hostname>.local` name is accepted on Windows (it was refused with 421), and the server listens on IPv4 and IPv6, so a Mac's `.local` name that resolves only to IPv6 connects.
- **Shared AI commands on Windows no longer fail at random.** Microsoft Defender blocked the long `-EncodedCommand` PowerShell launch as a heuristic match (`spawn EPERM`); the script now goes through a private file.
- **Copilot starts on Windows.** npm installs it as a `.cmd` shim, which Node cannot start without a shell; Pocket Dev now runs the script behind it.
- **Claude accounts work on Windows.** Account status and sign-in failed to start Claude, so every account read as signed out and the switch to the next account never happened.
- **The AI computer no longer crashes** on Windows when a shared session ends (its temporary folder was still in use).
- **Forwarding between computers** uses a fresh connection for each request, so a reused connection closing at the wrong moment no longer ends in `502 ECONNRESET`.
- **`pocket-dev doctor` no longer hangs** at exit on Windows, and `pocket-dev internet` no longer reports "not running" while Windows reads the Admin state slowly.

## Known limits

- **macOS 15 Local Network permission** for nearby discovery has not been seen on a real Mac; this Mac runs macOS 14.
- **Windows Firewall and UDP 5353:** verified on one Windows 10 PC with its existing Node.js firewall rule, which found and was found by a Mac on the same Wi-Fi. A fresh rule on another PC is not verified.
- **Approved commands run as you.** They have your files, environment and network, and can change files outside the project. They are not sandboxed.
- **A deliberately detached process can escape Stop**, for example one started with `nohup` and `setsid`, or a Windows process that leaves its job.
- **Not yet tested on a real device:** real Mac-to-Windows shared AI runs through Quick Link. (The Windows process-tree stop is covered by the automated suite on a real Windows PC.) The steps are in [CONNECTED_COMPUTERS_CHECKLIST.md](CONNECTED_COMPUTERS_CHECKLIST.md).
- The network host is still a single point of failure. A member and a host that both change address with no internet route cannot find each other again on their own.
- **Open Pocket Dev** on the invitation page assumes local Admin on port 7778. A phone copies the link and pastes it instead.

## Tested

Automated checks on macOS with real disposable servers, including three-computer networks: display name sync, invitations (a page view or link preview does not use one up, replay, expiry, a failed join keeping connections), nearby discovery over loopback mDNS with declined and mismatched requests, one-sided and mutual trust, forged tool lists refused, revocation killing a running command's process tree, address changes and LAN-to-internet fallback, and built-in tools in personal sessions with forged requests refused. Chrome checks walk every Connected Computers screen, the routes screens and the personal-session cards at 390 px dark and 1280 px light.

Before release, on 14 December 2026 (commit `c898e28`):

- Full automated suite on a physical Mac (macOS 14.5, arm64): 1094 tests, 1090 pass, 0 fail, 4 skipped.
- Full automated suite on a physical Windows 10 PC: 1094 tests, 1042 pass, 0 fail, 52 skipped (each skip states the macOS or Linux tool it needs).
- Live, between that Mac and that PC on the same Wi-Fi, with fresh disposable servers: each found the other on **Nearby**; **Connect** on the PC, **Accept** on the Mac, the same 6-digit code on both, **Codes match** on both, and each then listed the other as connected and online (15/15 checks).
- Installed on both computers: each lists the other on **Nearby**, and the existing connection stayed online after the update.

Still open: the checks in [CONNECTED_COMPUTERS_CHECKLIST.md](CONNECTED_COMPUTERS_CHECKLIST.md), including Mac to Windows through Quick Link, Windows to Windows, Linux, iPhone and Android link handling, two different Wi-Fi networks and a custom HTTPS domain.

One new dependency: `multicast-dns` (three small packages) for nearby discovery. No new service.
