# Pocket Dev 3.0.3

Published on npm as `latest`. This release follows the owner's report of an unclear room error and a disabled camera button, and includes everything since 3.0.1.

- Room status explicitly distinguishes not in a room, hosting and joined. Phones are logged-in devices; room members are computers.
- Create a room, join another room or leave with confirmation. Hosts can transfer the room to an online member or explicitly end it for everyone. Ending requires confirmation and rejects new joins while closing. Stale confirmations cannot leave a different room.
- A populated-room join shows the current room and a Leave and continue action before scanning; existing connections are not silently replaced.
- HTTP pages offer Take QR photo and Choose QR photo without a disabled live-camera button. Live scanning still respects browser secure-context and camera-permission requirements. QR photos are decoded in the browser.
- Scanning this computer's own QR produces a specific explanation. Showing a QR immediately updates the room status.
- Pairing no longer starts with a My computer checkbox. Every new pairing is AI-only. After a computer joins, the computer that showed the QR asks "*name* joined. Is this your computer?". Yes lets the joined computer use this one; No, or no answer, keeps it AI-only. The question persists until answered or the computer leaves. The joined computer waits for the answer and can then approve the other direction with Approve as my computer, because each owner approves access to their own computer.
- Enter connection details instead is a guided entry. The code field shows the 8 characters as ABCD EFGH and refuses characters a code never contains (0, O, 1, I, L). The address uses a number keypad with a separate port, or a web address for internet links. Pasting the whole connection line fills every field. Each part is one real text field, so paste, autofill and screen readers work.
- AI Tools shows Claude, Codex, Antigravity and Copilot on one page with one sharing switch per provider and the recipient shown above them. Admin opens the same controls, and shared AI appears in normal Chat, usage-limit actions and Workspace selectors.

The Mac browser checks exercise an actual insecure LAN origin, native photo-input attributes and real QR-image decoding, cancellation, create/join/leave/end and layouts at 320, 390 and 1280 pixels. API checks cover ownership, confirmed ending, host transfer and preserved state. See QR_PAIRING_UI_VALIDATION.md for the final run results and limits. Physical phone-camera interaction and the new room-control UI on Windows have not been certified by this release.
