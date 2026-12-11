# AutoBrowser

A desktop browser (Windows `.exe`) that **learns automations from your clicks**.
Open a website, press **Record**, use the site normally, then save it as a flow.
Everything runs **on your computer**: no AI, no cloud account, nothing sent anywhere. Build smarter flows
(loops over table rows, every page, conditions, login, Excel data) with point-and-click step tools, and
share flows as **plugin files** or reuse one flow inside another.

```
┌──────────────── Electron shell (.exe) ─────────────────┐
│  Next.js UI (glass chrome, recorder, flows, accounts)  │
│  Tabs = real Chromium pages, one isolated profile      │
│  per account (cookies & logins persist)                │
│  Recorder + replay engine (trusted human-like input)   │
└──────────────┬─────────────────────────────────────────┘
               │ localhost + secret token
┌──────────────▼──────────────┐
│ FastAPI backend (bundled)   │  SQLite: flows, runs, accounts
│ Encrypted vault (Fernet)    │  passwords, 2FA secrets
│ Excel / CSV / PDF data      │  all local, no network calls
└─────────────────────────────┘
```

## Using it

1. **Accounts** (person icon): create one account profile per login you want to automate. Each one is
   a separate browser profile with its own cookies. Add a saved login (site, username, password, optional
   2FA secret); everything is encrypted on your machine. You can also just open a tab as that account and log in by hand once.
   The session is kept.
2. **Record**: open the site, press **Record**, then click and type as usual. Each action becomes a step:
   - email/username fields become `{{account.username}}`, passwords `{{account.password}}`, 2FA fields `{{account.totp}}`,
     so one flow can log in as every account. What you typed is kept as a fallback: when the account the flow runs
     as has no saved login (e.g. the Default profile), the run types the username and password you typed while
     recording. The password is encrypted in the local vault, and the flow only holds a reference to it, so it is
     not in recordings, exports or plugin files. A step can also be set to *always type what I typed*.
     2FA codes expire, so without a saved 2FA secret the run pauses and asks you for the code.
   - **Pick table** grabs a whole table or repeated list (rows and columns). **Pick text** grabs one value.
3. **Add steps by hand** (no recording needed), see *Step tools* below. ➕ on a step adds the next one right after it.
4. **Save flow**. Then, under **Flows**, pick the accounts to run as and press **Run**.

Results (tables, text) are listed under **Runs** and can be exported as CSV or JSON.

### Getting details from every item of a list (record one, get all)
The price, stock or anything else is often only on each item's own page. Record it **once**:

1. On the list page, **Pick table** on any item. That captures every item and its link.
2. Click **one** item to open it, then **Pick text** on what you want (name the step, e.g. `price`).
3. Stop, then on the click step press **"Repeat the next steps for every item"**.

AutoBrowser opens every item: by its link, or by clicking its row on the list page when there is no link.
It runs your steps there and returns one table (`products_details`) with each item's list columns plus the values
you picked. Items that fail get `_status: failed` and the run carries on. **Undo** on the loop turns it back into the
original steps.

### Step tools: build any flow by pointing and clicking
**Recorder → Add a step**. *Pick on the page* tools ask you to click an element on the open page:

| Tool | Does |
|---|---|
| Click, Hover, Type text, Tick box | act on that element (Hover opens menus that open on mouse-over) |
| Read text, Read link | save its text, or the address a link points to (`href`; other attributes in the step) |
| Upload file, Download | file fields and download links (see below) |
| Wait for it | wait until it shows up |

Other tools: **Open address**, **Wait** (seconds), **Wait for text**, **Press key** (also combos like `Control+A`),
**Scroll**, **Go back**, **Close tab**, **Pause for me**, **Log in** and **Run a flow**.

- **Loops:** tick the steps (☐ on each card), then **For each row on the page** (steps on a row are scoped to each
  row), **On every page (pick Next)** (repeats, clicks Next, stops when there is no Next button) or **N times**.
  **Unwrap** on a loop undoes it.
- **Only if…** on any step: run it only when an element is (or isn't) on the page, the page shows some text, the
  address contains something, or a data column is empty / equals / contains a value.
- **▶ Test** on a step runs just that step on the open page, so you can check it before saving.
- **Note** on a step is just for you.

### Flows as plugins
- **Run a flow** step: use another saved flow as one step (e.g. a shared *Log in* flow). The flow page shows where a
  flow is used.
- **Flows → Export as plugin** saves a `.abflow` file with the flow and every flow it uses. Passwords, saved logins
  and your data rows are **never** included: only the steps and the data columns it expects.
- **Flows → Import plugin** adds it on another computer. The message tells you which data columns or login it needs.

### Filling websites from Excel, CSV or PDFs
1. **Data** (spreadsheet icon) → **Import** an `.xlsx`, `.xls` or `.csv` (pick the sheet and header row), or several **PDFs**:
   each PDF becomes one row. Fields come from fillable PDF form fields, or from rules you set: *after label*
   ("File number") or a regex. Everything stays local.
2. **Recorder** → *Data* → choose the file. Record one entry by hand using row 1. Values you type that match the row
   become `{{row.Column}}` automatically, and you can also pick a column on any step. Checkboxes are recorded as
   **set on / off** steps and can follow a column (yes / x / 1 / true / oui = ticked).
3. Steps before **"Repeats for each data row from here"** (e.g. logging in) run once; the rest run for every row.
   Move the marker with ↻ on a step.
4. **Flows → your flow → Data**: **link another file** by a shared column (like VLOOKUP), so a second Excel adds
   columns to the first. You can also filter rows (e.g. only where *Status* is empty), set a start row or maximum, and
   choose whether to stop at the first error.
5. **Run**: progress shows per row. Under **Runs** → **Excel**, you get your rows back with `_status`, `_message` and
   any values extracted per row (e.g. the confirmation number the site showed).

### Formatting values
Add a filter after any value: `{{row.Date | date:DD/MM/YYYY}}`, `{{row.Name | upper}}`, `{{row.Phone | digits}}`,
`{{row.Amount | number:2}}`, `{{row.City | default:"Rabat"}}`. Step cards have a **ƒ format…** menu and show a live
preview for the current row. Filters: `upper lower title trim digits nospace first last slice:a:b replace:"x":"y"
split:" ":1 pad:6 prefix:"+" suffix:"" default:"-" number:2 yesno:Oui:Non date:<format> parsedate:<input format>`.
Excel date numbers and day-first dates (31/12/2024) are understood.

### When a person is needed
- **Pause for me** step (Recorder → *Add "pause for me" step*): the run stops with your message, the tab comes to
  the front, the taskbar flashes and Windows shows a notification. Then choose **Continue**, **Skip this row**
  or **Stop**. Tick *only when a CAPTCHA is on the page* to pause only when needed.
- If a step fails while a **CAPTCHA** is visible (reCAPTCHA, hCaptcha, Cloudflare…), the run pauses by itself,
  and after you solve it and press Continue, the step is tried again.

### Results back into your file
After a data run, **Runs → Your file + results** saves your original Excel (formatting kept) or CSV with
`AutoBrowser status`, `AutoBrowser message` and anything picked up per row (e.g. the reference number). The
save dialog starts at the file's original location. **Re-run N failed** repeats only the rows that failed or were
skipped. Statuses are also kept in the data source, so the flow option **skip rows already done** works across runs.

### Pop-ups, uploads and downloads
- Windows and tabs opened by the site (payment, confirmation, print pages) are followed by recordings and
  runs, and they return to the original page when the pop-up closes. The link between the two pages is kept,
  so sites that talk to their pop-ups keep working.
- **Upload:** choosing a file in a site's file field is recorded as an upload step. Set a full path, choose files
  with 📂, or use a column. PDF data sources provide `{{row.file_path}}`, so each row can upload its own PDF. No
  file dialog opens during runs.
- **Download:** a click that downloads a file is recorded as a download step. Name the file per row, e.g.
  `receipt_{{row.Case ID}}` (the site's extension is kept). Files go to `Downloads\AutoBrowser\<flow name>` or a
  folder you choose, and the saved path is added to the row's results.

### Templates you can use in values
`{{account.username}}` `{{account.password}}` `{{account.totp}}` `{{today}}` `{{now}}` `{{row.<column>}}` (inside a row loop) `{{vars.<name>}}` (results of earlier extract steps)

## Browser engine: built-in Chromium or Firefox

AutoBrowser's own tabs are Chromium (Electron can only embed Chromium). You can also use **Firefox**:

- **Settings → Browser engine → Install Firefox engine** downloads Playwright's Firefox build (~95 MB) once.
- Pick Firefox as the **default** for new tabs, or per account (**Accounts → Browser**). Each Firefox account keeps
  its own profile, logins and cookies.
- Firefox opens in **its own window** next to AutoBrowser. The tab bar shows it with an `FF` badge, and
  **Show Firefox window** brings it forward. Recording, Pick table/text, step tools, runs and Excel/PDF data
  all work the same as with the built-in browser.
- Sites see a normal Firefox: real Firefox user agent and `navigator.webdriver === false`.

## Staying under the radar

What AutoBrowser does so sites see an ordinary Chrome:

- Chrome user agent **and** matching client hints (`Sec-CH-UA*`, `navigator.userAgentData`) for the Chromium version it ships.
- `navigator.webdriver === false`, `window.chrome` present, notification permission consistent; patched functions report `[native code]`.
- **No DevTools protocol and no webdriver** during runs: clicks and keys go through Chromium's native input path, so events are
  `isTrusted`. Mouse paths are curved, click points vary, and typing has natural rhythm; the **speed** is adjustable in Settings.
- Recorder and replay code runs in an **isolated world** that page scripts can't see.
- One persistent profile per account, with optional per-account **proxy** (`http://user:pass@host:port`, `socks5://…`).

No automation tool is undetectable. Sites with strong bot protection, CAPTCHAs or behavioural scoring can still notice it.
Use it on accounts you own and within each site's terms.

## Development

Requirements: Node 20+, Python 3.11+.

```bash
npm install            # root helpers (concurrently, wait-on)
npm run setup          # installs frontend + desktop + backend deps
npm run dev            # Next.js dev server + Electron (backend starts automatically)
npm test               # backend unit tests
npm run test:e2e       # builds the UI, launches the real app, records + replays on a demo site
```

In dev the Electron app starts the backend with your system `python` (or `backend/.venv` if present).

## Building the Windows .exe

On Windows (PowerShell):

```powershell
./scripts/build-windows.ps1
```

This produces `desktop/release/AutoBrowser Setup <version>.exe` (installer) and
`desktop/release/AutoBrowser-<version>-portable.exe`. The GitHub Actions workflow
`.github/workflows/build.yml` runs the tests and builds both executables on every push (download them from the run's artifacts).

## Layout

```
backend/    FastAPI app (flows, runs, accounts vault, data, plugins), PyInstaller spec, tests
frontend/   Next.js UI (static export, loaded by Electron from app://autobrowser)
desktop/    Electron main process, page preload (stealth + recorder + DOM engine), replay runner
scripts/    build-windows.ps1
```

Data lives in `%APPDATA%\AutoBrowser\data` (database, vault key). Browser profiles live in Electron's userData folder.
