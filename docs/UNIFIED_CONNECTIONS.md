# Connected computers and shared AI

Pocket Dev uses one computer network for personal computers and AI-only connections. The existing Chat, Terminal, Files, Git and Workspace interfaces stay in place.

## Connect and share

1. Open **Settings → Connected computers → Connect another computer**. On local **Pocket Dev Admin**, use **Devices & access → Connect or manage computers**.
2. Choose **Show QR** on one computer and **Scan QR** on the other. An already logged-in phone can scan on behalf of the computer whose Settings it has open. **Choose QR photo** accepts a photo or screenshot when the browser cannot use its camera, including Wi-Fi HTTP pages. Manual connection details remain under **Enter connection details instead**. It takes the 8-character code, shown as ABCD EFGH, and the other computer's Wi-Fi address and port. **Use a web address instead** accepts an internet address such as a Quick link; typing a letter or pasting a web address switches automatically. Pasting the whole connection line fills every field. Codes expire after ten minutes and work once.
3. Every new pairing starts restricted. After the other computer joins, both computers ask "Is this your computer?". The question stays in **Connected computers** and in that computer's details, across reloads and restarts, until it is answered or the computer leaves.
4. **My computer** takes effect only when both computers answered **Yes, it's mine** for each other. Then each can use the other's files, terminals, conversations and every supported AI. A computer that said yes first shows **Waiting for approval**; the other computer shows "Trust this computer?" with **Yes, it's mine** and **Keep restricted**. Until both say yes, both stay restricted. Either computer's **Change to restricted access** ends full access in both directions at once. **Mark as my computer** in a computer's details sends the request again. Trust never spreads: A trusting B and B trusting C gives A nothing on C.
5. In **Settings → AI Tools**, use the Claude or Codex switch on the single sharing page. This switch shares the provider with every connected computer, including computers that connect later, without toggling it again. It can be enabled before another computer connects. The source shows who it is sharing with; the receiver shows **AI you can use from other computers**. Both screens update while open. **Connected computers** shows the same sharing status with a **Manage AI Tools** shortcut.
6. On the receiver, choose shared AI in the normal **New chat** choices, an existing chat’s **Provider** menu, usage-limit **Continue with** actions, or **Workspace → AI provider**. Workspace’s tool menu also offers shared AI chats. These lists refresh availability and show the source computer’s name. You can also select an available AI in Settings to open New chat with that source selected. The project remains on the computer selected in **Work on**. Either computer can share and receive at the same time. If the selected source is revoked or offline, choose another provider; Workspace never silently substitutes a local AI.

## Nearby computers

**Connected computers** opens on the **Nearby** tab. It lists other computers on the same local network that run Pocket Dev, with their name and system. Computers already in this computer's network are on the **Connected** tab instead. A phone sees the list of the computer it is logged in to; the phone does not search the network itself.

To connect:

1. Choose **Connect** next to the other computer, then **Connect** again to confirm.
2. The other computer shows "<name> wants to connect" with **Accept** and **Decline**.
3. After **Accept**, both computers show the same 6-digit code. Check that the codes match, then choose **Codes match** on both. Choose **Cancel** if they differ.
4. The computer with no other connections joins the one that has them. If neither has other connections, the computer that asked joins. If both have other connections, the computer that asks sees "You're already connected" before any request is sent, with **Keep current connections** and **Leave and continue**.
5. Both computers then ask "Is this your computer?", as after an invitation link.

A decline, a cancel, codes that differ, or a request left for two minutes stores nothing: no grant and no network membership. A computer holds at most five open requests, one per requesting computer.

### What discovery broadcasts

Each computer advertises the DNS-SD service `_pocketdev._tcp` over multicast DNS (UDP port 5353 on the local network). The advertisement contains the computer's device ID, display name, system (for example `macos` and "macOS"), Pocket Dev's port and Wi-Fi address, and how many other computers are in its network. It contains no key, code or secret.

Being discovered grants nothing. Discovery only lists computers. A connection still needs the other owner's **Accept**, the same code on both screens, and both **Codes match** answers.

To stop advertising, turn off **Discoverable on local network** on the **Nearby** tab, or run `pocket-dev config set discoverable false`. Other computers drop this computer from their lists at once. This computer can still see the others. A computer whose Wi-Fi access is off never advertises.

### How the request is protected

- Every message between the two computers is signed with the sender's device key. The code is computed from both public keys and both random nonces, so a computer in the middle that substitutes a key produces different codes on the two screens. The requesting computer commits to its nonce before it sees the other nonce, so neither side can choose a nonce that steers the code.
- When both owners confirm, the host side creates a single-use invitation that is bound to the other computer's public key. The joining computer must sign with that key when it presents the invitation. An invitation overheard on the local network does not work for any other computer, and a refused attempt does not use it up.
- The join itself uses the same steps as an invitation link.

macOS 15 and later ask for **Local Network** permission the first time Pocket Dev uses multicast DNS. Windows Firewall rules for Node.js must allow UDP 5353 for discovery. When discovery cannot start, the **Nearby** tab shows "No nearby computers found" and invitation links still work.

## Rooms

A room connects computers. Phones are logged-in devices and never join a room. **Connected computers** shows the current state: **Not in a room**, **You host this room** or **You joined this room**.

- **Create room** starts a room on this computer. **Show QR** also creates one when needed and updates the status at once.
- **Join another room** scans or enters another computer's QR. If this computer already has connections, it shows the current room and **Leave room and continue** before scanning; existing connections are never silently replaced.
- **Leave room** asks for confirmation. A host can **Transfer and leave**, choosing an online member as the **Next room host**, or **End room** for everyone. Ending asks for confirmation and refuses new joins while the room closes.
- A confirmation from an old screen cannot leave a different room: if the room changed, Pocket Dev asks you to review it again.
- Scanning this computer's own QR is refused with "This QR belongs to this computer. Show the QR on the other computer and scan that one."

## Good to know

Showing a QR on both computers does not block pairing: a computer with no other connections can still scan and join. A failed code leaves its previous state intact. Computers with existing peers keep those connections; show the QR on the network host and scan it from the new computer. Joining separate populated networks is not an automatic merge. A phone login QR and a computer-pairing QR serve different purposes.

Shared Claude and Codex sessions use the provider computer’s existing sign-in and normal engine environment. Pocket Dev does not add an API-key requirement, subscription check, billing system, or usage quota. Credentials stay on the provider computer.

## Access and execution

Computer access needs a yes from both computers. Each computer stores only its own answer and reads the other's answer from the network, so an announcement can only narrow access, never grant it. Provider access is a separate, directional grant: sharing Claude grants neither Codex nor general computer access. A mutually trusted computer gets every installed and supported AI without per-provider switches. Trust in one computer never propagates to its other connections. The AI Tools switch saves provider enablement and AI grants for all connected computers together, and remembers this choice for later connections. Existing individual grants are not automatically converted into this default. The legacy provider-wide stop remains supported by the API; sharing with one recipient after such a stop does not restore other recipients’ old grants.

Each conversation records its AI source and its workspace separately. The source runs an independent agent process with its local file and command tools disabled. Its workspace requests return through an authenticated, encrypted channel to the workspace computer. A Room host can relay that channel without reading its content.

Workspace file tools check project boundaries and links. Writes and folder creation follow the chat’s permission mode and approvals. Plan mode prevents mutations; Accept edits approves file edits; Never ask rejects unapproved mutations; explicitly selected Bypass skips approval cards while retaining workspace boundaries.

Commands (`run_command`) depend on the AI source computer. From someone else's computer, the workspace computer's **AI terminal access** switch in that computer's details decides (off by default, confirmed when turned on). When it is off, the shared AI is not offered `run_command`, and the workspace refuses the tool even if an older or altered source asks for it. When it is on, every command needs an approval card, even in Bypass: **Allow once**, **Allow this exact command in this chat** or **Deny**. Never ask denies commands that were not already allowed for this chat. An allowed command is tied to the AI source computer and to the permission it was given under: turning the switch off and on, or a change of trust, asks again. Lowering trust stops a command that ran without a card, even when the switch is on. From my computer, commands follow the chat's permission mode, so Bypass runs them without a card. The card names the computer, workspace, shell and AI source, and says that the command runs as the user account with network access and can change files outside the project. Questions use the existing chat cards. Concurrent conversations cannot acquire overlapping project folders; use separate Git worktrees for simultaneous writers.

Turning off provider sharing, removing a recipient’s grant, or disconnecting a computer stops the affected sessions. Turning AI terminal access off, changing to restricted access or disconnecting also stops running commands from that computer at once, with their whole process tree. Reconnect restores connectivity without restoring grants revoked on this computer. Source interruption or a network failure stops the current operation; commands are not automatically replayed. Switching sources waits for the current operation to end and carries the conversation forward through the existing handoff mechanism.

Relevant project content goes to the source computer and the AI service. The source computer’s administrator can inspect that processing. An AI-only connection prevents general device access; it does not conceal processing from the source administrator.

## Compatibility in this implementation

| Capability | Status |
| --- | --- |
| Personal and AI-only computers in the same network | Implemented |
| Existing sign-in for shared Claude | Implemented; no API-key gate |
| Independent, simultaneous Claude sessions | Implemented |
| Remote file reads, writes, directory creation and questions | Implemented |
| Remote command execution | Runs as the workspace user with its real environment and network, after AI terminal access or mutual trust. macOS and Linux use `/bin/sh` in its own process group; Windows uses PowerShell inside a Job Object. Stopping ends the whole process tree. |
| Local Codex, Antigravity and Copilot | Preserved |
| Remote Codex | Implemented for servers that confirm environment-free threads and no inherited MCP tools; native checks passed with Codex 0.169 on macOS and 0.167.1 on Windows |
| Remote Antigravity and Copilot | Unavailable until adapters can enforce execution on the requesting workspace |
| Provider and source switching | Implemented through the existing provider selector and handoff |
| Images and text attachments | Sent through the encrypted session; text attachments are limited to 256 KB each |
| Internet routes | Reuses existing configured remote addresses; no transport-based change to trust |
| Connectivity after the Room host goes offline | Existing host dependency remains; affected sessions stop |

Remote commands are not sandboxed on any system. They run in the project folder as the workspace computer's user, with that user's home folder, environment and network, minus Pocket Dev's own settings (`POCKET_DEV_*`, `PORT`, `LABEL`). Output streams into the chat's tool card while the command runs, keeping the last 256 KB and the exit code. A command stops after 20 minutes. Each turn tells the AI the workspace computer's name, OS, folder and shell, and whether commands are available, so a shared provider does not use its source computer’s temporary folder. Local terminals and local AI engines retain their existing behavior.

Personal Codex chats can explicitly enable a separate browser through the optional Playwright MCP integration. This per-chat setting is excluded from shared-provider capabilities. Shared Codex still starts with environment-free threads and inherited MCP servers disabled; authorizing shared AI does not authorize browser access on the source computer. [Personal browser setup](AI_SETUP.md#browser-automation-in-personal-codex-chats) describes the local option.

## Upgrade behavior

The persistent computer ID is retained. Device signing keys and `connections.json` are added in the local state directory. Old blanket Room grants are revoked without deleting their project copies. Start the updated version on both computers, then approve personal access explicitly from the target computer’s details.

Local chats, messages, uploads and collaborator project copies remain on disk. Room task boards, Room chat mirrors, message replication, assigned controllers and room-wide modes are retired. Retired collaboration API routes return HTTP 410. Existing downloaded message attachments remain readable; an uncached archived attachment must be opened on its original computer.

The Admin page shows legacy project access only when old grants or copies exist, with review and revocation controls. Compatibility code for existing standalone collaborator invitations remains during migration; new computer connections use the unified grant system.

## Verification

Release validation runs the complete macOS test suite and a native Windows suite covering pairing, directional permissions, encryption, workspace operations, Codex isolation, launchers and the external updater. GitHub Actions repeats these checks. The test runner limits parallel test files to four to avoid exhausting local agent-process startup resources.

Chrome checks cover 14 phone, landscape, tablet and desktop sizes, keyboard resizing, provider/model switching, connection Settings, project editing, terminals, and both camera transports. The connection screen is checked at 390 px and 1280 px. Browser checks accept `PLAYWRIGHT_MODULE` and `CHROME_PATH`.

Separate builds were tested on a physical Mac and Windows 11 PC over Wi-Fi. Validation covered pairing, AI-only denial of computer access, discovery, encrypted SDK workspace reads, approved Windows file writes, simultaneous sessions in separate Windows projects, revocation while approval was pending, personal-computer forwarding in both directions, and reconnect without restoring revoked permissions. Real signed-in Codex model calls from both computers read the other computer's test workspace. Model requests used temporary test projects.

A live Windows Claude request reached the signed-in provider and correctly reported its weekly account limit. Successful Claude model generation could not be checked while that limit was active; its workspace tool and approval flows were verified through the real Agent SDK with a fixture CLI.

The native Codex check (`node test/native/check-remote-codex.mjs`) also created a thread with no execution environments and verified that an inherited MCP process did not start. That preflight used an isolated temporary home, no login, and no model prompt. The adapter refuses incompatible servers before sending a prompt. The protocol contract can be inspected through `codex app-server generate-json-schema --experimental`; see also the [Codex app-server reference](https://developers.openai.com/codex/app-server).

Live validation found and fixed a Windows npm batch-launch failure and a WebSocket startup race when the upgrade and first encrypted message arrive in one packet. Regression tests cover both. Remote Antigravity and Copilot remain unavailable as described above. Linux runtime and a public-internet connection between physical computers were not tested for this release.
