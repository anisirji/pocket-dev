# Pocket Dev 3.0.3

Published on npm as `latest`. The owner tested this release by hand and approved it on 30 November 2026.

3.0.3 includes every change since 3.0.1. Version 3.0.2 was never published, so its changes are part of this release. It started from the owner's report of an unclear room error and a camera button that did nothing on a Wi-Fi address.

```sh
npm install -g @anisirji/pocket-dev
pocket-dev start
```

Already installed? Run `pocket-dev update`, or use **Update** in local Admin. Your settings, logins, chats and connections are kept.

## Highlights

- **Mac password on the phone.** Lid sleep, Sleep and Force shut down from the phone ask for the Mac password on the phone instead of in a dialog on the Mac where nobody is.
- **Pairing asks the right computer.** Every new pairing starts AI-only. The computer that showed the QR asks whether the new computer is yours, and nothing is shared beyond AI until its owner says yes.
- **Rooms you can see and control.** Connected computers shows whether this computer is in a room, hosting or joined, with clear Create, Join, Leave, Transfer and End actions.
- **Scan on plain Wi-Fi.** On an `http://` address, take or choose a photo of the QR instead of facing a disabled camera button.
- **Typing a code is easier.** The connection code shows as ABCD EFGH, refuses characters a code never contains, and a pasted connection line fills every field.
- **One switch to share AI.** AI Tools shows every provider on one page with one sharing switch each. Shared AI appears in Chat and Workspace without hunting for it.

## Changes since 3.0.1

### Rooms

- Connected computers shows the room state as **Not in a room**, **You host this room** or **You joined this room**. Phones are listed as logged-in devices; rooms connect computers only.
- **Create room**, **Join another room** and **Leave room** are visible actions. Leaving asks for confirmation.
- A host can **Transfer and leave**, choosing an online member as the next host, or **End room** for everyone. Ending asks for confirmation and refuses new joins while the room closes.
- Joining while this computer already has connections shows the current room and **Leave room and continue** before scanning. Existing connections are never silently replaced.
- A confirmation from an old screen cannot leave a different room.
- **Show QR** updates the room status at once.
- Room rows scroll instead of overlapping in short landscape windows.

### Pairing and the ownership question

- The **My computer** checkbox is gone. Every new pairing starts AI-only, in both directions.
- After a computer joins, the computer that showed the QR (or issued the code) asks "*name* joined. Is this your computer?". **Yes, it’s mine** lets the joined computer use this one. **No, AI only**, or no answer, keeps the connection AI-only.
- The question stays in Connected computers and in that computer's details, across reloads and restarts, until it is answered or the computer leaves. An answer from an old screen cannot apply to a later join.
- The joined computer shows "Waiting for *name* to confirm…", then the answer. It can approve the other direction with **Approve as my computer**, because each owner approves access to their own computer.
- The waiting screen keeps keyboard focus, and its fast check stops after two minutes; the normal refresh continues.
- If an answer is refused, the computer list refreshes.

### Scanning and guided code entry

- On an `http://` page, **Take QR photo** and **Choose QR photo** replace the disabled live-camera button. Live scanning still needs HTTPS or `localhost` and camera permission. QR photos are decoded in the browser.
- Scanning this computer's own QR explains what happened: "This QR belongs to this computer. Show the QR on the other computer and scan that one."
- **Enter connection details instead** is now a guided entry. The code field shows the 8 characters as ABCD EFGH and refuses 0, O, 1, I and L with a hint. The address uses a number keypad with a separate port, or a web address for internet links. Pasting the whole connection line fills every field. Each part is one real text field, so paste, autofill and screen readers work.
- Code and join errors use plain words and point to **New QR**.

### AI Sharing

- **AI Tools** shows Claude, Codex, Antigravity and Copilot on one page, with one sharing switch per provider. The receiving computer is shown above the switches; choose another one there when several are connected. Providers that are missing or cannot be shared stay disabled, and setup commands are folded below.
- One switch now turns the provider on and shares it with that computer. Turning sharing back on after a provider-wide stop does not restore other computers' old grants.
- The sharing computer shows who it is sharing with; the receiving computer lists **AI you can use from other computers**. Choosing one opens New chat with that source selected.
- Connected computers shows the same sharing status with a **Manage AI Tools** shortcut.

### Chat and Workspace

- Shared AI appears in **New chat**, the chat's **Provider** menu and usage-limit **Continue with** buttons, with the source computer's name. These lists refresh when they open, so an AI that was turned off or went offline drops out. If the Provider list cannot refresh, a message says so.
- A shared AI such as **Claude · Desktop** is highlighted when picked in New chat.
- New chat with a shared AI that is no longer available says so instead of starting a different AI.
- **Workspace → AI provider** refreshes while the AI panel is open, keeps a revoked choice visible as **Unavailable** and never silently switches to a local AI. The Workspace tool menu offers **Chat with** each shared AI.

### Power controls

- From a phone or another computer, lid sleep on/off, Sleep (when lid sleep is off) and Force shut down ask for the Mac account password on that device. On the Mac's own browser, macOS still shows its own dialog.
- The password goes only to `sudo` for those fixed commands. It is never saved or logged.
- A wrong password says so and changes nothing. After 5 wrong tries, password entry pauses for 5 minutes.
- On a plain `http://` Wi-Fi link the phone warns that the password crosses the network unencrypted.

### Admin

- Local Admin opens the same single AI Tools page from a connected computer's details; **Back** returns to the details. The old per-provider pages are gone.
- Computer rows have readable text on a dark background. Admin no longer shows CPU and RAM readings where it has no way to read them.

### Documentation

- The README, feature pages, verification page, website page and in-app help are generated from one catalogue, which now records the owner's approval.
- The README is shorter and leads with the three main features and their demos.

## Tested

The owner's manual testing covered the release as a whole. Automated checks on macOS with Chrome covered QR pairing at 320, 390 and 1280 px on a real insecure HTTP LAN origin with real QR-photo decoding, the ownership question, guided code entry by typing and pasting, room create, join, leave, transfer and end, Settings from 320 to 1280 px, and two-server AI sharing with revocation, Chat, usage-limit fallback and Workspace. On the owner's Windows 11 PC, Edge 158 passed the Admin and single-page AI Tools checks at 390×900 and 1280×900.

Not yet certified: physical phone cameras and phone keyboards, Safari, and the room controls, ownership question and guided code entry on Windows. The full list is on the [verification page](FEATURE_VERIFICATION.md). Earlier runs and exact scopes: [QR_PAIRING_UI_VALIDATION.md](QR_PAIRING_UI_VALIDATION.md) and [VALIDATION.md](VALIDATION.md).

No new dependencies or services. Provider grants, platform limits and local Admin protections are unchanged.
