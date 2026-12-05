# Connected Computers plan

This plan rebuilds Settings → Connected Computers around one display name, one invitation, two trust levels and one management screen. It reuses the existing Room, connections and shared-AI code. It adds no cloud service and no account.

Source documents: the 44-screen UI specification and the "Connection System & Shared AI Improvements" brief (both pasted by the owner on 30 November 2026).

## How to read this

Each phase is one unit of work that ends merged into `main` and `live` with green tests. Each phase is built in the worktree `~/Desktop/pocket-dev-connected-computers` on branch `connected-computers`. A box is checked only when its evidence exists: a test run, a browser screenshot, or a real-device log.

Nothing is published to npm and the service is not restarted. The owner says "deploy" for that.

Item 1 of the brief (shared AI commands on the Windows workspace) was built in a separate session and landed on `main` at f62f6ee. This plan builds on it and does not redo it.

## Decisions

These choices shape every phase. Each one is recorded here so a later phase does not reopen it.

1. **One invitation primitive.** Nearby discovery, invite links, QR codes and pasted links all deliver the same thing: a host address list plus a single-use code. The existing `room.join` → `room.accept` → callback ping stays the only way a computer joins. A link carries the invitation in the URL fragment (`/join#i=…`), so the server never receives it, and a WhatsApp preview or browser prefetch cannot consume it. Only the recipient's backend posting to `accept` consumes it.
2. **The network is the existing Room.** "Network" in the UI is the Room. Host, transfer, leave and end keep their current backend. Any member can create an invitation; a member asks its host to mint the code.
3. **Which side joins.** The computer that has no other connections joins the one that has. If both have connections, the requester sees "You're already connected" (screen 39). Existing connections are never replaced silently.
4. **Two trust levels.** "My computer" takes effect only when both computers have answered "Yes, it's mine" for each other. Until then each side keeps restricted access. "Someone else's" uses per-engine sharing switches and a separate "Allow AI terminal access" switch, owned by the receiving computer.
5. **Terminal access (owner's choice, 30 November 2026).** When the switch is off, shared AI gets no `run_command` tool at all, but it keeps file tools. When the switch is on, commands run as the local user, with network access, after an approval card for each command. Stopping a command kills the whole process tree. The macOS and Linux no-network sandbox for shared AI commands is removed, so all three systems follow one rule. The UI never calls these commands sandboxed.
6. **Display name.** One name per person, stored in `config.json` as `profile.name`. OS, hostname and device kind are detected and sent with the member record. A matching name never counts as proof of ownership. The Ed25519 device identity is kept unchanged.
7. **Discovery.** DNS-SD over mDNS (`_pocketdev._tcp`) through the `multicast-dns` package (three small transitive packages). The advertisement carries the device id, display name, OS and port, and nothing secret. Discovery only lists computers. It grants nothing.
8. **Nearby verification.** Both computers show the same 6-digit code, derived from both Ed25519 public keys and both request nonces. Each person presses "Codes match". The join starts only after both have confirmed.
9. **Quick Link from a phone.** Only the computer itself widens access (`src/auth/admin.js` refuses `internet` on from a phone). The Admin page shows "Enable Quick Link" (screen 08) as an explicit tap. A phone with no active Quick Link is told to turn it on from Admin on that computer, or to pick Same Wi-Fi.
10. **Display name sync.** A member's name and device details ride on its 30-second ping to the host, and the host announces them. A name given while pairing (older API callers and tests) becomes the display name.
11. **Look.** The look is minimal and monochrome, using the existing warm neutral tokens (no blue, per the brand guide). The accent colour is used only for the primary action.

## Phases

### Phase 1. Display name and device information

Phases 1 to 3 were merged into `main` and `live` on 1 December 2026 (through b2bf935 and 0be6205); their boxes were ticked afterwards from that merge and its tests.

- [x] `profile.name` in config with get/set API. Validation: 1 to 40 characters, trimmed.
- [x] Member records carry `name`, `os` (`macos`, `windows`, `linux`), `osLabel` (for example "Windows 11"), `hostname` and `kind` (`laptop`, `desktop`).
- [x] A rename is sent to every member through the existing `notify` path and shown on every computer.
- [x] First run asks for the name once (web UI and `pocket-dev setup`). Upgraded installs are asked once. The default is a first name derived from the OS user when it looks like a real name.
  Evidence: web prompt (phase 1); `pocket-dev setup` name step added 5 December 2026, `test/setup.test.mjs` "name: asked once…".
- [x] Unit: rename propagates to a second and third server (`test/helpers/forward-trio.mjs`). Browser: the name prompt appears once and not again.

### Phase 2. New Connected Computers screen (shell and management)

- [x] Rewrite `public/connected-computers.js` as screen templates: list page, sheet (eyebrow, title, subtitle, primary, secondary), confirm, and details. Settings, mobile and the Admin page (7778) mount the same module.
- [x] Nearby tab (default) and Connected tab with My computers and Other computers, online state, device icon and AI sharing status.
- [x] Details for my computer (screen 29) and for another member (screen 30). Disconnect (33), change trust (32), More menu (40), change name (41), manage network (42), transfer hosting (43), leave or end (44).
- [x] Info icon component with short explanations, plus Help & Permissions in the More menu.
- [x] Until phase 3 lands, Invite and Join open the existing QR and code flow.
- [x] Browser checks at phone and desktop width, light and dark, for every screen this phase adds.

### Phase 3. Invitation links and QR as links

- [x] Persisted single-use invitations: the code is stored hashed, expires in 10 minutes, and is remembered after use so "already used" and "expired" can be told apart. Members mint through their host.
- [x] Invite sheet with Same Wi-Fi, Quick Link and Custom domain (screens 06 to 13). Quick Link is started only by an explicit tap. An unconfigured domain opens the existing Admin domain setup.
- [x] Share sheet: native share where available, with WhatsApp, Telegram, email and copy fallbacks (14), and a waiting screen with a countdown (15).
- [x] `/join` page on the sender: shows who invited you, offers "Open Pocket Dev" (`http://localhost:<port>/#join=…` on the recipient's own computer) and "Copy invitation link". It never logs anyone in (16).
- [x] Recipient confirms which computer joins and accepts (17). Paste link (18). QR encodes the same link. Scan, photo and camera-unavailable screens (19 to 22).
- [x] Common handshake screens: connecting (23), expired (37), can't connect (38), already connected (39).
- [x] IP address, port and code fields leave the primary UI. A link from an older version still parses.
- [x] Unit: a GET of `/join` and a link preview fetch do not consume the code; replay fails with `used-code`; expiry fails with `expired-code`; a failed join keeps existing connections.

### Phase 4. Two trust levels and terminal access

- [x] Mutual ownership: each side stores its own answer. Full access applies only when both answers are yes, and it is re-checked in `connections.allowed` for every request.
- [x] Ownership screens 24 to 28: the question, waiting for the other side, the confirmation on the other computer, and the two success screens.
- [x] `grants[id].terminal` (default off). `run_command` is offered only when it is on. Commands run unsandboxed on macOS, Linux and Windows with an approval per command. Process-group kill on macOS and Linux, Job Object on Windows.
- [x] First-time confirmation (31). Turning the switch off, lowering trust or disconnecting ends running commands and affected sessions at once.
- [x] Trust never spreads: A trusting B and B trusting C gives A nothing on C.
- [x] Unit: unauthorized `run_command` is refused by the backend even if the tool list is forged; revocation during a running command kills its process tree; mutual yes and one-sided yes give different access.

### Phase 5. Nearby discovery

- [x] mDNS advertise and browse in the backend, with a list API the phone uses through its own computer.
  Evidence: `src/network/nearby.js`, `GET /api/nearby`; `test/nearby.test.mjs` and `check-nearby` pass (4 December 2026).
- [x] Connect request (03), incoming request with Accept and Decline (04), verification code on both sides (05), then the phase 3 handshake.
  Evidence: `src/auth/nearby-requests.js`; `check-nearby` walks 03 to 05 and the join on two servers.
- [x] Empty state (36). The "Discoverable on local network" switch on the main page turns advertising off.
  Evidence: `check-nearby` "36 empty state and its actions"; `discoverable` config key.
- [x] Unit: two servers on loopback with mDNS on find each other; a declined request leaves no grant; a mismatched code never joins.
  Evidence: `test/nearby.test.mjs`; full `npm test` 1060 passed, 0 failed. macOS 15 Local Network prompt and Windows UDP 5353 remain unverified on real devices (phase 8).

### Phase 6. Routes, status and reconnection

- [x] Refresh a member's addresses when its LAN IP changes or a Quick Link restarts with a new URL, and announce them to the host.
  Evidence: `watchLanIp` in `src/server.js` calls `room.addressesChanged()` on a new LAN IP, a link URL change and at start; `setAddress` runs after 5 s of quiet and retries on the timer. `test/room-routes.test.mjs` "a new address waits for the network to settle".
- [x] Prefer a working LAN route, then the internet route. Identity and grants stay the same across route changes.
  Evidence: `ordered()` in `src/rooms/room.js` orders `send` and `route()` (forward, peer-client, shared AI); the ping timer tries LAN first again. `test/room-routes.test.mjs` "a dead LAN address falls back to the internet route".
- [x] Connection screen with a Test button (34) and the interrupted screen with Retry (35).
  Evidence: `GET`/`POST /api/connections/<id>/routes`; `test/browser/check-routes.mjs` passes at 390 px dark and 1280 px light (4 December 2026).
- [x] Unit: a member whose address changes keeps working without pairing again.
  Evidence: `test/room-routes.test.mjs` "a member whose LAN address changes keeps working"; full `npm test` 1067 passed, 0 failed, 4 skipped. A member and host that both change address with no internet route cannot find each other again (recorded as a risk for phase 8).

### Phase 7. Chat and Workspace in personal sessions

- [x] In a mutually trusted session the provider's own tools run on the provider computer, and the workspace tools run on the workspace computer. Each tool card names its computer.
  Evidence: `src/chat/remote.js` decides "personal" only from the provider's own `connections.trusted`; `remote-claude.js` adds Claude's built-in tools, `remote-codex.js` keeps Codex's shell and sandbox. `test/personal-sessions.test.mjs` runs a built-in Bash on two real servers: it writes in Laptop's home after a card, never in Studio's; every tool run carries `runsOn`. `check-personal-sessions` shows the "Laptop" tag and "Runs on Laptop (macOS)".
- [x] Approval cards always name the execution computer. A blocked operation shows a card that says what to change and where.
  Evidence: workspace and forwarded cards carry `runsOn` in shared chats (local chats run everything on the computer you are on, so their cards are unchanged). `blockedCard` covers terminal off, full access ended, sharing off and an unreachable computer, for example "Turn on AI terminal access for Ani's Mac in Connected Computers on Studio." Unit tests plus `check-personal-sessions` approval and blocked screens at 390 px dark and 1280 px light.
- [x] Restricted sessions keep the provider's own tools off. Changes to sharing and trust show up in open chats at once.
  Evidence: a forged init (`personal`, `builtins`, extra tools and settings) still gets `tools: []`, workspace-only MCP, no hooks, plugins or setting sources; one-sided yes gets none (two-server test). The provider re-checks trust on every message and on each connection change and closes with 4401 or 4402; the workspace ends a personal session as soon as its own trust drops, says so in the chat, and the next turn starts restricted in the same chat; gaining trust makes the session stale so the next turn has the built-in tools. The chat header ("AI from", "Working on", "Terminal on/off", "Full access") updates live. Phase 4 revocation tests stay green.

### Phase 8. Real devices, documentation and release notes

- [ ] Mac to Windows laptop through its Quick Link: pairing by link, shared Claude commands (`git clone`, `npm install`, a build), cancellation mid-build, revocation mid-command.
- [x] Update `docs/UNIFIED_CONNECTIONS.md`, the feature catalogue, the README section and release-notes text. No publish.
  Evidence: `docs/UNIFIED_CONNECTIONS.md` rewritten for the current screens; catalogue, README, FEATURES, GUIDE, REFERENCE, llms.txt, the skill, platform guides, Admin and Help & Permissions text updated; draft `docs/RELEASE_3.1.0.md` (version unchanged at 3.0.3); `render-feature-docs.mjs --check`, `check-feature-docs.mjs` and full `npm test` pass (5 December 2026).
- [x] Write the manual checklist for what could not be run here: Windows to Windows, Linux, iPhone and Android link handling, different Wi-Fi networks, a custom HTTPS domain.
  Evidence: `docs/CONNECTED_COMPUTERS_CHECKLIST.md`, 19 numbered checks including Mac to Windows through Quick Link, Quick Link restart, macOS 15 Local Network and Windows UDP 5353.

## Verification for every phase

- [x] `npm test` fully green (with the known disk-space limit noted if the Messages upload tests trip it).
- [x] Browser check of each new screen on a throwaway server on a spare port.
- [x] Merge into `main` and `live`, then report what changed and what is left.
  Evidence: done for phases 1 to 7 and the phase 8 docs; load-only flakes were rerun alone each time.

## Appendix A. Risks

- macOS 15 and later ask for Local Network permission before a process can use mDNS. This Mac runs macOS 14, so the prompt cannot be seen here. Phase 5 records it as unverified.
- Windows firewall rules for Node may cover TCP 7777 but not UDP 5353. Phase 5 tests on the Windows laptop when it is reachable.
- "Open Pocket Dev" assumes the recipient's Pocket Dev listens on localhost at the default or remembered port. A different port falls back to paste.
- The Room host remains a single point of failure. This plan does not change that.
- A phone opening a link cannot know its own computer's address. Phones use Copy and paste into their own Pocket Dev.

## Appendix B. Alternatives rejected

- A custom URL scheme (`pocketdev://`). macOS needs an app bundle to register one, and Pocket Dev is a background service. Opening `http://localhost` from the join page reaches the same place without installing anything.
- UDP broadcast beacons instead of mDNS. Fewer packages, but broadcasts are dropped on many Wi-Fi networks that still pass mDNS, and other tools cannot see the service.
- A separate pairing system for nearby computers. Delivering a room invitation directly reuses the tested join, callback and grant code.
