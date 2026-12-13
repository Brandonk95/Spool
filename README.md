# Spool

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img alt="Spool overview: two printers with their ink, toner and paper levels" src="docs/screenshots/dashboard-light.png">
</picture>

A self-hosted printer dashboard with SNMP toner/status monitoring, print job control, network scanning, Telegram and email alerts — plus a **simple mode**: a focused print screen for family members who just want to print without the admin dashboard. Runs as a single Node.js process or a single Docker container (CasaOS-ready).

<p align="center">
  <img width="30%" alt="Simple mode home screen: Hello, Mom! The printer is ready" src="docs/screenshots/simple-home.png">
  <img width="30%" alt="Simple mode with three photos ready to print, copies, sides and color" src="docs/screenshots/simple-print.png">
  <img width="30%" alt="Simple mode scan review: Page 1 scanned" src="docs/screenshots/simple-scan.png">
</p>
<p align="center"><em>Simple mode on a phone: home with ink levels, printing several photos, and scanning.</em></p>

> Spool was called PrintDash until December 2026. Based on [PrintDash by isuruwa](https://github.com/isuruwa/printdash) (MIT). Screenshots were taken in [demo mode](#demo-mode).

---

## Quick start (Docker / CasaOS)

The Docker image bundles everything: the app, CUPS for printing, SANE + sane-airscan for scanning, and LibreOffice so Word, Excel and PowerPoint files can be printed. Nothing needs installing on the host.

### Docker Compose

```bash
git clone https://github.com/Brandonk95/spool.git && cd spool
docker compose up -d --build
```

Open `http://SERVER_IP:3003` and sign in as `admin` with the `ADMIN_PASSWORD` from `docker-compose.yml` (default `admin123`; change it after first sign-in).

### CasaOS

The image `ghcr.io/brandonk95/spool:latest` is built for amd64 and arm64 on every push by the **Docker image** workflow (`.github/workflows/docker.yml`) and can be pulled without signing in.

1. Copy `casaos/docker-compose.yml`. (Using your own fork? Change the `image:` line to `ghcr.io/<your-username>/spool:latest` and set the package to **Public** under GitHub → *Packages* → *spool* → *Package settings*.)
2. In CasaOS: **App Store → + (Custom Install) → Import**, paste the file, and install.

   Sign in as `admin` / `admin123` and change the password.

Data lands in `/DATA/AppData/spool/` and scans in `/DATA/Documents/Scans`.

### Container notes

- **Host networking** is used so Spool can reach printers on your LAN (SNMP monitoring, network discovery). CUPS inside the container only listens on an internal socket, so it never clashes with a CUPS server on the host.
- **Volumes:** `/data` (users, printers, settings, sessions, scanner config), `/etc/cups` (print queues), `/scans` (scanned files).
- **USB printers:** uncomment the `devices` section in `docker-compose.yml`.
- **Smaller image:** `docker build --build-arg WITH_OFFICE=false .` drops LibreOffice (~400 MB); Office files then need to be saved as PDF first.

---

## Demo mode

No printer yet, or want to show someone how it works first? Turn on **Settings → Demo mode**. It adds two pretend printers, an office laser and a photo inkjet that's low on yellow ink, plus a pretend scanner. Everything works with them: supplies and alerts, the print queue (pause, resume, cancel), printing from the dashboard and from simple mode, and scanning, which returns a sample page. Nothing is actually printed. Your real printers keep working alongside the demo ones, and turning demo mode off removes them.

<p align="center"><img width="80%" alt="Print queue with a paused printer, waiting jobs and recent history" src="docs/screenshots/print-queue.png"></p>

## Simple mode

Turn on **Simple mode** for a user (Users → edit → *Simple mode*) and they get a focused print screen instead of the full dashboard:

1. A plain-language printer status: *"The printer is ready"*, *"The printer is out of paper — put more paper in the tray"*, *"The printer seems to be turned off"*.
2. A **Choose what to print** button (opens Photos / Files on a phone). Pick several photos or files at once; each can be removed before printing.
3. A preview, then copies, pages (all or a range like `1-3, 5`), one or both sides, color or black & white, and quality (Fast, Normal or Best). Photos get a size instead: whole page, 5 × 7, 4 × 6 or wallet, printed at real size on Letter paper with copies sharing a sheet. Sides, color, quality and photo size are remembered for next time. Choices the printer can't do are greyed out with a short reason, for example "This printer can only print on one side of the paper." The dashboard's Print page does the same.
4. *"Printing… your pages are coming out"* → *"All done!"*, with a **Stop printing** button in case of a mistake.

Below the buttons, **Ink and paper** shows each cartridge's level. When the printer needs attention, simple mode lists what to check step by step (power and Wi-Fi lights, stuck paper, an open door, paper, ink), with a **Check again** button. Tapping it opens the printer page: each ink in plain words (*"About half left · about 700 pages"*, *"Getting low"*) with the cartridge to buy, paper levels, and their own waiting prints, each with a **Stop** button (two taps, so nothing is stopped by accident). Other people's prints show only as a count.

<p align="center"><img width="300" alt="Simple mode printer page: paused printer with a Turn the printer back on button, ink levels in plain words, paper, and waiting prints with Stop buttons" src="docs/screenshots/simple-printer.png"></p>
 If the printer is paused (CUPS also pauses a printer by itself when it can't reach it), a **Turn the printer back on** button appears; simple-mode users can turn their own printers back on but can't pause them.

If the printer has a scanner, there's also **Scan a document**: choose color or black & white, scan, check the page, add more pages, then **Done** saves them as one PDF. From there they can **Save or send it** (the phone's share sheet: Files, Mail, Messages…) or **Print a copy**.

On a phone, the page offers a one-time tip for adding it to the home screen. On Android, once it's added, **Share → Spool** from any app (Gmail, Photos, Files) opens the file straight on the print screen.

No printer setup, queues or user management. Optional per-user settings: a display name (*"Hello, Mom!"*) and a fixed printer.

**No passwords:** on the Users page, click **Sign-in link** to get a link and QR code. Scan it with their phone (or open it on their computer) and they stay signed in for a year. Add it to the home screen and it works like an app. Making a new link turns the old one off; devices already signed in stay signed in.

The link is shown only once, so **Download QR code** saves it as a printable card with their name and three short steps. Text it to them, or use **Print card** to print it on any printer (it picks their own printer first) at full page, half page (5 × 7 in), quarter (3.5 × 4.9 in) or pocket size (2.5 × 3.5 in), with a dashed line to cut along. Anyone with the card can print as that person, so keep it somewhere private.

<p align="center">
  <img width="62%" alt="Sign-in link dialog with a QR code for Mom and a Download QR code button" src="docs/screenshots/sign-in-link.png">
  <img width="30%" alt="Downloaded sign-in card: Sign in to Spool for Mom, QR code and three steps" src="docs/screenshots/sign-in-card.png">
</p>

Admins can see exactly what a simple-mode user sees at `/simple`.

**Scans are private.** Each user sees, downloads and deletes only their own scans. Admins see all of them on the Scans page, with who made each one. Files that land in the scan folder some other way (for example the printer's own scan-to-folder) are visible to admins only.

---

## Features

### Printer Monitoring
- SNMP polling of networked printers (Canon, HP, and others)
- Toner/ink levels per cartridge with low-toner threshold alerts
- Estimated pages left per cartridge: from the printer if it reports pages, otherwise from the cartridge's rated yield at first, then from how many pages each 1% actually lasts on your printer
- Which cartridge or toner to buy for each supply (for example HP 67 Black, or HP 67XL for more pages), with a Shop link. Read from the supply name when the printer gives a part number, otherwise looked up from the printer model for common HP and Brother models. You can type your own for any printer in Edit printer
- Printer tools in Details → Tools: print a test page (colour bars, grey scale, fine lines, small text), clean the print heads when the printer accepts the command, and a link to the printer's own web page
- Email alerts through your own SMTP server (Settings → Email), with recipients set per printer: for example, your dad gets low-ink and out-of-paper emails for his printer only. Each printer picks which alerts it emails (low ink, paper, jams and errors, offline), and low-ink emails say which cartridge to buy
- Stuck prints are cancelled automatically after a set time (3 hours by default, Settings → Stuck prints), and whoever sent them sees a note the next time they open Spool
- Paper tray status and empty tray detection
- Jam, cover-open, and service alert detection
- Online/offline state with consecutive-failure debounce (avoids false alarms from transient SNMP timeouts)
- Page count tracking with history per printer
- Uptime display

<p align="center"><img width="80%" alt="Printer details panel showing ink and paper levels" src="docs/screenshots/printer-details.png"></p>

### Print Management (via CUPS)
- View all CUPS print queues and their current status
- Submit print jobs directly from the dashboard (file upload)
- Live and completed job history with job cancellation
- Pause/resume individual print queues
- Set default printer
- Discover IPP printers on the local network and add them to CUPS in one click

### Scanning (via SANE + Samba)
- Detect connected scanners via `scanimage`
- Trigger scans remotely from the dashboard
- Browse and download completed scan files
- Built-in Samba config helper — generates the `/etc/samba/smb.conf` snippet so Canon/HP printers can scan-to-folder directly to the server over SMB (`\\SERVER_IP\scans`)

### Printer Discovery
- SNMP subnet scan to auto-discover printers on your network
- Automatic local subnet detection
- IPP/CUPS discovery as an alternative to SNMP
- One-click add from scan results

### Alerts (Telegram)
- Instant notifications for low toner, paper empty, jams, offline, and back-online events
- Per-alert type toggles (enable/disable individually)
- Configurable toner threshold percentage
- Alert cooldown to prevent repeated notifications for the same condition
- Alert state persisted to disk — server restarts do not re-fire already-sent alerts
- Test message button to verify your bot token and chat ID

### Dashboard & Auth
- Modern responsive UI with light and dark themes, installable as an app (PWA)
- Role-based login — `admin` (full access) and `user` (print and scan)
- Per-user printer restrictions, simple mode, and one-tap sign-in links with QR codes
- Sessions survive restarts; login rate limiting
- Settings page with live Telegram configuration


---

## Running without Docker

### Requirements

- Node.js 18+
- Network access (SNMP, UDP 161) to your printers
- **CUPS**  for print queue management, job control, and IPP-based printer discovery
- **SANE** (`scanimage`) for scanner support
- **Samba** (`smbd`) if you want scan-to-folder from printer web UIs

***On Debian/Ubuntu:***

### 1. Installation

```bash
sudo apt update
sudo apt install -y cups cups-client sane-utils sane-airscan samba printer-driver-all
sudo usermod -aG lpadmin $USER

git clone https://github.com/Brandonk95/spool.git
cd spool
npm install
cp printers.example.json printers.json
cp settings.example.json settings.json
```

### 2. Run

```bash
npm start
```

Production (PM2):

```bash
pm2 start server.js --name spool
pm2 save

```

### 3. Dashboard

Open `http://SERVER_IP:3003`

**Default login**
```
Username: admin
Password: admin123
```

### 4. Add a printer

1.  Overview → **Add printer**
2.  Enter Name, IP address, Brand, SNMP community (`public`)
3.  Leave **"Create print & scan queue"** on
4.  Save

This creates:

-   SNMP monitoring entry
-   CUPS print queue: `lpadmin -p "<name>" -E -v ipp://<ip>/ipp/print -m everywhere`
-   SANE scan entry in `/etc/sane.d/airscan.conf`: `"<name>" = http://<ip>:80/eSCL, eSCL`

### 5. If auto-provisioning fails, add manually

CUPS:

```bash
lpadmin -p "PrinterName" -E -v ipp://192.168.x.x/ipp/print -m everywhere
lpstat -p
```

SANE — edit `/etc/sane.d/airscan.conf`, under `[devices]`:
```
"PrinterName" = http://192.168.x.x:80/eSCL, eSCL

scanimage -L
```

Name must match exactly in: Spool printer name, CUPS queue name, airscan.conf entry.

### 6. Add a user

1.  Users → **Add user**
2.  Enter a name, username and password, and pick a role
3.  For a parent: turn on **Simple mode**, then send them a **Sign-in link**

### 7. Enable scan-to-folder from the printer

1.  Scans → *Set up scan-to-folder* → copy the Samba config block
2.  Add to `/etc/samba/smb.conf`
```bash
systemctl restart smbd
```
3.  On printer web UI: Scan → Scan to Folder → `\\SERVER_IP\scans`



## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3003` | Web port |
| `DATA_DIR` | `.` (Docker: `/data`) | Folder for users, printers, settings, sessions and alert state |
| `ADMIN_PASSWORD` | `admin123` | Password for the first admin account (first start only) |
| `PUBLIC_URL` | — | Address used in sign-in links, e.g. `http://192.168.1.10:3003` (otherwise taken from the browser's address) |
| `CUPS_SERVER` | — | Use an external CUPS server instead of the bundled one (Docker) |
| `SCAN_DIR` | `/opt/scans` (Docker: `/scans`) | Where scans are saved |
| `UPLOAD_DIR` | system temp folder | Temporary upload folder |
| `AIRSCAN_CONF` | `/etc/sane.d/airscan.conf` (Docker: `/data/airscan.conf`) | sane-airscan config that new scanners are added to |
| `USERS_FILE`, `DATA_FILE`, `SETTINGS_FILE`, `ALERT_STATE_FILE` | inside `DATA_DIR` | Override individual file locations |

**Upgrading from v4:** existing `users.json`, `printers.json` and `settings.json` keep working in place. A fresh install now creates only the `admin` account (no default `user`/`user123`).

## License

MIT
