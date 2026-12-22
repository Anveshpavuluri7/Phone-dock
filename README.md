<div align="center">

# 📱 Phone Dock

**Turn an old Android phone into a live, full-screen desk panel for your computer.**

System stats · now playing · weather · calendar · timers · notes · shortcut buttons · AI coding session usage.
Design the screen on your PC, and the phone shows it instantly. Everything stays local.

![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=nodedotjs&logoColor=white)
![Android](https://img.shields.io/badge/Android-5.0%2B-3DDC84?logo=android&logoColor=white)
![Kotlin](https://img.shields.io/badge/Kotlin-2.0-7F52FF?logo=kotlin&logoColor=white)
![Platforms](https://img.shields.io/badge/companion-Windows%20%7C%20macOS%20%7C%20Linux-4c6ef5)
![Cloud](https://img.shields.io/badge/cloud-none-success)

<img src="docs/screenshots/panel-home.png" alt="Phone Dock home page on a phone" width="860">

</div>

---

## Contents
- [Why Phone Dock](#why-phone-dock)
- [Screenshots](#screenshots)
- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Using it](#using-it)
- [Rules & webhooks](#rules--webhooks)
- [AI coding sessions](#ai-coding-sessions)
- [Security & privacy](#security--privacy)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)

## Why Phone Dock

Old phones make great second screens, but most "desk dashboard" apps need accounts, cloud relays or a factory-reset kiosk mode. Phone Dock does the opposite:

- **🔒 Local only.** No accounts and no cloud. The phone talks straight to your computer over **USB** (adb) or your **Wi-Fi**.
- **🛡️ Your phone's data stays untouched.** It installs like any normal app. No root, no device-owner mode, no reset. It only asks for network, vibration and keep-awake permissions.
- **🎨 Designed on your PC.** A drag-and-drop designer in the browser, synced to the phone in about a second.
- **🖥️ Cross-platform companion.** Windows, macOS and Linux (Node.js 18+).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/panel-ai.png" alt="AI usage and sessions page"><br><sub><b>AI page:</b> Claude Code / Codex usage, live sessions, and a "needs you" alert</sub></td>
    <td width="50%"><img src="docs/screenshots/panel-focus.png" alt="Focus page"><br><sub><b>Focus page:</b> pomodoro, timer, synced checklist and notes, upcoming events</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/panel-links.png" alt="Website links page"><br><sub><b>Links page:</b> open sites in a chosen browser and profile (for example, separate Gmail accounts)</sub></td>
    <td><img src="docs/screenshots/panel-photos.png" alt="Photo slideshow and weather"><br><sub><b>Photos page:</b> slideshow from a folder on your PC, current weather, 5-day forecast</sub></td>
  </tr>
</table>

**The designer** runs in your browser at `http://localhost:47810`:

<img src="docs/screenshots/designer-layout.png" alt="Designer layout editor" width="100%">

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/designer-actions.png" alt="Actions editor"><br><sub><b>Actions:</b> what each phone button does on the PC</sub></td>
    <td width="50%"><img src="docs/screenshots/designer-rules.png" alt="Rules editor"><br><sub><b>Rules & Webhooks:</b> "when this happens, do that" automation</sub></td>
  </tr>
</table>

> Screenshots use demo data.

## Features

### 34 widgets
| Category | Widgets |
|---|---|
| ⏰ Time | Clock, Analog clock, World clocks, Month calendar, Countdown, Agenda (.ics) |
| ⏱️ Timers | Timer with presets, Pomodoro, Stopwatch |
| 📊 System | CPU, Memory, GPU, Disks, Network, CPU cores, System summary |
| 🎵 Media | Now playing with controls, Volume |
| 🌤️ Weather | Current weather, Forecast (daily / hourly) |
| ✅ Productivity | Notes, Checklist (stored on the PC and synced everywhere) |
| 🔘 Controls | Shortcut button, Button grid, Page switcher, Website button, Website links |
| 🤖 AI | AI usage & quotas, AI sessions |
| ℹ️ Info | Alert feed, Webhook value, Text, Image, Photo slideshow |

### Highlights
- **Phone buttons control the PC:** open websites (in Brave, Chrome, Edge or Firefox, with a chosen profile), launch apps, run commands, open a terminal, lock the PC, turn the display off, change volume, and use media keys.
- **Buzz when it matters:** alerts with vibration patterns, for example when Claude Code is waiting for your permission.
- **Rules engine + webhooks:** switch pages, show alerts, vibrate, or run PC actions when events happen.
- **Phone clock follows the PC:** the phone uses your computer's time and time zone, so they always match.
- **The phone UI updates itself:** new widgets and fixes are pulled from the companion automatically, with no reinstall.
- **Old-phone friendly:** Android 5.0+, a ~870 KB APK, keeps the screen on, and shifts pixels to prevent OLED burn-in.

## How it works

```mermaid
flowchart LR
  subgraph PC["Your computer"]
    D["Designer UI<br/>localhost:47810"]
    C["Companion (Node.js)<br/>WebSocket hub · rules · actions"]
    P["Providers<br/>stats · media · weather · calendar · AI logs"]
    P --> C
    D <--> C
  end
  subgraph Phone["Old Android phone"]
    A["Phone Dock app<br/>full-screen WebView panel"]
  end
  C <-- "USB (adb reverse)" --> A
  C <-- "Wi-Fi (paired, token)" --> A
  W["Webhooks / scripts<br/>Claude Code hooks"] --> C
```

1. The **companion** runs on your PC. It collects data, serves the designer, and keeps a WebSocket open to every connected screen.
2. The **phone app** finds the computer automatically: USB first, then saved Wi-Fi addresses, then a UDP announcement the companion broadcasts on your LAN.
3. Over Wi-Fi, a phone pairs once with a **6-digit code**, then gets its own token.
4. The companion sends the **layout, data and state**, then streams every update. Tapping a button sends only an **id**; the PC decides what it does.

## Quick start

### 1. Run the companion
Install [Node.js 18+](https://nodejs.org), then:

```powershell
git clone https://github.com/Anveshpavuluri7/phone-dock.git
cd phone-dock\desktop
npm install
cd ..
.\start-windows.bat
```

On macOS/Linux, run `./start.sh`. The designer opens at **http://localhost:47810**.

Options: `--port 47810`, `--no-open`, `--local-only` (no Wi-Fi). Settings live in `~/.phonedock/`; set `PHONEDOCK_HOME` to move them.

### 2. Build the phone app
Pick one:
- **Command line** (Android SDK + JDK 17+): `cd android` then `.\gradlew.bat assembleDebug` (or `./gradlew assembleDebug`)
- **Android Studio:** open `android/` and click Run.
- **GitHub Actions:** the included workflow builds the APK as a downloadable artifact on every push.

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

### 3. Install it on the phone
- **Over Wi-Fi (no cable needed):** with the companion running, open `http://<your-pc-ip>:47810/get` in the phone's browser and tap **Download**. Type `http://` explicitly if your browser forces https.
- **Over USB:** turn on *USB debugging*, plug in, and click **Devices → Install / update app** in the designer.

### 4. Connect
- **USB:** connects instantly with no pairing (`adb reverse tcp:47810 tcp:47810`).
- **Wi-Fi:** pick your computer in the app and enter the 6-digit code from **Devices**.

Allow Node.js through the firewall on **private** networks the first time Windows asks.

### Start at login (Windows)
`start-hidden.vbs` runs the companion without a console window (log: `~/.phonedock/companion.log`). Put a shortcut to it in `shell:startup` and it starts every time you log in. The phone reconnects on its own within seconds.

## Using it

| Task | How |
|---|---|
| Add a page | **Layout → + Page**, then click an empty spot and set **Page name** |
| Add / move / resize widgets | Click a widget in the palette; drag to move; drag the corner to resize; Ctrl+Z undoes |
| Set the weather location | **Settings → Weather →** search your city and pick it |
| Photo slideshow | Add **Photo slideshow → Browse…** and pick a folder; tap the right/left side of it on the phone to skip |
| Open sites in a browser profile | **Website links** widget: one `Label \| address \| icon` per line, then choose **Open in** and **Browser profile** |
| Multiple Gmail accounts | Use `https://mail.google.com/mail/u/0/`, `/u/1/`, … for each account |
| Pause the companion | Stop the `node.exe` running `phonedock.js`, or close the app on the phone (stats are only collected while a screen is connected) |

## Rules & webhooks

A rule has the form **When** *event* (+ optional conditions) → **Then** *steps*.

- **Events:** `webhook`, `ai.attention`, `ai.done`, `timer.done`, `stat` (e.g. CPU > 90% for 30 s), `schedule`, `media.track`, `device.connected` / `device.disconnected`, `alert.ack`
- **Steps:** show alert, switch page, vibrate, run PC action, set webhook value, clear alerts. Texts support `{{field}}` templates.

Every webhook needs the secret shown in the Rules tab:

```powershell
curl.exe -X POST http://localhost:47810/api/v1/notify -H "X-PhoneDock-Secret: <secret>" -H "Content-Type: application/json" -d '{\"title\":\"Build failed\",\"level\":\"error\",\"vibrate\":\"attention\",\"page\":\"ai\"}'
```

| Endpoint (POST) | Effect |
|---|---|
| `/api/v1/notify` | Alert `{title, body, level, vibrate, ttl, page}` |
| `/hook/<name>` | Fires a `webhook` event for your rules |
| `/api/v1/goto/<page-id>` | Switch page |
| `/api/v1/vibrate` | `{pattern: short \| double \| long \| attention}` |
| `/api/v1/action/<action-id>` | Run a PC action |
| `/hook/push/<key>` | Update a *Webhook value* widget `{value, unit, title, sub, progress, color}` |
| `/hook/ai` | Report any AI tool's session `{tool, session, project, status, message, quota}` |
| `/hook/claude` | Claude Code hook receiver |

## AI coding sessions

- **Claude Code:** reads `~/.claude/projects/**/*.jsonl` locally. It shows sessions (project, title, model, tokens), today's and this week's usage, and the current 5-hour block with its reset time and burn rate. Set your own 5-hour token budget in Settings to get a % bar.
- **Instant "needs you" buzz:** paste the snippet from **Rules & Webhooks → Claude Code hooks** into `~/.claude/settings.json`.
- **Codex CLI:** reads `~/.codex/sessions/**/rollout-*.jsonl`, including its rate-limit percentages.
- **Any other tool:** `POST /hook/ai`.

Logs are read incrementally and never leave your machine.

## Security & privacy

- The designer and admin API answer **only on localhost**, with Host-header checks (against DNS rebinding) and a custom-header requirement on changes (against cross-site requests).
- Wi-Fi phones pair with a **one-time, rate-limited 6-digit code**, then use a **per-device token** you can revoke.
- Phone buttons send **only ids**; commands and URLs are defined on the PC, so a phone can't run arbitrary commands.
- Slideshow photos are served only from folders set in the designer, and only to paired screens.
- Webhooks require a secret; WebSocket connections from foreign web origins are rejected.
- The only internet request is weather (Open-Meteo, coordinates only), and it is off until you set a location.

## Tech stack

| Layer | Technology |
|---|---|
| Companion | Node.js 18+, plain JavaScript, [`ws`](https://github.com/websockets/ws), [`systeminformation`](https://systeminformation.io) |
| Media | Windows: WinRT media controls via PowerShell · macOS: AppleScript · Linux: `playerctl` (MPRIS) |
| Weather / calendar | [Open-Meteo](https://open-meteo.com) (no key) · built-in `.ics` parser with recurring events |
| Designer & panel | HTML, CSS, vanilla JS (the panel is ES2015 so it runs on old WebViews); no build step |
| Android app | Kotlin, full-screen WebView, no AndroidX, minSdk 21 / targetSdk 35 |
| Build | Gradle 8.10, Android Gradle Plugin 8.7, GitHub Actions |
| Storage | JSON files in `~/.phonedock` with atomic writes |

## Project structure

```
phone-dock/
├── desktop/                 # companion (Node.js)
│   ├── bin/phonedock.js     # CLI entry point
│   ├── src/                 # server, hub, rules, actions, browsers, photos, adb, discovery
│   │   └── providers/       # stats, media, weather, calendar, ai
│   ├── designer/            # designer web UI
│   └── test/smoke.js        # end-to-end tests
├── shared/panel/            # panel UI + widgets (served to browsers and bundled into the APK)
├── android/                 # Kotlin app + Gradle build
├── docs/screenshots/        # images used in this README
├── start-windows.bat        # start with a console window
├── start-hidden.vbs         # start in the background (used at login)
└── start.sh                 # macOS / Linux
```

## Development

```powershell
cd desktop
npm install
node bin/phonedock.js --no-open      # run the companion
node test/smoke.js 47810             # end-to-end tests against a running companion
```

- Panel changes in `shared/panel/` reach installed phones automatically on their next connection.
- Open `http://localhost:47810/panel/` in any browser to see the panel without a phone.
- The smoke test covers pairing, security guards, state sync, webhooks, Claude hooks, rules, layout sync, stats and media.

## Troubleshooting

| Problem | Fix |
|---|---|
| Red dot on the phone | The PC is off, not logged in, or on a different network |
| "Site can't provide a secure connection" | Type `http://` before the address, or temporarily turn off HTTPS-only mode |
| Phone not detected over USB | Use a **data** cable (not charge-only), set USB mode to *File transfer*, and accept the debugging prompt |
| Weather says "Set your location" | **Settings → Weather →** search and pick your city |
| A button shows an error | **Actions →** press **Test** on that action to see why |
| Panel looks broken after an update | Phone menu (tap the top-right corner or press Back) → **Use the app's built-in panel** |
| Widgets look unstyled on a very old phone | Update *Android System WebView* (Chrome 80+ needed) |

## Roadmap
- Album art in Now playing
- Home Assistant / MQTT widgets
- Auto-start the phone app when the phone is plugged in
- Signed release APKs on GitHub Releases

---

<div align="center"><sub>Built for desks with a spare phone in the drawer.</sub></div>
