# Version 3.0.3 verification

| Item | Status |
| --- | --- |
| Implementation | Complete |
| Manual testing | Completed by the owner; release approved on 30 November 2026 |
| npm | 3.0.3 published as `latest` |
| GitHub release | Published |

npm 3.0.3 published as latest after the owner completed manual testing. It includes everything since 3.0.1 (3.0.2 was never published): explicit room controls, own-QR guidance, the HTTP QR-photo fallback, AI-only pairing with the ownership question, guided code entry and single-page AI sharing.

## What was tested

- The owner tested 3.0.3 by hand and approved it for release on 30 November 2026.
- macOS Chrome browser checks: QR pairing at 320, 390 and 1280 px, including a real insecure HTTP LAN origin, native photo input and real QR-image decoding; the ownership question on the computer that showed the QR; guided code entry by typing and pasting; room create, join, leave, transfer and end; Settings at 320 to 1280 px; two-server AI sharing, revocation, normal Chat, usage-limit fallback and Workspace provider lists.
- API tests with real disposable servers: AI-only pairing, the ownership question surviving a restart, one-direction grants, stale or departed answers refused, confirmed room ending, host transfer and preserved state on failed attempts.
- Native Windows 11 with Edge 158: Admin and the single-page AI Tools controls at 390×900 and 1280×900 (3.0.3); QR pairing and Settings (3.0.1).

Exact scopes, counts and earlier runs are in [VALIDATION.md](VALIDATION.md) and [QR_PAIRING_UI_VALIDATION.md](QR_PAIRING_UI_VALIDATION.md). Release notes: [RELEASE_3.0.3.md](RELEASE_3.0.3.md).

## Platforms

| Platform | Status |
| --- | --- |
| macOS | Best tested. The full automated suite and all browser checks run here. |
| Windows 11 | Main features tested on a real PC. Some 3.0.3 screens are not yet checked there; see the open checks. |
| Linux | Written and covered by automated tests. Not yet run on a real machine. |

## Features

Screenshots and GIFs show the actual shipping UI with isolated sample data. They prove the stated UI checks, not that every device, account or network is supported.

| Feature | Implemented | Demonstration scope | Device certification |
| --- | --- | --- | --- |
| [AI Chat](FEATURES.md#ai-chat) | Yes | Real conversation UI with scripted agent responses. The capture checks the continuation action; native account handoff still needs manual testing. | Open checks below |
| [AI Sharing](FEATURES.md#ai-sharing) | Yes | Two disposable servers on one Mac. The capture turns on Claude’s switch in the single-page AI Tools list, then opens New chat on the other computer with that shared source selected, and checks the AI-only access boundary. Physical cross-computer use and provider account permissions need manual testing. | Open checks below |
| [Workspace](FEATURES.md#workspace) | Yes | Actual editor saves, terminal output and Git Graph in a scratch repository. No private project is used. | Open checks below |
| [Smart Notifications](FEATURES.md#smart-notifications) | Yes | One toast and one sound-synthesis request verified for a repeated event ID. Output was muted; no external vendor push was sent. | Open checks below |
| [Remote Screen & Control](FEATURES.md#remote-screen--control) | Yes | Real control UI, approval and revocation, with a demo Workspace image and inert input adapter. No owner desktop pixels or OS input are captured. | Open checks below |
| [Camera & Audio](FEATURES.md#camera--audio) | Yes | Real WebRTC UI and packet flow with generated video/audio. No physical camera, private microphone recording or audible-quality claim. | Open checks below |
| [Developer Tools](FEATURES.md#developer-tools) | Yes | Real scratch files, PTY output, Git status and graph. No private project or external development port is exposed. | Open checks below |
| [Computer Management](FEATURES.md#computer-management) | Yes | Existing controls and health interface; platform-dependent readings stay available or unavailable as reported. No power action is executed. | Open checks below |
| [Connected & Self-hosted](FEATURES.md#connected--self-hosted) | Yes | Local/Remote share-address QR, then QR pairing between two disposable servers: guided code entry, the ownership question and Approve as my computer. No login QR, credential or real public tunnel is captured. | Open checks below |
| [Simple Setup & Help](FEATURES.md#simple-setup--help) | Yes | Actual graphical setup and existing contextual help. No installer, system permission dialog or password change is executed. | Open checks below |

## Not yet certified on specific devices

The owner’s manual approval covers the release as a whole. These device-specific checks have not been certified and remain known limitations:

1. Safari compatibility and a real phone on the intended network
2. Physical phone cameras for scanning an invitation QR, and iPhone and Android link handling (share sheet, the invitation page, copy and paste)
3. Invitation links, nearby discovery, the ownership question and shared AI commands between a Mac and a Windows PC, on Linux, across two Wi-Fi networks and through a custom HTTPS domain (see the Connected Computers checklist)
4. Windows physical camera, microphone and audible speaker playback
5. Native screen capture/input permissions, multiple monitors and host Stop on each supported target
6. Real provider sign-in, conversation handoff and authorized cross-computer AI with the intended accounts
7. External tunnel connectivity and real vendor browser-push delivery
8. Power controls on the intended hardware after saving work
9. macOS 15 Local Network permission and Windows Firewall UDP 5353 for nearby discovery

Review [current GitHub checks](https://github.com/anisirji/pocket-dev/actions) too. The earlier Windows hosted-runner ZIP test returned a file-root refusal even though the selected test passed on the owner’s Windows PC. Treat that runner discrepancy as unresolved until a fresh passing check establishes otherwise. Do not describe all CI as passing.

## Media and release boundaries

- Capture checks and SHA-256 hashes: [capture manifest](media/v3/capture-manifest.json).
- GIFs are silent. A sound-synthesis request or received RTP is not a human speech-quality test.
- Camera frames and desktop input use generated/inert sources in these assets. No private desktop or camera is recorded.
- No real public tunnel, subscription transfer, vendor push delivery or destructive power action is demonstrated.
- Generating documentation or the website never publishes a package or creates a release.
