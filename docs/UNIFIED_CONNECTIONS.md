# Connected computers and shared AI

Pocket Dev uses one computer network for personal computers and AI-only connections. The existing Chat, Terminal, Files, Git and Workspace interfaces stay in place.

## Connect and share

1. Open **Settings → Connected computers → Connect another computer**. On local **Pocket Dev Admin**, use **Devices & access → Connect or manage computers**.
2. Choose **Show QR** on one computer and **Scan QR** on the other. An already logged-in phone can scan on behalf of the computer whose Settings it has open. **Choose QR photo** accepts a photo or screenshot when the browser cannot use its camera, including Wi-Fi HTTP pages. Manual connection details remain under **Enter connection details instead**. It takes the 8-character code, shown as ABCD EFGH, and the other computer's Wi-Fi address and port. **Use a web address instead** accepts an internet address such as a Quick link; typing a letter or pasting a web address switches automatically. Pasting the whole connection line fills every field. Codes expire after ten minutes and work once.
3. Every new pairing starts AI-only. After the other computer joins, the computer that showed the QR (or issued the code) asks "*name* joined. Is this your computer?". **Yes, it's mine** lets the joined computer use this computer's files, terminals and conversations. **No, AI only**, or no answer, keeps the connection AI-only. The question stays in **Connected computers** and in that computer's details, across reloads and restarts, until it is answered or the computer leaves. Only that computer is asked; the joined computer shows "Waiting for *name* to confirm…" and then the answer.
4. Yes grants one direction only, because each computer's owner approves access to that computer. When the computer that showed the QR answers Yes, the joined computer shows "*name* says this is its owner's computer. Approve as my computer to let it use this one too." **Approve as my computer** asks its owner to confirm ownership. It is also available in any connected computer's details.
5. In **Settings → AI Tools**, use the Claude or Codex switch on the single sharing page. This switch shares the provider with every connected computer, including computers that connect later, without toggling it again. It can be enabled before another computer connects. The source shows who it is sharing with; the receiver shows **AI you can use from other computers**. Both screens update while open. **Connected computers** shows the same sharing status with a **Manage AI Tools** shortcut.
6. On the receiver, choose shared AI in the normal **New chat** choices, an existing chat’s **Provider** menu, usage-limit **Continue with** actions, or **Workspace → AI provider**. Workspace’s tool menu also offers shared AI chats. These lists refresh availability and show the source computer’s name. You can also select an available AI in Settings to open New chat with that source selected. The project remains on the computer selected in **Work on**. Either computer can share and receive at the same time. If the selected source is revoked or offline, choose another provider; Workspace never silently substitutes a local AI.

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

Computer access and provider access are separate, directional grants. Sharing Claude grants neither Codex nor general computer access. Trust in one computer never propagates to its other connections. The AI Tools switch saves provider enablement and AI grants for all connected computers together, and remembers this choice for later connections. Existing individual grants are not automatically converted into this default. The legacy provider-wide stop remains supported by the API; sharing with one recipient after such a stop does not restore other recipients’ old grants.

Each conversation records its AI source and its workspace separately. The source runs an independent agent process with its local file and command tools disabled. Its workspace requests return through an authenticated, encrypted channel to the workspace computer. A Room host can relay that channel without reading its content.

Workspace file tools check project boundaries and links. Writes, folder creation and commands follow the chat’s permission mode and approvals. Plan mode prevents mutations; Accept edits approves file edits; Never ask rejects unapproved mutations; explicitly selected Bypass skips approval cards for sandboxed operations while retaining workspace boundaries. Native Windows commands require their own explicit command approval even in Bypass; Never ask denies them unless that exact command was already approved for this chat. The approval card explains that these commands run as the Windows account and can access files and the network outside the project. Questions use the existing chat cards. Concurrent conversations cannot acquire overlapping project folders; use separate Git worktrees for simultaneous writers.

Turning off provider sharing, removing a recipient’s grant, or disconnecting a computer stops the affected sessions. Reconnect restores connectivity without restoring grants revoked on this computer. Source interruption or a network failure stops the current operation; commands are not automatically replayed. Switching sources waits for the current operation to end and carries the conversation forward through the existing handoff mechanism.

Relevant project content goes to the source computer and the AI service. The source computer’s administrator can inspect that processing. An AI-only connection prevents general device access; it does not conceal processing from the source administrator.

## Compatibility in this implementation

| Capability | Status |
| --- | --- |
| Personal and AI-only computers in the same network | Implemented |
| Existing sign-in for shared Claude | Implemented; no API-key gate |
| Independent, simultaneous Claude sessions | Implemented |
| Remote file reads, writes, directory creation and questions | Implemented |
| Remote command execution | macOS uses sandbox-exec; Linux uses bubblewrap. Windows uses PowerShell on the workspace PC after explicit approval for native command access; process trees are stopped with a Windows Job Object. |
| Local Codex, Antigravity and Copilot | Preserved |
| Remote Codex | Implemented for servers that confirm environment-free threads and no inherited MCP tools; native checks passed with Codex 0.169 on macOS and 0.167.1 on Windows |
| Remote Antigravity and Copilot | Unavailable until adapters can enforce execution on the requesting workspace |
| Provider and source switching | Implemented through the existing provider selector and handoff |
| Images and text attachments | Sent through the encrypted session; text attachments are limited to 256 KB each |
| Internet routes | Reuses existing configured remote addresses; no transport-based change to trust |
| Connectivity after the Room host goes offline | Existing host dependency remains; affected sessions stop |

Remote commands run with a private home directory and a minimal environment. macOS and Linux commands use an OS sandbox without network access. Native Windows commands are not filesystem or network sandboxed, require explicit owner approval, and use a Job Object to end descendants when stopped or timed out. Each turn identifies the actual workspace PC, OS, folder and shell, so a shared provider does not use its source computer’s temporary folder. Local terminals and local AI engines retain their existing behavior.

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

Live validation found and fixed a Windows npm batch-launch failure and a WebSocket startup race when the upgrade and first encrypted message arrive in one packet. Regression tests cover both. Windows shared commands and remote Antigravity/Copilot remain unavailable as described above. Linux runtime and a public-internet connection between physical computers were not tested for this release.
