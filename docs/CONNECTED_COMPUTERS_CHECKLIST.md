# Connected Computers: hand checks

These checks could not be run on the build machine (one Mac on macOS 14). Run them on real devices before 3.1.0 is published. Tick each one, and note the device, system and Pocket Dev commit next to it. [How it should work](UNIFIED_CONNECTIONS.md) · [Draft release notes](RELEASE_3.1.0.md).

Before you start: install the same build on every computer, set a different display name on each, and open **Settings → Connected computers** (or local Admin → **Devices & access → Connect or manage computers**).

## Mac to Windows through Quick Link

1. [ ] **Pair by link.** On the Windows PC, local Admin → **Invite a computer** → **Quick Link** → **Enable Quick Link** → **Create invite** → **Copy link**. Send it to the Mac, open it, choose **Open Pocket Dev**, then **Accept invitation**.
   Expected: both computers ask "Is this your computer?"; the Mac lists the PC with route **Quick Link**.
2. [ ] **Restricted first.** Answer **Someone else’s** on the PC. On the Mac, share Claude with the PC; on the PC, turn on **AI terminal access** for the Mac.
   Expected: the PC sees the Mac's Claude in New chat; the chat header says **AI from** Mac, **Working on** PC, **Terminal on**.
3. [ ] **Shared Claude `git clone`.** In that chat on the PC, ask Claude to `git clone` a small public repository into the project folder.
   Expected: an approval card names the PC ("Runs on <PC> (Windows 11)"); after **Allow once** the clone appears on the PC, not on the Mac.
4. [ ] **`npm install` and a build.** Ask it to run `npm install`, then the project's build.
   Expected: each command gets a card; output streams into the card; `node_modules` and the build output are on the PC.
5. [ ] **Cancel mid-build.** Start a long build and press Stop in the chat.
   Expected: the card ends at once. In Task Manager, no `node`, `npm`, `cmd` or `powershell` process from that build is left.
6. [ ] **Revoke mid-command.** Start a long command, then turn **AI terminal access** off on the PC.
   Expected: the command stops at once, the chat shows a card saying where to turn it back on, and Task Manager shows no orphaned processes.
7. [ ] **Full access.** Answer **Yes, it’s mine** on both computers.
   Expected: both show **My computer**; a new turn in the chat shows **Full access**, and Claude's own tools show cards that name the Mac.

## Windows to Windows

8. [ ] _Partly checked 14 Dec 2026 (`c898e28`): the Nearby flow (Connect, Accept, Codes match) works between a Mac and a Windows PC; two Windows PCs and steps 3 to 6 are still open._ Connect two Windows PCs on the same Wi-Fi from the **Nearby** tab (Connect, Accept, Codes match), then repeat steps 3 to 6 with one PC as the AI and the other as the workspace.
   Expected: same results as above; Windows Firewall asks once for Node.js on private networks.

## Linux

9. [ ] Install on a real Linux machine, connect it to the Mac by a **Same Wi-Fi** link and from **Nearby**, then run a shared command and Stop it.
   Expected: the join works both ways; the command runs as the Linux user and Stop leaves no process (`ps -ef | grep` shows none).

## Phones

10. [ ] **iPhone share sheet.** In Settings on an iPhone (logged in to the Mac), **Invite a computer** → **Share link**.
    Expected: the iOS share sheet opens with the link; Messages and WhatsApp show it as one tappable link.
11. [ ] **iPhone opens a link.** Tap an invitation link on the iPhone.
    Expected: the invitation page shows "<name> invited you"; **Copy invitation link** copies it; pasting it into **Join using an invite** on the iPhone joins the computer the iPhone is logged in to.
12. [ ] **Android.** Repeat 10 and 11 on an Android phone with Chrome.
    Expected: the same, with the Android share sheet.
13. [ ] **Phone camera.** On a phone over HTTPS (Quick Link), **Join using an invite** → **Scan QR code** and scan an invitation QR on another computer's screen.
    Expected: the camera opens and **Computer found** appears. On a plain Wi-Fi `http://` address it says **Camera unavailable** and **Choose QR photo** works instead.

## Networks and domains

14. [ ] **Two different Wi-Fi networks.** Put the two computers on different networks (for example home Wi-Fi and a phone hotspot) and invite by **Quick Link**.
    Expected: the join works; the Connection screen shows **Quick Link** current and **Local network** unavailable.
15. [ ] **Back on the same Wi-Fi.** Move them back to one network and wait a minute.
    Expected: the Connection screen switches to **Local network** without pairing again.
16. [ ] **Custom HTTPS domain.** Set up a custom domain in Admin → Internet, then **Invite a computer** → **Custom domain** → **Create invite** and join from a computer on another network.
    Expected: the link uses the domain; the join works; the route shows **Custom domain**.
17. [ ] **Quick Link restarts with a new address.** With two computers connected through Quick Link, turn Quick Link off and on in Admin on the inviting computer.
    Expected: the address changes; within about a minute the other computer reaches it again without a new invitation (**Connection interrupted** clears by itself).

## Discovery permissions

18. [ ] **macOS 15 Local Network prompt.** On a Mac running macOS 15 or later, start Pocket Dev for the first time and open the **Nearby** tab.
    Expected: macOS asks for Local Network permission for Pocket Dev (or Node.js); after **Allow**, nearby computers appear. After **Don’t Allow**, the tab says **No nearby computers found** and invitation links still work.
19. [x] **Windows Firewall and UDP 5353.** _Done 14 Dec 2026, commit `c898e28`: Windows 10 PC (existing Node.js rule, no change needed) and a Mac on macOS 14.5 found each other both ways on Nearby._ On a Windows PC with a fresh Node.js firewall rule, open **Nearby** while a Mac on the same Wi-Fi runs Pocket Dev.
    Expected: each sees the other. If not, note the firewall rule that fixes it (inbound UDP 5353 for Node.js, private networks).

## Test scripts to update

20. [ ] **Windows native pairing check.** `test/native/check-pairing-windows.mjs` still walks the old QR and code screens ("Connect another computer", Show QR, manual entry). Rewrite it for invitation links on the Windows laptop, where it can run.
    Expected: it pairs Admin and phone Settings by link at 390 px and 1280 px with no overflow and no JavaScript errors.
