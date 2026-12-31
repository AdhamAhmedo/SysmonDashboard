<p align="center">
  <img src="static/img/icon-256.png" alt="Sysmon Dashboard icon" width="120">
</p>

<h1 align="center">Sysmon Dashboard</h1>

<p align="center">
  A friendly, local web interface for <b>Microsoft Sysmon</b> on Windows.<br>
  Browse events, get alerts, and choose what Sysmon records, without reading raw logs or editing XML by hand.
</p>

<p align="center">
  <a href="https://github.com/AdhamAhmedo/SysmonDashboard/releases/tag/v2.29.1">
  <img alt="Version 2.29.1" src="https://img.shields.io/badge/version-2.29.1-2f75e8"></a>
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-Windows-0078D6">
  <img alt="Python 3.10+" src="https://img.shields.io/badge/python-3.10%2B-3776AB">
  <a href="https://github.com/AdhamAhmedo/SysmonDashboard/blob/main/LICENSE">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-green"></a>
  <img alt="No cloud" src="https://img.shields.io/badge/data-stays%20on%20your%20PC-555">
</p>

![Overview page](docs/screenshots/overview.png)
*Screenshots show sample data.*

## What it does

Sysmon writes a detailed diary of what happens on Windows: programs that start, network connections, DNS lookups, files created, registry changes. It has no screen of its own. **Sysmon Dashboard reads that diary and makes it easy to use.** It runs on your own computer and opens in your browser. No cloud, no account, no data leaves your PC.

| | |
|---|---|
| **Events** | Search the whole log, filter by type and time, zoom a timeline, open any event for the details, raw XML and related events. |
| **Windows logs** | Optional: see Security, System, PowerShell, Defender and other logs beside Sysmon. |
| **Alerts** | Rules that watch for things you care about, with about 50 ready-made rules (MITRE ATT&CK references), status and notes. |
| **Configuration** | Edit, validate, back up and apply the Sysmon configuration. Build rules without writing XML. |
| **Settings** | Options of the dashboard itself: update check, install updates, go back to the previous version. |
| **Export** | CSV or JSON. No personal details unless you tick the box. |

It is made for people learning Windows monitoring, students, IT support, SOC analysts, and anyone curious about what their own computer is doing.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/events.png" alt="Events page"><br><sub><b>Events</b>: search and filter the whole log</sub></td>
    <td width="50%"><img src="docs/screenshots/event-details.png" alt="Event details"><br><sub><b>Details</b>: every field, and which rule recorded it</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/alerts.png" alt="Alerts page"><br><sub><b>Alerts</b>: rules, status and notes</sub></td>
    <td width="50%"><img src="docs/screenshots/configuration.png" alt="Configuration page"><br><sub><b>Configuration</b>: edit, back up and apply</sub></td>
  </tr>
</table>

Open a section below for the details.

<details>
<summary><b>Quick Start</b></summary>

<br>

1. **Get Sysmon** from Microsoft: <https://learn.microsoft.com/sysinternals/downloads/sysmon>. Click *Download Sysmon* and unzip it, for example to `C:\Tools\Sysmon`.
2. **Get Python 3.10 or newer** from <https://www.python.org/downloads/> if you do not have it. In the installer, tick **Add python.exe to PATH**.
3. **Download this project** (green *Code* button, then *Download ZIP*) and unzip it, for example to `C:\Tools\SysmonDashboard`.
4. **Double-click `start.bat`.** When it asks *Restart as administrator?*, press **Y** and accept the Windows prompt. The first start sets itself up (it needs internet once). Your browser opens the dashboard.
5. Open **Configuration**, type the path to `Sysmon64.exe` and press **Install Sysmon with this configuration**.
6. Open a program, then go to **Events** and press **Refresh**. Your first events are there.

Keep the black window open while you use the dashboard. Close it to stop.

</details>

<details>
<summary><b>Installation</b></summary>

<br>

### What you need

* **Windows 10/11 or Windows Server.** Sysmon is a Windows tool. The dashboard also starts on other systems, but cannot read Sysmon events there.
* **Python 3.10 or newer.**
* **Sysmon** from Microsoft.
* A modern browser (Edge, Chrome, Firefox).
* **Administrator rights** to read the Sysmon log and to change Sysmon's configuration.

### 1. Download Sysmon

Sysmon is a free tool from the Microsoft Sysinternals suite. It is not included in this project.

1. Open <https://learn.microsoft.com/sysinternals/downloads/sysmon>.
2. Click **Download Sysmon** and save the ZIP file.
3. Unzip it to a folder you will keep, for example `C:\Tools\Sysmon`. It contains `Sysmon64.exe` (64-bit Windows, the usual choice) and `Sysmon.exe`.

### 2. Download the dashboard

Use the green **Code** button on the project page, then **Download ZIP**, and unzip it, for example to `C:\Tools\SysmonDashboard`. If you use Git, you can clone the repository instead.

### 3. Start the dashboard

Double-click **`start.bat`**. The first time, it:

1. checks for Python 3.10 or newer,
2. creates a private Python environment in the project folder,
3. installs the one requirement (Flask), which needs an internet connection once.

After that, starts are instant. Your browser opens <http://127.0.0.1:5000/>.

### 4. Run it as administrator

Windows only lets administrators read the Sysmon log and change a Sysmon configuration. Pick one way:

| Way | How |
|---|---|
| **Easiest** | Double-click `start.bat`. When it asks *Restart as administrator?*, press **Y**, then answer **Yes** in the Windows prompt. |
| **Right-click** | Right-click `start.bat`, choose **Run as administrator**. |
| **Desktop shortcut** | Double-click `Create Desktop Shortcut.bat` once. It puts a *Sysmon Dashboard* shortcut with the program icon on your desktop. The shortcut asks Windows for administrator rights each time. |
| **Terminal** | Open PowerShell as administrator (Start menu, type *PowerShell*, right-click, *Run as administrator*), then run the commands below. |

```powershell
cd C:\Tools\SysmonDashboard
py -3 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python app.py
```

You can check it worked: on the **Overview** page, **Monitoring** shows *Sysmon: Running*.

If you only want to look at the Configuration page, no special rights are needed. As an alternative to running as administrator for reading events, you can add your account to the **Event Log Readers** group and sign in again. Changing Sysmon's configuration always needs administrator rights.

### 5. Install Sysmon

You can do this from the dashboard or by hand.

**From the dashboard:** open **Configuration** and read the *Sysmon status* panel. In short: click **Save draft** (the *Balanced* configuration is already loaded), type the path to `Sysmon64.exe`, and press **Install Sysmon with this configuration**.

**By hand** (PowerShell as administrator, in the folder that contains `Sysmon64.exe`):

```powershell
.\Sysmon64.exe -accepteula -i "C:\Tools\SysmonDashboard\config\SysmonDashboard.xml"
```

The Configuration page shows this command with your real path in a copy box. Later changes are applied with `Sysmon64.exe -c <file>`, which the **Apply to Sysmon** button does for you. To remove Sysmon: `Sysmon64.exe -u`.

### Updating the dashboard

**Automatic update.** The update check is **off by default**. To use it, open **Settings** and turn on **Check for updates**. When a newer version exists, an **Update** badge appears in the header. Click it to read the release notes, then click **Download and install**.

The dashboard downloads the release from GitHub (HTTPS only), checks its SHA256 checksum, unpacks it into a temporary folder, installs new requirements if there are any, and starts the new copy once as a test. Only then does it ask for a restart. If you started the dashboard with `start.bat`, **Restart now** restarts it. Otherwise close the dashboard and start it again. The new files are put in place at that start.

* **If something fails**, the old version stays and the message says why.
* **Go back:** if something is wrong after an update, open **Settings** and the section **Something wrong after an update?**. **Go back to X** restores the previous version after a confirmation, and restarts. Going back does not undo requirements that were installed.
* **Your data is not touched:** `data/`, `config/SysmonDashboard.xml`, `config/backups/`, `config/applied/` and `exports/`. A copy of the previous program files is kept in `data/previous_version/`.
* **`start.bat` and `Create Desktop Shortcut.bat` are never replaced** by an update. If a release changes one of them, the update panel says so. Copy the new file from the release page by hand.

**By hand.** Download the new version and unzip it into a new folder. To keep your alerts and your draft, copy these from the old folder into the new one: the `data` folder, and from `config` the file `SysmonDashboard.xml` and the `backups` and `applied` folders. Start the new `start.bat`.

</details>

<details>
<summary><b>How to Use the Program</b></summary>

<br>

The pages are in the bar at the top. The **gear menu** (top right) opens **Settings**, **Help** and **About**. Settings has General, Logs, Help and About.

Words used in the dashboard:

| Word | Meaning |
|---|---|
| **Event** | One recorded action, for example "a program started". |
| **Event ID** | The number for the kind of event: 1 = program started, 3 = network connection, 11 = file created, 22 = DNS lookup, and so on. |
| **Rule** (alert rule) | A description of something to look for. |
| **Condition** | One comparison inside a rule, such as *Image contains powershell.exe*. |
| **Alert** | A notice that an event matched one of your rules. A reason to look closer, not proof of a problem. |
| **Configuration** | The XML file that tells Sysmon which events to record and which to skip. |

### Overview

Open alerts by severity come first. Below them: what is being read, events in total and in the last 24 hours, the alert monitor, events per hour, the latest activity and the recent open alerts. Click a number, an event or an alert to open it. On a desktop screen everything fits without scrolling.

### Events

![Events page](docs/screenshots/events.png)

Newest events first, one page at a time, so even a huge log stays fast.

* **Search** finds events containing **all** your words, in any order. Use "quotes" for an exact phrase. The whole log is searched, with a progress bar; **Stop** keeps the results so far. Pasting a date and time into the search box jumps to that moment.
* The bookmark button saves the search under a name, in groups if wanted. **Settings, Filters** lists the fields, operators and examples.
* The bottom bar shows the events **shown**, the **total**, and how many are **matching** the search, type and time. **Chart** hides the activity chart. **Stop** ends a running search. **Filter** and **Exclude** in the event details wait for **Search** (changeable in Settings).
* **Type** filters by one event ID or a group. **Time** offers recent periods, **Around a moment** (one exact time plus a tolerance), or a custom From/To, exact to the second.
* **Chart:** opens on the last 24 hours, with each day marked. Zoom, move and pick periods under it. Click a bar, or drag across several, to show those events; the rest stays visible, dimmed.
* **Loading style:** **Settings** offers Pagination, Infinite scrolling or Load more. Double-click a column edge to fit the column.
* **Go to a row:** type `#5000` in the search box.
* **Saved searches:** buttons beside the search box; a name like `Folder/Name` groups them.
* **Row colors:** choose the colors and their intensity in **Settings**.
* **Columns** shows and hides columns. **+** beside a field in the event details adds it as a column. Select a column title to move or hide it, drag a title to reorder, drag an edge to resize, or choose **Fit to screen**.
* **Click a row** for the details panel:
  * **Details:** a one-line description and every field, grouped. Words you searched for are highlighted. The **⋯ menu** has *Which Sysmon rule recorded this?*, *Copy fields* and *Copy raw XML*.
  * **Raw XML:** the log entry as Windows stored it.
  * **Related:** the same process, its parent and children, or everything near that moment.

![Event details](docs/screenshots/event-details.png)

### Alerts

![Alerts page](docs/screenshots/alerts.png)

* **Except when:** a rule can list exceptions; an event that matches any one of them raises no alert. **Add exception…** on an open alert fills in its program.
* A rule applies to **Sysmon**, **Windows** or both. Ready-made Windows rules (many failed logons, log cleared, new user account, new service, Defender detection) are off until added. The Security log needs **Run as administrator**.
* **Alerts** tab: every alert with event time, severity, status and rule. Click an alert to open its event. If Windows has already removed the event from the log, the **saved copy** is shown. Set a **status** (New, Reviewing, Resolved, Ignored) and a **note**.
* **Archive or delete.** Select alerts, then **Archive** keeps them on the Archive page. **Delete** removes the selected alerts for good, and asks first.
* **Rules** tab: your rules. **Rule library** has about 50 ready-made rules grouped by topic. Rules can be exported and imported as a file, which also moves them to another computer.
* **Check past events** tests your rules against events already in the log. A background monitor checks new events every 30 seconds while the dashboard runs.
* Matching ignores upper and lower case. For "one of" and "contains any of", separate values with `;`.

### Configuration

![Configuration page](docs/screenshots/configuration.png)

Edit, validate, save, back up and apply the Sysmon configuration. You work on a **draft**. **Nothing changes in Sysmon until you press Apply.**

* **What the draft records** says, per event type: everything, only matches, everything except matches, or nothing.
* **Rule Builder:** add rules without writing XML. Give your rules a **name**: the name is written into every event the rule records.
* **Which rule recorded an event?** Open an event, then **⋯ → Which Sysmon rule recorded this?** The rule is searched in the draft, in every configuration applied through the dashboard and in the backups, and you can view it, load it or remove it.
* **Backups** are made before each save (the newest 10 are kept): compare, restore or delete them. **Applied to Sysmon** lists every configuration applied through the dashboard (the newest 50 are kept).

### Export

CSV or JSON, with a time range and event type if wanted. By default only time, event ID, event type, record number and provider are written. **Include detailed information** adds computer, program, summary and every field, which can contain usernames, file names and command lines, so review the file before sharing it.

</details>

<details>
<summary><b>Windows logs</b></summary>

<br>

Off by default. Open **gear → Settings → Logs** and turn on **Windows logs**.

* The default logs are Security, System, Application, PowerShell and Windows Defender. Only important events are read from them, such as logons, new accounts, new services, cleared logs, PowerShell scripts and threat detections.
* **Add logs** lets you search, select several and review them. You can also remove several at once. An added log shows all its events.
* Each log is test-read before it is added. A log that cannot be read is not added, and the reason is shown.
* **Export** has the same choice of sources. **Overview** shows every source that is turned on.
* You can choose several Windows logs and several Sysmon event types at once.
* On the **Events** page, select the colored squares at the bottom to show or hide Sysmon or Windows, and filter by log.
* The search box also takes field filters, like Wireshark: `DestinationPort == 443`, `ip == 10.0.0.5 and process contains chrome`, `not user contains SYSTEM`. In the event details, **=** and **≠** beside a field add it to the filter.
* The count on **Events** shows shown / total. Point to it for the Sysmon and Windows totals. Select it for totals by event type.
* Sysmon rows and Windows rows have their own color, chosen in **Settings → Logs → Row colors**. The **Source** column can be hidden from **Columns**.
* The Security log needs administrator rights. A log that cannot be read is named on the page, and the others are still shown.
* PowerShell scripts appear only if Windows records them.

</details>

<details>
<summary><b>Configure Sysmon correctly</b></summary>

<br>

1. Open **Configuration**. The *Balanced* template is loaded as your draft. It records programs starting, new executables and scripts, startup entries, network and DNS, without drowning you in routine events. *Minimal* and *High-volume* templates are in the *Template* list.
2. Press **Save draft**. A backup of the previous draft is made automatically.
3. Type the path to `Sysmon64.exe` in the *Apply* panel.
4. First time: **Install Sysmon with this configuration**. Later: **Apply to Sysmon**. Both need administrator rights.
5. If Sysmon rejects the file, the reason is explained in plain words. A common cause is the **schema version**: your Sysmon only accepts configurations written for a version it understands. Press **Match schema version** and the draft is fixed in one click.
6. Check the result: the Sysmon panel says *Sysmon is running*. Open a program, then press **Refresh** on **Events**.
7. Make the log bigger if busy event types fill it quickly: *Event Viewer → Applications and Services Logs → Microsoft → Windows → Sysmon → Operational → Properties*. When it is full, Windows overwrites the oldest events. Alerts keep a saved copy of their event, so those survive.
8. For alerts: open **Alerts → Rules → Rule library**, add rules you care about, then press **Check past events**.

</details>

<details>
<summary><b>Troubleshooting</b></summary>

<br>

| What you see | What to do |
|---|---|
| Windows shows "Windows protected your PC" when you start `start.bat` | The file came from the internet and is not signed. If you downloaded it from this project's page, click **More info**, then **Run anyway**. |
| "Windows blocked access to the Sysmon log" | Start the dashboard as administrator (see *Installation*, step 4), or add your account to the **Event Log Readers** group and sign in again. |
| "Sysmon is not installed yet" or "log was not found" | Follow *Install Sysmon*. If it is installed, check that the service is running: `sc query Sysmon64`. |
| The log is empty | Sysmon only records after it starts, and only what the configuration allows. Open a program, then press Refresh. In **Configuration**, check *What this configuration records*. |
| "Administrator rights are required" when applying | Close the dashboard and start it again as administrator. |
| Sysmon rejects the configuration | Use **Match schema version** on the Configuration page. |
| The browser says the site cannot be reached | The black window must stay open. Start `start.bat` again. If port 5000 is busy: `start.bat --port 5001`. |
| `start.bat` says Python is required | Install Python 3.10 or newer from python.org and tick **Add python.exe to PATH**. Then start it again. |
| Few alerts appear | The rule's event type may not be recorded by your configuration, or its field names may not match. Use **Check past events** and compare with the fields in the event details. |
| Events disappear from the log | The Sysmon log has a maximum size. See step 7 of *Configure Sysmon correctly*. |

</details>

<details>
<summary><b>Privacy and security</b></summary>

<br>

* The server listens on **127.0.0.1 only**. It is not reachable from other computers.
* Requests whose `Host` is not localhost are refused, and cross-site write requests are refused. This protects against web pages trying to reach the dashboard through your browser.
* A strict **Content-Security-Policy** forbids external scripts and styles. Out of the box the dashboard makes **no external network requests**: no CDNs, no web fonts, no analytics.
* **Update check (off by default).** If you turn it on in Settings, the server (not your browser) sends a request to `api.github.com` each time it starts, once a day while it is running, and when you press **Check now**. GitHub can see your IP address. Nothing about your events, rules or computer is sent. Installing an update downloads files from `github.com` over HTTPS and checks their SHA256 checksum. A checksum from the same release shows that the download is complete, not who made it. If an update changes `requirements.txt`, pip also contacts the Python package index.
* Configuration XML is parsed with `DOCTYPE` and entity declarations refused. Backup and template names are checked against path traversal. Commands run without a shell, and only against files named `Sysmon.exe` or `Sysmon64.exe` on a local path.
* Private event details are not logged by the application. Alerts keep a copy of their event on your computer (you can turn this off in Alerts, ⋯ menu). Exports exclude personal details by default.
* Your data lives in `data/`, `config/SysmonDashboard.xml` and `config/backups/` (or in the folder named by `SYSMON_DASHBOARD_HOME`). All of it is excluded from Git.

Use the dashboard only on computers you own or are allowed to monitor.

</details>

<details>
<summary><b>Advanced options</b></summary>

<br>

```text
python app.py [--port 5000] [--no-browser] [--no-monitor]
```

| Setting | Purpose |
|---|---|
| `--port N` or `SYSMON_DASHBOARD_PORT` | Port to listen on (default 5000). |
| `--no-browser` | Do not open the browser automatically. |
| `--no-monitor` | Turn off background alert monitoring. |
| `SYSMON_DASHBOARD_HOME` | Folder for your data, configuration draft and backups (default: the project folder). Useful if the project lives in a read-only location. |

The Sysmon element and field knowledge is in `services/sysmon_schema.py`. If a new Sysmon version adds event types or fields, add them there and both the Rule Builder and the validator pick them up.

</details>

<details>
<summary><b>Known limitations</b></summary>

<br>

* **Windows behaviour was developed against a simulated event log.** Real systems can differ. If something behaves differently on your computer, please open an issue and include the message shown.
* The Rule Builder's field and condition lists follow Sysmon's public documentation (Sysmon 15.x era) and may lag behind newer versions. Sysmon always has the last word. **Show what this Sysmon supports** compares the two.
* Searching a multi-million-event log for rare text reads every event, so it can take minutes (there is a progress bar and a Stop button).
* The first chart of a very large log is counted in steps; a **+** marks a number that is still growing.
* The dashboard cannot stop Windows from overwriting the oldest events in the Sysmon log. It keeps copies of alerted events instead.
* The alert monitor runs only while the dashboard is running. It is not a Windows service.
* Windows localises some tool output. Detection uses numeric codes where possible, but non-English systems are less tested.
* Dark theme only.

</details>

<details>
<summary><b>Project layout</b></summary>

<br>

```text
app.py                      start-up and Flask app factory
start.bat                   Windows launcher (double-click); restarts the dashboard after an update
Create Desktop Shortcut.bat puts a shortcut with the icon on your desktop
version.py                  the one place the version number lives
requirements.txt            the one requirement: Flask
routes/                     HTTP endpoints (one file per page)
services/                   events, alerts and the rule library, configuration, export, Sysmon
  sysmon_schema.py          Sysmon event types, fields and conditions
  update_service.py         update check, download, checks, rollback
utils/                      paths, validation, security headers, time parsing, update apply step
.github/                    release workflow (builds the ZIP and publishes a GitHub Release)
templates/  static/         the web interface (css, js, img; no external resources)
config/examples/            Balanced, Minimal and High-volume Sysmon configurations
docs/screenshots/           the pictures in this README
data/  exports/             your data (created on use, never committed)
```

</details>

## Changes

See [CHANGELOG.md](CHANGELOG.md).

## License and credits

MIT, see [LICENSE](LICENSE).

Sysmon is a Microsoft Sysinternals product and is not included in this project. This project is not affiliated with or endorsed by Microsoft.
