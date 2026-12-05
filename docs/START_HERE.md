# Start with Pocket Dev

Run Pocket Dev on the computer you want to reach. Your phone needs only a browser. These steps cover version **3.0.3**, the current npm release.

## 1. Install

Check `node -v`. Install [Node.js 22+](https://nodejs.org/) if needed. Then run:

```bash
npm install -g @anisirji/pocket-dev
pocket-dev start
```

[Windows](windows.md) · [macOS](macos.md) · [Linux](linux.md) · [Beginner guide](INSTALL_BEGINNERS.md)

## 2. Set up

Guided setup opens on the first start, in local Admin on a Mac desktop or in the terminal. Approve only the tools and permissions you want. Keep internet access off until you need it. `pocket-dev setup` runs the guide again at any time.

## 3. Connect your phone

Keep the computer awake and online. Put the phone on the same Wi-Fi and scan the one-time login QR, or open the printed address and enter the password. Allow private-network firewall access if asked. `pocket-dev qr` prints a fresh login QR.

## 4. Work

- **AI Chat:** open **Chats** and continue a Claude Code or Codex conversation from your phone.
- **AI Sharing:** in **Settings → Connected computers**, connect a computer from the **Nearby** tab or send it an invitation link with **Invite a computer**. Every connection starts restricted; both computers then ask whether the other one is yours. Share a provider with one switch in **AI Tools**.
- **Workspace:** open a project once and use the editor, files, chat, terminal and Git together.

[All features](FEATURES.md) · [Sharing and limits](UNIFIED_CONNECTIONS.md) · [Use it away from home](GUIDE.md#use-it-away-from-home) · [Troubleshooting](GUIDE.md#troubleshooting)

Run `pocket-dev doctor` for diagnostics. Update with `pocket-dev update` or the **Update** button in local Admin.

## Before you rely on it

Version 3.0.3 was manually tested and approved by the owner on 30 November 2026. Some checks on specific devices, such as Safari, physical phone cameras and parts of Windows, are still open. Read the [verification page](FEATURE_VERIFICATION.md) and test the features you need on your own devices before you leave the computer.

What changed: [release notes](RELEASE_3.0.3.md). What is planned: [roadmap](ROADMAP.md).
