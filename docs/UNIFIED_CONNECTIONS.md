# Connected computers and shared AI

Pocket Dev connects your computers, and other people's, into one network. Each connection has one of two trust levels: **My computer** or **Someone else's**. AI is shared with one switch per provider. The existing Chat, Terminal, Files, Git and Workspace interfaces stay in place. There is no cloud service and no account.

Open **Settings → Connected computers** on the phone, or **Devices & access → Connect or manage computers** in local Admin. Both open the same **Connected Computers** screen. A phone always acts for the computer it is logged in to; phones are logged-in devices and never join the network themselves.

## Your name

Pocket Dev asks for your name once, on new and upgraded installs. Other computers show it. Change it in **Connected Computers → ⋯ → Change display name**, from this computer's details (**Change name**), or with `pocket-dev config set displayName "Ani"`. Names are 1 to 40 characters.

Each computer also sends its system (for example "macOS 14" or "Windows 11"), its hostname and whether it is a laptop or a desktop. A name is a label. It never proves who owns a computer, and a matching name never grants anything.

## The main screen

The top line says whether this computer is **Not in a network**, **You host this network** or **<name> hosts this network**. Below it are two tabs:

- **Nearby** (the default) lists other computers on the same local network that run Pocket Dev. See [Nearby computers](#nearby-computers).
- **Connected** lists **My computers** (this one first) and **Other computers**. Each row shows the system and a status: **Full access**, **Waiting for approval**, **Asks to be trusted**, the AI shared in either direction (for example **Claude shared**), **Connected**, **Connection interrupted** or **Disconnected**. **Invite a computer** and **Join using an invite** are under the lists.

Questions that need an answer (a nearby request, "Is this your computer?") appear above the tabs. **⋯** opens **Change display name**, **Manage network**, **Leave network** and **Help & Permissions**.

## Invite a computer

An invitation is a link. It carries this network's addresses and a single-use secret. It works once and expires after 10 minutes. Any computer in the network can invite; a member asks its host to make the invitation.

1. Choose **Invite a computer**, then how the other computer reaches this one:
   - **Same Wi-Fi**: for a computer on this local network. Nothing goes over the internet. Shows **Not on Wi-Fi** when this computer has no local address.
   - **Quick Link**: for a computer anywhere, through a temporary Cloudflare address. It starts only when you choose **Enable Quick Link** in local Admin on this computer. A phone cannot turn it on; it is told to turn it on from Admin on that computer, or to use **Same Wi-Fi** instead.
   - **Custom domain**: for a computer anywhere, through your own Cloudflare tunnel. If none is set up, **Set up domain** opens Admin's Internet section (a phone is told to do this in Admin on that computer), or you can use Quick Link instead.
2. Choose **Create invite**. **Invite ready** shows the link and "Expires in 10 minutes · Single use".
3. Send it with **Share link** (the phone's or computer's share sheet; where there is none, WhatsApp, Telegram, Email or **Copy link**), **Copy link**, or **Show QR**. The QR holds the same link.
4. **Waiting for connection** counts down. **Share again** sends it again; **Cancel invitation** makes the link useless at once. When nobody accepts in time, **Create new invite** makes a fresh one.

When the other computer joins, the list shows it with the ownership question.

### Opening a link

Opening an invitation link in a browser shows a page on the inviting computer: "<name> invited you", **Open Pocket Dev** and **Copy invitation link**. **Open Pocket Dev** opens local Admin on your own computer (`http://localhost:7778`) at **Join computer**. On a phone, copy the link and paste it into Pocket Dev.

That page never logs anyone in and calls no API. The invitation travels after `#` in the link, which browsers never send to a server, so a chat app's link preview or a browser prefetch cannot use it up. Only the joining computer's Pocket Dev uses it, when you accept.

## Join using an invite

1. Choose **Join using an invite**, then paste the link under **Invitation link** and choose **Continue**. Or choose **Scan QR code** to use the camera, or **Choose QR photo** for a photo or screenshot of the QR.
2. **Join computer** shows who invited you and which computer joins ("Connecting from this computer"). A scanned QR shows **Computer found**. Choose **Accept invitation** (or **Connect**).
3. **Connecting…** takes a few seconds. Then both computers ask "Is this your computer?".

Live camera scanning needs HTTPS or `localhost`. On a plain Wi-Fi `http://` page the scan screen says **Camera unavailable** and offers **Choose QR photo** and **Paste invitation link**. QR photos are decoded in the browser. A logged-in phone scans or pastes on behalf of its computer.

When a join does not work:

| Screen | What it means |
| --- | --- |
| **Invitation already used** | Each invitation works once. Ask for a new one. |
| **Invitation expired** | Invitations last 10 minutes. Ask for a new one. |
| **Invitation not valid** | It may have been cancelled. Ask for a new one. |
| **Can’t connect** | The other computer may be off or on a different network. **Try again**, or use another link (for example a Quick Link one). |
| **You’re already connected** | This computer is in another network with other computers. **Keep current connections**, or **Leave and continue** to leave that network first. |

A failed join keeps this computer's existing connections. "Connected, but the other computer cannot reach this one yet" means the join worked but the reply path is blocked: check Wi-Fi and firewall access on this computer.

Which side joins: the computer with no other connections joins the one that has them. Existing connections are never replaced without asking. A link or connection line from an older version still works when pasted.

## Nearby computers

**Connected computers** opens on the **Nearby** tab. It lists other computers on the same local network that run Pocket Dev, with their name and system. Computers already in this computer's network are on the **Connected** tab instead. A phone sees the list of the computer it is logged in to; the phone does not search the network itself.

To connect:

1. Choose **Connect** next to the other computer, then **Connect** again to confirm.
2. The other computer shows "<name> wants to connect" with **Accept** and **Decline**.
3. After **Accept**, both computers show the same 6-digit code. Check that the codes match, then choose **Codes match** on both. Choose **Cancel** if they differ.
4. The computer with no other connections joins the one that has them. If neither has other connections, the computer that asked joins. If both have other connections, the computer that asks sees "You're already connected" before any request is sent, with **Keep current connections** and **Leave and continue**.
5. Both computers then ask "Is this your computer?", as after an invitation link.

A decline, a cancel, codes that differ, or a request left for two minutes stores nothing: no grant and no network membership. A computer holds at most five open requests, one per requesting computer.

When nothing is found, the tab says **No nearby computers found**, with **Search again**, **Invite using a link** and **Join using an invite**.

### What discovery broadcasts

Each computer advertises the DNS-SD service `_pocketdev._tcp` over multicast DNS (UDP port 5353 on the local network). The advertisement contains the computer's device ID, display name, system (for example `macos` and "macOS"), Pocket Dev's port and Wi-Fi address, and how many other computers are in its network. It contains no key, code or secret.

Being discovered grants nothing. Discovery only lists computers. A connection still needs the other owner's **Accept**, the same code on both screens, and both **Codes match** answers.

To stop advertising, turn off **Discoverable on local network** on the **Nearby** tab, or run `pocket-dev config set discoverable false`. Other computers drop this computer from their lists at once. This computer can still see the others. A computer whose Wi-Fi access is off never advertises.

### How the request is protected

- Every message between the two computers is signed with the sender's device key. The code is computed from both public keys and both random nonces, so a computer in the middle that substitutes a key produces different codes on the two screens. The requesting computer commits to its nonce before it sees the other nonce, so neither side can choose a nonce that steers the code.
- When both owners confirm, the host side creates a single-use invitation that is bound to the other computer's public key. The joining computer must sign with that key when it presents the invitation. An invitation overheard on the local network does not work for any other computer, and a refused attempt does not use it up.
- The join itself uses the same steps as an invitation link.

macOS 15 and later ask for **Local Network** permission the first time Pocket Dev uses multicast DNS. Windows Firewall rules for Node.js must allow UDP 5353 for discovery. When discovery cannot start, the **Nearby** tab shows "No nearby computers found" and invitation links still work. Neither case has been checked on a real device yet.

## Two trust levels

Every new connection starts restricted. After a join, both computers ask "Is this your computer?" with **Yes, it’s mine** and **Someone else’s**. Neither answer is preselected. The question stays in **Connected computers** and in that computer's details, across reloads and restarts, until it is answered or the computer leaves.

### My computer

**My computer** takes effect only when both computers answered **Yes, it’s mine** for each other. A computer that said yes first shows **Waiting for approval** (with **Continue with restricted access**); the other computer shows "Trust this computer?" with **Yes, it’s mine** and **Keep restricted**. Until both say yes, both stay restricted. When both have, the details show the **My computer** badge and "Full trusted access enabled."

With full access, each computer can use the other's files, terminals, conversations and computer controls (**Open computer**), and every supported AI installed there, with no sharing switches. Shared AI from a computer that is yours can run commands on this one, following each chat's permission mode. **Mark as my computer** (or **Ask again** while waiting) in a computer's details sends the request again. Either computer's **Change to restricted access** ends full access in both directions at once.

Trust never spreads: A trusting B and B trusting C gives A nothing on C.

### Someone else's computer

A restricted computer stays connected but cannot open this one. Its details have:

- **Share with <name>**: one switch per installed AI that can be shared. Its requests use your account on this computer.
- **Shared with you**: the AI that computer lets you use, with **Use** to open it in New chat.
- **AI terminal access**: off by default. See below.

### AI terminal access

**AI terminal access** decides whether shared AI from that computer may run commands on this one. Commands only ever run on the computer that uses the AI. The computer that shares its AI is never reached by them: for someone else's computer, the shared AI has no terminal or files there. Turning it on asks first ("Allow AI terminal access?" → **Allow with approval**), every time.

- Off: the shared AI gets no command tool at all. It keeps its file tools.
- On: every command needs your approval in the chat, even in Bypass. Commands run in the chat's project folder as your user account, with your environment and network access, and can change files outside the project.
- Turning it off, changing to restricted access or disconnecting stops that computer's running commands at once, with their whole process tree.

Commands are not sandboxed on any system. The UI never says they are.

## Share AI

In **Settings → AI Tools**, each provider has one switch. It shares that AI with every connected computer, including computers that connect later. It can be turned on before another computer connects. The switches in a computer's details share with that computer only. The source shows who it is sharing with; the receiver shows **AI you can use from other computers**. Both screens update while open. This computer's own details list what it shares, with a **Manage AI Tools** shortcut.

On the receiver, choose shared AI in the normal **New chat** choices, an existing chat’s **Provider** menu, usage-limit **Continue with** actions, or **Workspace → AI provider**. Workspace’s tool menu also offers shared AI chats. These lists refresh availability and show the source computer’s name. The project stays on the computer selected in **Work on**. Either computer can share and receive at the same time. If the selected source is revoked or offline, choose another provider; Workspace never silently substitutes a local AI.

Shared Claude and Codex sessions use the provider computer’s existing sign-in and normal engine environment. Pocket Dev does not add an API-key requirement, subscription check, billing system, or usage quota. Credentials stay on the provider computer.

## Chats that use another computer's AI

A chat that uses shared AI has two computers: the one the AI comes from, and the one you work on. The chat header shows **AI from <computer>**, **Working on <computer>**, **Terminal on** or **Terminal off**, and **Full access** when both computers are yours. It updates while the chat is open.

- **Restricted**: the AI has only workspace tools. They run on the computer you work on. The AI computer's own tools, MCP servers, hooks, plugins and skills are off.
- **Both computers are yours**: the AI also gets its own built-in tools, which run on the computer it comes from. Claude gets its normal tools; Codex keeps its own shell, approval and sandbox settings there. Workspace tools still run on the computer you work on.

Every tool card and approval card names the computer it runs on, for example "Runs on Laptop (macOS)". When something is refused, a card says what to change and where, for example "Turn on AI terminal access for Ani's Mac in Connected Computers on Studio." Pocket Dev never switches the AI or the working computer on its own.

Changes apply to open chats at once. When full access ends, the AI computer's own tools stop, the chat says so, and the next turn continues restricted in the same chat. When full access starts, the next turn has the built-in tools.

## Connection and reconnection

The **Connection** row in a computer's details shows how this computer reaches it now: **Local network**, **Quick Link**, **Custom domain** or **Interrupted**. It opens the **Connection** screen:

- **Current connection** and each route with **Available**, **Unavailable** or **Not enabled**.
- **Test connection** tries every route from this computer (computer to computer, not from the browser). It never turns a route on.
- Pocket Dev prefers a working local connection, then the internet routes, and remembers the last address that worked.

When no route works, the details and the Connection screen show **Connection interrupted** ("Trying to reconnect to <name>.") with each route's state and **Retry now**. It reconnects by itself as soon as any route works; you do not pair again. Identity, trust and sharing stay the same when the route changes.

Addresses follow changes. When a computer's Wi-Fi address changes, or its Quick Link restarts with a new address, it tells the network after the network has been quiet for 5 seconds. A member reached through the network host says so ("Reached through <host>, which hosts your network.").

## Network

The network connects computers. One computer hosts it. **⋯ → Manage network** shows who hosts it and how many computers are in it.

- **Leave network** asks first. This computer's network access and shared AI sessions stop; files and chats stay on it.
- A host with other computers chooses **Transfer hosting** first: pick the **Next host** among online computers, then **Transfer and leave**.
- **End network for everyone** (host only) asks first, disconnects every computer and stops shared AI sessions.
- A confirmation from an old screen cannot leave a different network.

**Disconnect** in a computer's details removes its access and shared AI and stops its active shared operations. **Reconnect** connects it again with no access; the old access does not come back.

## Access and execution

Computer access needs a yes from both computers. Each computer stores only its own answer and reads the other's answer from the network, so an announcement can only narrow access, never grant it. Provider access is a separate, directional grant: sharing Claude grants neither Codex nor general computer access. A mutually trusted computer gets every installed and supported AI without per-provider switches. Trust in one computer never propagates to its other connections. The AI Tools switch saves provider enablement and AI grants for all connected computers together, and remembers this choice for later connections. Existing individual grants are not automatically converted into this default. The legacy provider-wide stop remains supported by the API; sharing with one recipient after such a stop does not restore other recipients’ old grants.

Each conversation records its AI source and its workspace separately. The source runs its own agent process. In a restricted session its local file and command tools are off; in a session between two computers that are both yours, its built-in tools run on the source. The provider computer decides this from its own trust answers on every message, and the workspace computer ends the built-in tools as soon as its own answer changes. Workspace requests return through an authenticated, encrypted channel to the workspace computer. The network host can relay that channel without reading its content.

Workspace file tools check project boundaries and links. Writes and folder creation follow the chat’s permission mode and approvals. Plan mode prevents mutations; Accept edits approves file edits; Never ask rejects unapproved mutations; explicitly selected Bypass skips approval cards while retaining workspace boundaries.

Commands (`run_command`) depend on the AI source computer. From someone else's computer, the workspace computer's **AI terminal access** switch in that computer's details decides (off by default, confirmed when turned on). When it is off, the shared AI is not offered `run_command`, and the workspace refuses the tool even if an older or altered source asks for it. When it is on, every command needs an approval card, even in Bypass: **Allow once**, **Allow this exact command in this chat** or **Deny**. Never ask denies commands that were not already allowed for this chat. An allowed command is tied to the AI source computer and to the permission it was given under: turning the switch off and on, or a change of trust, asks again. Lowering trust stops a command that ran without a card, even when the switch is on. From my computer, commands follow the chat's permission mode, so Bypass runs them without a card. The card names the computer, workspace, shell and AI source, and says that the command runs as the user account with network access and can change files outside the project. Questions use the existing chat cards. Concurrent conversations cannot acquire overlapping project folders; use separate Git worktrees for simultaneous writers.

Turning off provider sharing, removing a recipient’s grant, or disconnecting a computer stops the affected sessions. Turning AI terminal access off, changing to restricted access or disconnecting also stops running commands from that computer at once, with their whole process tree. Reconnect restores connectivity without restoring grants revoked on this computer. Source interruption or a network failure stops the current operation; commands are not automatically replayed. Switching sources waits for the current operation to end and carries the conversation forward through the existing handoff mechanism.

Relevant project content goes to the source computer and the AI service. The source computer’s administrator can inspect that processing. A restricted connection prevents general device access; it does not conceal processing from the source administrator.

## Compatibility in this implementation

| Capability | Status |
| --- | --- |
| My computers and other people's computers in the same network | Implemented |
| Existing sign-in for shared Claude | Implemented; no API-key gate |
| Independent, simultaneous Claude sessions | Implemented |
| Remote file reads, writes, directory creation and questions | Implemented |
| Remote command execution | Runs as the workspace user with its real environment and network, after AI terminal access or mutual trust. macOS and Linux use `/bin/sh` in its own process group; Windows uses PowerShell inside a Job Object. Stopping ends the whole process tree. |
| The AI computer's own tools in a shared chat | Only when both computers are yours. Claude's built-in tools and Codex's own shell run on the AI computer. |
| Local Codex, Antigravity and Copilot | Preserved |
| Remote Codex | Implemented for servers that confirm environment-free threads and no inherited MCP tools; native checks passed with Codex 0.169 on macOS and 0.167.1 on Windows |
| Remote Antigravity and Copilot | Unavailable until adapters can enforce execution on the requesting workspace |
| Provider and source switching | Implemented through the existing provider selector and handoff |
| Images and text attachments | Sent through the encrypted session; text attachments are limited to 256 KB each |
| Internet routes | Quick Link and custom domain invitations; a working local route is preferred. Routes never change trust. |
| Connectivity after the network host goes offline | Existing host dependency remains; affected sessions stop |

Remote commands are not sandboxed on any system. They run in the project folder as the workspace computer's user, with that user's home folder, environment and network, minus Pocket Dev's own settings (`POCKET_DEV_*`, `PORT`, `LABEL`). Output streams into the chat's tool card while the command runs, keeping the last 256 KB and the exit code. A command stops after 20 minutes. Each turn tells the AI the workspace computer's name, OS, folder and shell, and whether commands are available, so a shared provider does not use its source computer’s temporary folder. Local terminals and local AI engines retain their existing behavior.

Personal Codex chats can explicitly enable a separate browser through the optional Playwright MCP integration. This per-chat setting is excluded from shared-provider capabilities. Shared Codex still starts with environment-free threads and inherited MCP servers disabled; authorizing shared AI does not authorize browser access on the source computer. [Personal browser setup](AI_SETUP.md#browser-automation-in-personal-codex-chats) describes the local option.

### Known limits

- A command a program deliberately detaches from its process tree (for example with `nohup` and `setsid`, or a Windows process that breaks out of its job) can keep running after Stop.
- The network host is a single point of failure. A member and a host that both change address with no internet route cannot find each other again on their own.
- **Open Pocket Dev** on the invitation page assumes local Admin on port 7778. On another port, copy the link and paste it.
- A phone cannot know its own computer's address, so phones copy the link and paste it into Pocket Dev.

## Upgrade behavior

The persistent computer ID is retained. Device signing keys and `connections.json` are added in the local state directory. Old blanket Room grants are revoked without deleting their project copies. Start the updated version on both computers, then mark each computer as yours again from its details. Computers connected before the update show "Computers connected before this update need to be marked again."

Local chats, messages, uploads and collaborator project copies remain on disk. Room task boards, Room chat mirrors, message replication, assigned controllers and room-wide modes are retired. Retired collaboration API routes return HTTP 410. Existing downloaded message attachments remain readable; an uncached archived attachment must be opened on its original computer.

The Admin page shows legacy project access only when old grants or copies exist, with review and revocation controls. Compatibility code for existing standalone collaborator invitations remains during migration; new computer connections use the unified grant system.

## Verification

The Connected Computers redesign (display name, invitation links, nearby discovery, two trust levels, AI terminal access, routes and reconnection, and the AI computer's own tools in shared chats) is covered by unit tests with real disposable servers on one Mac, including three-server networks, and by Chrome checks of every screen at 390 px dark and 1280 px light. Real-device runs between a Mac and a Windows PC through Quick Link, and the device checks listed in [CONNECTED_COMPUTERS_CHECKLIST.md](CONNECTED_COMPUTERS_CHECKLIST.md), have not been done yet.

The earlier validation below covers the connection system before the redesign.

Release validation runs the complete macOS test suite and a native Windows suite covering pairing, directional permissions, encryption, workspace operations, Codex isolation, launchers and the external updater. GitHub Actions repeats these checks. The test runner limits parallel test files to four to avoid exhausting local agent-process startup resources.

Chrome checks cover 14 phone, landscape, tablet and desktop sizes, keyboard resizing, provider/model switching, connection Settings, project editing, terminals, and both camera transports. The connection screen is checked at 390 px and 1280 px. Browser checks accept `PLAYWRIGHT_MODULE` and `CHROME_PATH`.

Separate builds were tested on a physical Mac and Windows 11 PC over Wi-Fi. Validation covered pairing, AI-only denial of computer access, discovery, encrypted SDK workspace reads, approved Windows file writes, simultaneous sessions in separate Windows projects, revocation while approval was pending, personal-computer forwarding in both directions, and reconnect without restoring revoked permissions. Real signed-in Codex model calls from both computers read the other computer's test workspace. Model requests used temporary test projects.

A live Windows Claude request reached the signed-in provider and correctly reported its weekly account limit. Successful Claude model generation could not be checked while that limit was active; its workspace tool and approval flows were verified through the real Agent SDK with a fixture CLI.

The native Codex check (`node test/native/check-remote-codex.mjs`) also created a thread with no execution environments and verified that an inherited MCP process did not start. That preflight used an isolated temporary home, no login, and no model prompt. The adapter refuses incompatible servers before sending a prompt. The protocol contract can be inspected through `codex app-server generate-json-schema --experimental`; see also the [Codex app-server reference](https://developers.openai.com/codex/app-server).

Live validation found and fixed a Windows npm batch-launch failure and a WebSocket startup race when the upgrade and first encrypted message arrive in one packet. Regression tests cover both. Remote Antigravity and Copilot remain unavailable as described above. Linux runtime and a public-internet connection between physical computers were not tested for this release.
