# QR pairing and UI validation, 27 November 2026

> Historical record, kept as written. Entries that say "local preview 3.0.3" or "not published" describe the state at the time. 3.0.3 has since been manually tested and approved by the owner (30 November 2026) and published on npm; see [RELEASE_3.0.3.md](RELEASE_3.0.3.md) and [FEATURE_VERIFICATION.md](FEATURE_VERIFICATION.md).

Scope: local source changes after npm 3.0.0 was published. Package and lockfile version remain 3.0.0. This work did not publish another npm version, restart the owner's running service, change the owner's connections, or create a public release. Existing uncommitted documentation and marketing work was preserved.

## Connection flow

- Local Admin: Devices & access → Connect or manage computers → Connect another computer.
- Phone or desktop app: Settings → Connected computers → Connect another computer.
- Show QR on one computer and Scan QR on the other. There is no ownership choice before pairing (changed in local preview 3.0.3; see the last section).
- Every pairing starts AI-only. The computer that showed the QR then asks whether the joined computer is its owner's. Provider sharing still needs its existing grants.
- QR photo/screenshot decoding works when live camera scanning is unavailable. Live camera scanning requires a supported secure context; plain Wi-Fi HTTP uses the photo fallback.
- Manual address/code entry remains collapsed. QR expiry removes the image without automatically generating another invitation.
- The QR screen detects a new peer and returns to the computer list. Back, Close and hidden pages stop camera tracks and QR polling. Pending camera permission/startup is also cancelled safely once the browser returns a stream.
- Showing a QR on both computers no longer prevents joining an otherwise empty network. Failed attempts preserve the previous state and persistent identity.
- Populated networks are protected from replacement. The existing network host shows a QR for the new computer to scan. Members identify that host rather than showing an unusable invitation action. Separate populated networks are not silently merged.
- Local Admin keeps its loopback/origin/CSRF rules. Pairing advertises the public computer port rather than the Admin port. Room peers and collaborators do not gain connection-administration privileges.

## Automated results

`npm test`: **992 tests, 989 passed, 3 platform-specific skips, 0 failed**. The first sweep found a missing experimental-provider mention in the generated README; the canonical description now states that local Antigravity and Copilot are experimental, and the complete suite passed on rerun.

**26 browser scripts passed** with installed Google Chrome on macOS. Several older scripts initially looked for an absent Playwright browser; those were rerun with CHROME_PATH pointing at the installed Chrome. Selectors expecting the removed two-step pairing form were updated without dropping navigation, refresh, draft-clearing or overflow assertions. The Chat close-button selector now distinguishes Close from the existing Help button. A force-shutdown UI check timed out on the initial concurrent run, then passed at both widths on an isolated rerun; its fixture never executes a real power action.

New pairing tests use two disposable real servers, actual QR photo decoding, synthetic browser camera frames and a supplied detector result for the live-camera callback. They cover 320, 390 and 1280 px, invalid photos, camera cleanup during startup/Back, both screens completing, expiry, focus restoration and no horizontal overflow. API checks cover all four combinations of ownership choice, failed attempts, existing-network protection, persistent identity, public-port advertisement and local Admin access protections. Existing responsive checks cover 14 portrait, landscape, tablet and desktop sizes plus keyboard resize/pan.

Browser checks completed:

- `check-camera-audio.mjs`
- `check-camera-host.mjs`
- `check-camera.mjs`
- `check-codex-browser.mjs`
- `check-connection-qr.mjs`
- `check-connections.mjs`
- `check-engine-dropdown.mjs`
- `check-file-picker.mjs`
- `check-folder-picker.mjs`
- `check-guides.mjs`
- `check-held-chat.mjs`
- `check-hold-to-speak.mjs`
- `check-monitored-command.mjs`
- `check-navigation-refresh.mjs`
- `check-notifications.mjs`
- `check-pairing-qr.mjs`
- `check-power-actions.mjs`
- `check-responsive.mjs`
- `check-screen-control.mjs`
- `check-screen.mjs`
- `check-settings.mjs`
- `check-setup.mjs`
- `check-unified-chats.mjs`
- `check-workspace-git.mjs`
- `check-workspace-persistence.mjs`
- `check-workspace.mjs`

Generator freshness and integrity checks passed: 9 generated surfaces, 108 links, 10 feature entries, package version/contents and asset validation. `git diff --check` passed. Dark UI screenshots were visually inspected; an unreadable primary label and empty error spacing were corrected. Existing theme variables remain in use.

## Limits

The original sweep used macOS/Chrome. The Windows follow-up below adds native Windows/Edge checks; Safari and physical phone behavior remain unverified by this work. Camera/audio and native input checks use the documented synthetic/inert sources. Real operating-system permission prompts, physical camera focus, actual phone camera UX, human audio quality and final manual stability approval remain manual checks. No new dependency was added. Installed npm copies need a later published update to receive these changes; a running source service needs a restart before its new backend is active.


## Windows follow-up, 27 November 2026

The owner’s actual Windows PC was reachable through its existing approved connection. The current source package was installed in an isolated temporary folder with install scripts disabled, separate server ports, test homes/state and Edge profile. No dependency was added to the product, and the installed service and owner’s connection configuration were not upgraded or reset.

Windows Node **24.21.0**, native Microsoft Edge **158.0.4370.33**:

- `test/native/check-pairing-windows.mjs` passed. It exercised all four ownership combinations, invalid-code state preservation, empty-room recovery after both sides created a QR, protection of populated networks, public-port advertisement and callbacks in both directions.
- Native Edge passed actual QR screenshot/photo decoding from local Admin into the other computer’s Settings at **390×900** and **1280×900**. Both reached the connected-computers list, with the expected computer-access grant, no JavaScript exceptions and no horizontal overflow. Manual entry was opened and visually checked at both sizes.
- The first screenshot-based pairing attempt captured the wrong screen region; the harness now waits for paint and captures a full frame. The decoder correctly rejected the original image, and the corrected capture passed. This was a harness capture issue, not a successful pairing claim from the failed attempts.
- Visual inspection found text inputs using narrow intrinsic grid columns. The shared CSS now gives manual-entry fields the available width. Mac responsive checks passed again at all **14 sizes**, and all **5 static/hygiene checks** passed after this adjustment.
- `test/native/check-settings-windows.mjs` passed at **390×844** and **1280×900**: all six categories, footer, self-inclusive computer counts, repeated refresh without duplicate history, Back navigation, new QR connection choice, actual Windows apps/health/power metadata, unsupported AI sharing, login QR, cancellation, preview cleanup and no polling by hidden pages. The harness retains platform-specific unsupported power controls.

Both Windows reports recorded successful cleanup of their isolated servers, browser profiles and state. A final process audit checked the temporary installation before removing it. The original Windows service remained reachable and the existing approved login remained active. Windows QR tests used image files rather than a physical webcam; no owner camera/microphone, desktop capture, real power action, model request or service update was performed. The new flow is still local source work, not an npm update.

## Local room-controls follow-up, 27 November 2026

Local preview 3.0.3 addresses the owner's HTTP scanner and room-state report. It is not published to npm. Both live computers were inspected read-only; each room contained only its own computer. No live membership was changed during investigation.

The app now distinguishes no room, hosting and joined; phones are explicitly described as logged-in devices rather than room members. Create/Join/Leave are visible, populated-room joins guide the user through leaving, and a host can transfer or explicitly end a room. Ending requires confirmation and blocks concurrent joins; stale room confirmations are refused. Own-computer QR scans get a specific error. QR creation refreshes room status immediately.

On an actual insecure HTTP LAN origin, the browser check found no disabled live-camera button and successfully decoded a QR through the native-photo input (`accept=image/*`, `capture=environment`). It tested create/join/leave/end, cancellation, populated-room guidance and 320/390/1280 layouts. Separate API tests passed all four ownership choices, state preservation, create/leave/end, stale confirmation protection and host transfer. The full Mac runtime suite passed **994 tests: 991 passed, 3 platform-specific skips, 0 failures**; version/documentation checks passed separately after preview metadata changed. The existing QR-pairing browser test passed all three widths; the 14-size responsive sweep passed again. Settings and refresh/navigation checks were rerun. Active selection styles distinguish Scan QR from Show QR.

Physical phone-camera chooser interaction and the new room-controls UI on Windows remain manual/unverified for 3.0.3. The earlier native Windows/Edge results above cover 3.0.1. No room on the owner's Mac or Windows PC was created, joined, left, transferred or ended by these tests.

The final 844×390 landscape check exposed grid rows shrinking under the extra room summary. The room screen now uses content-sized grid rows and scrolls rather than overlapping controls. Settings passed again at 320×844, 390×844, 844×390 and 1280×844; the full 14-size responsive check also passed. The native-photo HTTP browser test and refresh/history regression passed.

## Ownership question and guided entry, 28 November 2026

Local preview 3.0.3 replaces the My computer checkbox. It is not published to npm, and the package version stays 3.0.3. Pairing now always starts AI-only. After a computer joins, only the computer that showed the QR or issued the code asks "*name* joined. Is this your computer?". The pending question is stored in that computer's `connections.json` as `ownershipQuestions: { deviceId: joinedAt }`. It survives reloads and restarts. It clears when the question is answered or when the computer leaves, is disconnected or the room ends. Answers use the existing ownership-confirmed `PATCH /api/connections/:id` with the member's `joinedAt`, so an answer from an old screen cannot apply to a later join. Room peers still receive HTTP 403, and a computer that left returns HTTP 404. Yes grants the joined computer access to the asking computer only. The joined computer sees "Waiting for *name* to confirm…" and then the answer, and can approve the other direction with Approve as my computer.

Enter connection details instead is now a guided entry with one real input per field. The code shows as ABCD EFGH and refuses 0, O, 1, I and L with a hint. The address uses a decimal keypad and a separate port, or a web address. A pasted connection line fills every field.

`npm test`: **1008 tests, 1005 passed, 3 platform-specific skips, 0 failed**. New API tests use real disposable servers to check four behaviours. Fresh pairings are AI-only even when an old client sends the removed flags. Only the host is asked. Yes grants one direction. The question survives a restart, clears on leave and refuses stale or departed answers. Unit tests cover the entry's typing, grouping, refused characters, paste and address rules. A documentation test refuses current guidance that asks people to select My computer before pairing.

Browser checks with installed Chrome passed: `check-pairing-qr.mjs` at 320, 390 and 1280 px, plus `check-code-boxes.mjs`, `check-settings.mjs`, `check-navigation-refresh.mjs`, `check-responsive.mjs`, `check-room-controls.mjs`, `check-connections.mjs` and `check-folder-picker.mjs`. The pairing check confirms the connect screen has no checkbox. It checks that the prompt appears on the host and never on the joiner. At 390 px the prompt persists across a host reload. At 320 px the host answers No, and at 390 and 1280 px it answers Yes and the joiner then approves the reverse direction. At 1280 px the pairing goes through typed and pasted manual details. No check found horizontal overflow.

Not verified: physical phone cameras and keyboards (iOS decimal and URL keypads, Android composition), Safari, and the new screens on Windows. `test/native/check-pairing-windows.mjs` was updated for the new flow but was not run on the Windows PC.
