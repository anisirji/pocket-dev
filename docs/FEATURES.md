# Explore Pocket Dev 3

Pick up your AI coding chats on your phone, share AI between your computers and work on your projects from any browser.

> **Version 3.1.0 is implemented. Manual testing by the owner is still in progress.** Checks still open on specific devices are listed in [Verification](https://github.com/anisirji/pocket-dev/blob/main/docs/FEATURE_VERIFICATION.md). [Release notes](https://github.com/anisirji/pocket-dev/blob/main/docs/RELEASE_3.1.0.md).

Actual application UI captured on disposable servers with sanitized sample projects. AI responses are scripted; desktop input and camera/audio sources are simulated where identified. Demonstrations do not certify physical hardware, provider entitlement or final manual stability.

## AI Chat

**Start on your computer. Continue on your phone.** Pick up a Claude Code or Codex conversation on your phone, answer its approvals and switch provider or model without losing the thread. Local Antigravity and Copilot are experimental.

![Pocket Dev 3 AI Chat interface with sanitized demonstration data](media/v3/ai-chat.png)

[Short demonstration](media/v3/ai-chat.gif)

*Real conversation UI with scripted agent responses. The capture checks the continuation action; native account handoff still needs manual testing.*

- Continue a computer conversation on your phone, then hand it back
- Switch provider or model mid-chat; the conversation comes along
- Approval cards, a message queue and usage-limit Continue with actions
- Optional personal Codex browser tools; local Antigravity and Copilot are experimental

### How to use it

1. Select the project computer, open Chats and choose a Claude Code or Codex conversation. An already-open conversation can read along before you send.
2. Send a message to continue here. Respect an active writer and review approvals before allowing an action.
3. Choose a provider or model with the chat’s Provider and Model controls. AI shared by another computer appears there with that computer’s name. The conversation goes with you; native tools can differ.
4. Open Chat settings → Continue on computer to return to the computer. Personal Codex Browser → Separate browser requires explicit consent.

**If it does not work:** Use the provider’s own sign-in on the computer running it. Keep the host awake. Usage limits come from the provider; a reset time appears only when the provider supplies one. Antigravity and Copilot remain experimental.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md#ai-chat).

## AI Sharing

**Share AI between your computers.** Connect two computers from the Nearby list or with an invitation link, then share Claude or Codex with one switch. Your project stays on the computer you choose to work on.

![Pocket Dev 3 AI Sharing interface with sanitized demonstration data](media/v3/ai-sharing.png)

[Short demonstration](media/v3/ai-sharing.gif)

*Two disposable servers on one Mac. The capture turns on Claude’s switch in the single-page AI Tools list, then opens New chat on the other computer with that shared source selected, and checks the AI-only access boundary. Physical cross-computer use and provider account permissions need manual testing.*

- Nearby discovery on the same network, or a single-use invitation link (Same Wi-Fi, Quick Link or your own domain) that a QR can carry
- Every connection starts restricted; full access only when both computers say “Yes, it’s mine”
- One sharing switch per provider in AI Tools, and an AI terminal access switch for someone else’s computer
- Shared AI in New chat, the Provider menu, usage-limit actions and Workspace; every tool card names the computer it runs on

### Nearby screens

These screens were captured from disposable test servers using sample device names. The Nearby list offers **Connect** for each available computer; **Discoverable on local network** controls whether this computer appears in other lists.

| Nearby list | Discovery switched off | What discovery shares |
| --- | --- | --- |
| [Desktop](media/v3.1/nearby/01-nearby-1280-light.png) · [Phone](media/v3.1/nearby/01-nearby-390-dark.png) | [Desktop](media/v3.1/nearby/01-discoverable-off-1280-light.png) · [Phone](media/v3.1/nearby/01-discoverable-off-390-dark.png) | [Desktop](media/v3.1/nearby/01-discoverable-info-1280-light.png) · [Phone](media/v3.1/nearby/01-discoverable-info-390-dark.png) |

![Nearby list on a phone, with sample computers and Connect buttons](media/v3.1/nearby/01-nearby-390-dark.png)

### How to use it

1. Open Connected computers in phone Settings or local Admin. The Nearby tab lists computers on the same network: choose Connect, the other computer accepts, and both choose Codes match when the 6-digit codes are the same.
2. Or choose Invite a computer, pick Same Wi-Fi, Quick Link or Custom domain, then Create invite and send the link (Share link, Copy link or Show QR). It works once, within 10 minutes. On the other computer choose Join using an invite and paste the link, scan the QR or choose a QR photo, then Accept invitation.
3. Every new connection starts restricted. Both computers ask “Is this your computer?”. Full access starts only when both answer Yes, it’s mine. Someone else’s computer gets only the AI you share, and AI terminal access if you turn it on in its details; each of its commands then needs your approval.
4. Open AI Tools. Each provider has one switch that shares it with all connected computers, including computers that connect later.
5. On the receiving computer, pick the shared AI in New chat, the chat’s Provider menu, a usage-limit Continue with button or Workspace → AI provider. Work on still chooses the project computer. The chat header shows where the AI comes from and which computer it works on.

**If it does not work:** Invitation already used or expired: ask for a new link. Can’t connect: the other computer may be off or on another network, so try a Quick Link invitation. You’re already connected: keep your connections, or leave that network first. Connection interrupted: Pocket Dev reconnects by itself when any route works; Retry now tries at once. Restricted connections do not grant files, screen or health readings. Turning a switch off or disconnecting stops affected sessions.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](UNIFIED_CONNECTIONS.md).

## Workspace

**Your project. One place.** Edit files, run project terminals, chat with AI and review Git changes in one VS Code-inspired workspace, on desktop or phone.

![Pocket Dev 3 Workspace interface with sanitized demonstration data](media/v3/workspace.png)

[Short demonstration](media/v3/workspace.gif)

*Actual editor saves, terminal output and Git Graph in a scratch repository. No private project is used.*

- Live file changes, diffs and Git Graph
- Persistent tabs, drafts and conflict-safe saves
- Its own AI provider choice, including AI shared by another computer
- Resizable panels and phone layouts

### How to use it

1. Choose the computer that owns your project, then open its folder. Project terminals start in that folder.
2. Edit files and use the project terminal. Choose the AI provider separately; AI shared by another computer appears with that computer’s name.
3. Save explicitly or turn on auto-save. If a file changes elsewhere, compare it before replacing your draft.
4. Git badges show saved changes. Choose Changes or the Git action for the diff and Git Graph.

**If it does not work:** Offline drafts stay in this browser. Reconnect to the same computer and project. Conflicts keep your draft until you choose how to resolve them. If a shared AI is turned off or goes offline, Workspace marks it Unavailable instead of switching to another AI.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md#workspace).

## Smart Notifications

**Know when your AI needs you.** Get a temporary alert and optional short sound when a task completes, fails or needs attention.

![Pocket Dev 3 Smart Notifications interface with sanitized demonstration data](media/v3/notifications.png)

[Short demonstration](media/v3/notifications.gif)

*One toast and one sound-synthesis request verified for a repeated event ID. Output was muted; no external vendor push was sent.*

- Confirmed task status in Chats
- Deduplicated alerts, optional sounds
- Opt-in browser push where supported

### How to use it

1. Open Settings → Service & Updates and choose which alerts you want. Sounds start off.
2. Enable Notification sounds explicitly. A confirmed task outcome creates a temporary alert, not a notification inbox.
3. Dismiss the toast or let it expire. Repeated delivery of the same event must not replay its sound.
4. Browser push is a separate opt-in for supported browsers and secure connections; it needs the computer to stay online.

**If it does not work:** For an audible alert, interact with the page and check browser/system sound settings. Background push depends on browser and vendor support. A GIF demonstrates the toast but cannot demonstrate sound.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md#smart-notifications).

## Remote Screen & Control

**See it. Interact when needed.** View an authorized computer's screen and choose displays or quality where supported; optional Mac input needs local approval.

![Pocket Dev 3 Remote Screen & Control interface with sanitized demonstration data](media/v3/screen.png)

[Short demonstration](media/v3/screen.gif)

*Real control UI, approval and revocation, with a demo Workspace image and inert input adapter. No owner desktop pixels or OS input are captured.*

- Screen viewing, pause and snapshots
- Display selection subject to platform validation
- Mac control with native permissions and host Stop

### How to use it

1. Keep the computer awake and signed in. Allow Screen Recording for the program running Pocket Dev on the Mac.
2. Use the options menu to choose a supported display or image quality. Snapshot downloads the current image.
3. Optional Mac input also needs Python 3 and Accessibility permission. Approve screen control once in local Admin; the approval covers all authorized connections to this computer.
4. Admin can be closed after approval. Stop ends a connection; Admin → Permissions disables access globally and immediately. Reconnecting requires a fresh Control request but no repeated approval while permission remains enabled.

**If it does not work:** Wallpaper without app windows usually means Screen Recording needs permission. Locked screens and macOS authorization dialogs block input. Only one controller is allowed. Native input remains subject to the Mac’s permissions; unsupported computers retain viewing.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md#remote-screen--control).

## Camera & Audio

**See, listen and speak.** View the host camera, listen to its microphone and use push to talk through its speakers with authorization.

![Pocket Dev 3 Camera & Audio interface with sanitized demonstration data](media/v3/camera-audio.png)

[Short demonstration](media/v3/camera-audio.gif)

*Real WebRTC UI and packet flow with generated video/audio. No physical camera, private microphone recording or audible-quality claim.*

- Independent camera and audio controls
- Two-way audio and push to talk
- No automatic recording; physical device and playback behavior depends on permissions and browser policy

### How to use it

1. Prepare the camera from the computer’s local Admin page if you want video. Camera permission does not grant microphone access.
2. Choose Camera and Listen independently, then start. Turn Camera off for an audio-only session. Listen asks for the computer microphone separately.
3. On a supported secure phone address, hold to speak through the computer. Allow your microphone if asked, then hold again. Releasing stops its audio track.
4. Snapshot saves a video frame to your device. Stop, leave the page or use Stop camera & audio on the computer to end media access.

**If it does not work:** Keep the computer browser open and allow each requested permission. If speaker autoplay is blocked, use Enable speaker playback in the computer tab. Audio requires direct WebRTC; image fallback preserves video only. Phone microphone access needs HTTPS or another supported secure context. Nothing is recorded.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](CAMERA.md).

## Developer Tools

**Everything close at hand.** Use terminals, files, Git, development ports and device-to-device messages.

![Pocket Dev 3 Developer Tools interface with sanitized demonstration data](media/v3/developer-tools.png)

[Short demonstration](media/v3/developer-tools.gif)

*Real scratch files, PTY output, Git status and graph. No private project or external development port is exposed.*

- Terminal sessions and shortcuts
- File transfers, previews and ZIP
- Git graph, branches and pull requests

### How to use it

1. Choose the project computer and open a terminal in its project folder.
2. Use Files for uploads, downloads, previews and folder ZIPs within your authorized roots.
3. Use Git for status, saved-file diffs, Git Graph and supported repository actions.
4. Open a development port only for the intended task, then close it when finished.

**If it does not work:** Git needs Git installed; native terminals need working PTY support. File and project permissions still apply. Only forward a service you intend to expose.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md).

## Computer Management

**Know how your computer is doing.** See available health information, manage running apps and use supported power controls.

![Pocket Dev 3 Computer Management interface with sanitized demonstration data](media/v3/computer-management.png)

[Short demonstration](media/v3/computer-management.gif)

*Existing controls and health interface; platform-dependent readings stay available or unavailable as reported. No power action is executed.*

- CPU, memory, battery and available sensors
- Connected computer availability
- Start at login, keep awake and power controls

### How to use it

1. Select the authorized computer you want to inspect.
2. Use Applications or Device health to inspect its actual supported capabilities.
3. Open Screen or Camera only when you need a preview.
4. Review a confirmation carefully before using power controls.

**If it does not work:** Capabilities depend on the computer and its permissions. Unsupported controls remain unavailable, and closing a preview releases its active resources.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md#computer-management).

## Connected & Self-hosted

**Your computers. Your control.** Reach your computer on the same Wi-Fi by default, or turn on an optional internet link. Log in with a private one-time QR and stay in charge of every device.

![Pocket Dev 3 Connected & Self-hosted interface with sanitized demonstration data](media/v3/connectivity.png)

[Short demonstration](media/v3/connectivity.gif)

*Local/Remote share-address QR, then QR pairing between two disposable servers: guided code entry, the ownership question and Approve as my computer. No login QR, credential or real public tunnel is captured.*

- Local and Remote QR selector
- Optional Cloudflare Quick link or your own domain
- Device approval, logout and lockdown

### How to use it

1. For Wi-Fi access, put the phone and computer on the same reachable network.
2. Open the Local connection address or scan a fresh login QR privately. Local remains available when Remote Access is enabled.
3. Configure optional internet access from the computer’s Admin page.
4. Keep the computer running; Pocket Dev does not wake sleeping hardware.
5. Use the shared Local and Remote selector to copy or open the intended connection. Sharing an address does not grant a login.
6. To connect another computer, open Connected computers instead. A login QR signs in a phone; an invitation link, or its QR, connects a computer.

**If it does not work:** Check the current address and private-network firewall rules. A Wi-Fi HTTP address supports live alerts, but browser push and phone microphone access require a supported secure context.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](GUIDE.md#use-it-away-from-home).

## Simple Setup & Help

**Get running without the guesswork.** Install with npm, then let guided setup check your tools and permissions. Help and diagnostics are built in.

![Pocket Dev 3 Simple Setup & Help interface with sanitized demonstration data](media/v3/setup.png)

[Short demonstration](media/v3/setup.gif)

*Actual graphical setup and existing contextual help. No installer, system permission dialog or password change is executed.*

- Node.js 22+ and capability checks
- Predefined setup actions with approval
- Notification preferences, updates and recovery

### How to use it

1. Run pocket-dev start on your own computer.
2. Open its local Admin page and follow the setup and permission guidance.
3. Install optional AI tools and sign in through their own login flows.
4. Connect your phone on Wi-Fi and verify the features you intend to use before leaving the computer.

**If it does not work:** Use pocket-dev setup --check or pocket-dev doctor for diagnostics. Keep the existing config and state directories when updating. A missing optional agent does not prevent basic Pocket Dev use.

**Status:** implemented and demonstrated in an isolated UI; manual testing is still in progress. [Detailed guide](SETUP.md).

## Compatibility and validation

Mac native input needs local approval and OS permissions. Camera, microphone and speaker activation follow browser policy. Shared AI uses isolated workspaces and does not inherit a provider host’s personal browser, MCP tools or subscription entitlements.

- **macOS:** Best tested. The full automated suite and all browser checks run here.
- **Windows 11:** Main features tested on a real PC. Some 3.0.3 screens are not yet checked there; see the open checks.
- **Linux:** Written and covered by automated tests. Not yet run on a real machine.

Not yet certified on specific devices:

- Safari compatibility and a real phone on the intended network
- Physical phone cameras for scanning an invitation QR, and iPhone and Android link handling (share sheet, the invitation page, copy and paste)
- Invitation links, nearby discovery, the ownership question and shared AI commands between a Mac and a Windows PC, on Linux, across two Wi-Fi networks and through a custom HTTPS domain (see the Connected Computers checklist)
- Windows physical camera, microphone and audible speaker playback
- Native screen capture/input permissions, multiple monitors and host Stop on each supported target
- Real provider sign-in, conversation handoff and authorized cross-computer AI with the intended accounts
- External tunnel connectivity and real vendor browser-push delivery
- Power controls on the intended hardware after saving work
- macOS 15 Local Network permission and Windows Firewall UDP 5353 for nearby discovery

[Verification](FEATURE_VERIFICATION.md) · [Historical validation](VALIDATION.md) · [Access](../ACCESS.md).
