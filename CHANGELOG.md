# Changelog

## 2.29.1 - 2026-12-31

Small improvements to search, the event list and Load more.

### Added
- **Match Case:** **Aa** in the search box makes capital letters matter.
- **Chosen Event:** The event you open stays marked in the list.

### Changed
- **Words in Quotes:** Find the word on its own, not inside a longer word; this also applies to color rules that use quotes.
- **Load More:** At most 100 rows at a time; **Load previous** runs by itself one second after it comes into view.

### Fixed
- **Go to Row (#):** No longer stays inside a search that has no results.

## 2.29.0 - 2026-12-30

Add an exception straight from an alert.

### Added
- **Add Exception:** On an open alert, opens its rule with the program's full path filled in; nothing changes until you save.

## 2.28.0 - 2026-12-30

Rule exceptions.

### Added
- **Except When:** A rule can list up to 10 exceptions; an event that matches any one of them raises no alert.

## 2.27.0 - 2026-12-30

Simpler settings and a clearer empty archive.

### Added
- **Empty Archive:** An empty folder picture and a **Create archive** button.

### Changed
- **Events View:** **Apply** shows only when there is a change to apply.

### Removed
- **Search at Once Setting:** **Filter** and **Exclude** always add to the search box; **Search** runs it.

## 2.26.0 - 2026-12-30

A faster Load more, chart movement, quieter default alert rules and fixes.

### Changed
- **Load More:** Loads only when pressed, adds rows without rebuilding the list, reads the next part ahead and keeps the last three parts; **Load previous** brings earlier ones back.
- **Chart:** The arrows slide it; zooming no longer grows the bars from the bottom; **selection is earlier / later** goes to the selection.
- **Double Click on Empty Space:** Zooms only when several columns are selected, and then to them.
- **Default Alert Rules:** Normal Windows programs are left out of the noisiest rules. Rules added earlier do not change; remove and add them again.

### Added
- **Once per Program:** A rule can alert once per program every chosen number of minutes.
- **Operators:** **is none of** and **ends with none of**.

### Fixed
- **Go to Row (#):** Lands on the right row in a filtered list while new events arrive, and says when the list ends earlier.
- **Event Details:** Shows the row number in the whole list.
- **End of List:** Stays in view in wide tables; the height no longer changes at the bottom.
- **Columns in Infinite Scrolling:** Rows are all one height.
- **Chart:** A selection out of view still dims the bars; **No events in this period** no longer moves the chart.
- **Archive:** **No archives** is centred.

## 2.25.0 - 2026-12-29

Event colors are simpler to read and change.

### Added
- **Row and Text Color:** A rule can have a row color, a text color, or both.
- **More Built-in Colors:** Critical events such as process tampering, cleared logs and new services.

### Changed
- **Built-in Colors:** On until you change the color rules.
- **Rule List:** Each rule shows its filter and color; **⋮** holds on/off, colors, intensity, **Edit** and **Remove**.
- **Intensity:** Shows while you drag.
- **Add Rule:** Moved to the top. A rule with the same color pulses, in a list of five rows.

## 2.24.0 - 2026-12-29

Easier rule writing and a cleaner archive.

### Changed
- **New Rule:** Required fields have a **\*** and say what is missing; **Save rule** waits until they are filled. The first condition stays.
- **Unsaved Changes:** Closing a changed rule asks **Discard** or **Stay**.
- **Archive Views:** Two buttons, folders and list, at **All archives** only; the grid view is gone.
- **Archive Path:** Long paths stay on one line and are dragged sideways, with clearer arrows and a calmer current place.
- **Hover Texts:** No longer repeat what is already readable.
- **Reviewing Button:** Blue instead of yellow.

## 2.23.0 - 2026-12-29

Chart feedback and animation.

### Added
- **Zoom Limit:** The selection shakes when the chart cannot zoom further.
- **Empty Drag:** Dragging over empty columns shows **Nothing to select here**.

### Changed
- **Zoom Animation:** Zooming in spreads from the centre, zooming out draws in from the sides, and bars grow from the bottom.
- **Chart Labels:** The drag label sits higher and is see-through; the **before** and **after** labels are blue.

## 2.22.1 - 2026-12-29

Row numbers in filtered lists and with hidden numbers.

### Changed
- **Row Numbers:** Filtered and searched events keep their number from the whole list.
- **Go to Row (#):** In a filtered list, goes to that number, or the next match after it.

### Fixed
- **Hidden Row Numbers:** Going to a row shows its number, with faded numbers around it.
- **Settings Storage:** No more error when files move while their size is counted.

## 2.22.0 - 2026-12-29

A third loading style and event list improvements.

### Added
- **Load More:** Adds one part at a time, by itself near the end or with the button.
- **Column Fit:** Double-click a column edge to fit the column to its text.

### Changed
- **Loading Style:** The choices are now named **Pagination**, **Infinite scrolling** and **Load more**.
- **End of List:** Events removed from the log no longer leave empty rows; the list ends with **End**.

## 2.21.1 - 2026-12-29

Fixes for the chart, the event list, help and the archive.

### Fixed
- **Chart Double Click:** Works like **Zoom in**, centred on the clicked column, also an empty one.
- **Chart:** Selecting or clearing a selection no longer redraws it.
- **Continuous Scrolling:** Coming back to the list shows the same rows at once.
- **Columns in Continuous Scrolling:** Keep their own widths instead of all becoming equal.
- **Hidden Row Numbers:** No longer take the width of the numbers.
- **Help (?):** Shows above an open window, not behind it.
- **Long Archive Names:** The path keeps the beginning of the name.

## 2.21.0 - 2026-12-28

Events view settings and layout.

### Added
- **Events View:** Row size and column borders in **Settings**, with a preview and **Apply**.

### Changed
- **Settings Title:** Stays visible while scrolling.
- **Export Page:** Centred.

## 2.20.0 - 2026-12-28

A clearer Storage page.

### Changed
- **Drive Bar:** Free space, other files, Sysmon and each kind of data. Hover for the size; click to highlight.
- **Delete:** Alerts, the archive, rules, configuration files and settings need the word **delete**. Other data asks once.
- **List:** Only items that use space are shown.

### Added
- **Clean Now:** Removes temporary files and the program cache.
- **Program and Sysmon:** Their sizes, for information.

## 2.19.0 - 2026-12-28

Clearer color rules.

### Changed
- **True Colors:** A rule shows exactly the chosen color, with black or white letters. An intensity slider makes it softer. Older rules now use the full color.
- **Color Rules:** Each rule is painted with its color, has an on/off switch, and is dragged to change the order.
- **Add Rule:** A pop-up window with a live preview, your saved searches, your other rules and a warning for a color already used.
- **Removing:** Asks first.

### Added
- **Built-in Colors:** One switch in the three-dot menu, next to **Export** and **Import**.

## 2.18.0 - 2026-12-28

New rule opens in its own window.

### Changed
- **New Rule:** A pop-up window over the rules, with **Save rule** always in view. **Esc** closes it.
- **Applies To:** Near the top, with the same default as before.
- **More Options:** Opens from its whole line.

## 2.17.10 - 2026-12-28

Easier archives.

### Changed
- **Archive Dialog:** Name first, then an existing archive if wanted, or a new one inside another archive.
- **Status Buttons:** Reviewing, Resolved and Ignored each have a color.
- **Archive Page:** The current location is highlighted, and folders show as icons, a grid or a list.
- **Archive Menu:** Rename, Move and Delete are in a menu on each archive.
- **Long Names:** Kept inside tiles, the path and drop-down lists.

### Added
- **Force Delete:** An archive can be deleted with everything inside it, after a confirmation.

### Removed
- **Archive All:** Use **Select all**, then **Archive**.

## 2.17.9 - 2026-12-28

Smoother continuous scrolling.

### Fixed
- **Scrolling:** The list is updated in steps of rows, not at every row, and rows already drawn are used again.
- **Coming Back:** With continuous scrolling, the list returns to the same place without reading it again.

## 2.17.8 - 2026-12-28

Chart fixes on the Events page.

### Fixed
- **Double Click:** Zooms in directly, without selecting first.
- **Dragging:** The selected range stays correct when the chart refreshes or the pointer leaves it.
- **One Event:** Zooming out no longer collapses the chart to a single moment.
- **Selection Out of View:** It is named at the side instead of being drawn at the edge.

### Changed
- **Range Label:** Appears over the selected bars.
- **Animations:** The chart slides open and closed, and grows when zoomed or moved.

## 2.17.7 - 2026-12-28

Fixes on the Events page.

### Fixed
- **Open in Events:** The list now moves to the alert’s row, also when it is far down.
- **Coming Back:** With pages, the list returns as it was left, without a new search.
- **Total Box:** The click that closes it no longer opens anything else.
- **Column Dragging:** The list stays still while a column is moved.
- **Columns Menu:** It keeps its place when a column is selected.

### Changed
- **Empty Values:** Left blank.
- **Row Numbers:** Click **#** to hide or show them.
- **Details Title:** Stays on one line.
- **Chart Tooltips:** Without repeated click instructions.

## 2.17.6 - 2026-12-28

Longer alert lists and a better Archive.

### Changed
- **All Alerts:** The Alerts and Archive lists no longer stop at 500 or 2,000. More rows appear while scrolling.
- **Archived Alerts:** Click one to see its details on the Archive page.
- **Layout:** The list fills the screen, and the alert count sits in its lower corner.
- **Archive Dialog:** New archives are created at the top level. **New archive** and **Inside** are no longer listed.

## 2.17.5 - 2026-12-27

Opened alerts stand out, and a cleaner Alerts page.

### Changed
- **Open in Events:** The alert’s row is highlighted and its moment is marked on the chart.
- **Alerts Page:** No large title. **Open archive** is in the **⋯** menu. **Archive all** shows after selecting all.
- **Rule Library:** Reached from **New rule**, under **From library**.
- **Archive:** A clearer **Back** button and location path. Actions show only when something is selected.

## 2.17.4 - 2026-12-27

Chart clicks, tooltips and row numbers.

### Changed
- **Chart Columns:** One click selects the period. A double click also zooms in.
- **Tooltips:** A larger, easier to read design.
- **Row Numbers:** Click **#** to show long numbers in full, and again to go back.
- **Drag Handle:** On wide screens it sits in the chart controls row.
- **Empty Values:** Event details show **empty** too.

## 2.17.3 - 2026-12-27

More Events fixes.

### Changed
- **Total Box:** A tidy box on the right. Click outside or press Escape to close it.
- **Event Details:** **Previous** and **Next** are beside the title. With Pages, the position counts all listed events.
- **Chart:** While you drag, a small message shows the selected range.

## 2.17.2 - 2026-12-27

Chart selection and small Events fixes.

### Fixed
- **Chart Selection:** The bars now line up with the selected hours.

### Changed
- **Pages:** **Previous** and **Next**, and you can type a page number where it is shown.
- **Empty Values:** The list shows **empty** instead of a line.
- **Chart:** Double-click the drag handle to hide the chart.

## 2.17.1 - 2026-12-27

Small fixes.

### Fixed
- **Menus:** A long menu, such as **Columns**, now fits the screen and scrolls inside.
- **Settings:** **Start each new page at the top** shows only when **Pages** is chosen.

### Changed
- **Search Box:** The hover text is removed.

## 2.17.0 - 2026-12-27

Color the events that matter to you.

### Added
- **Event Colors:** **Settings, Colors**. A rule is a filter, a color, and **Row** or **Text**. The first match wins.
- **Examples, Export and Import:** Start from a few examples, or move your rules to another computer.

## 2.16.0 - 2026-12-27

See and clean what the dashboard stores.

### Added
- **Storage:** **Settings, Storage** shows the space used, with a circle chart.
- **Delete:** Choose what to delete. Each item says what it affects. Deleting everything needs the word **DELETE**.

### Good to Know
- **Sysmon:** Storage does not change Sysmon or Windows logs.

## 2.15.0 - 2026-12-27

A simpler Alerts page, now complete.

### Added
- **Rename:** Archives can be renamed.
- **Move to Alerts:** Archived alerts can go back to the Alerts list.

### Changed
- **New Rule:** A screen of its own with name, severity and conditions. The rest is under **More options**. **From library** opens the ready-made rules.

## 2.14.2 - 2026-12-27

Named archives on their own page.

### Added
- **Archive Page:** Open it with **Archive** on the Alerts page. Archives show as tiles and can be inside each other.
- **Naming:** Archiving asks for a name (the date is filled in) or an existing archive. You can also archive selected alerts.
- **Moving:** Move alerts and archives between archives. An empty archive can be removed.

### Changed
- **Show Archive:** The checkbox is replaced by the Archive page. Alerts archived before are under **Unsorted**.

## 2.14.1 - 2026-12-27

A simpler Alerts page.

### Changed
- **Tabs:** **Alerts** and **Rules**. Each shows only its own buttons and menu items.
- **Deleted Rules:** The Library tab is now **Deleted rules**, in the **⋯** menu on the Rules tab.
- **Empty List:** The select box and **Archive all** are hidden when there are no alerts.

## 2.14.0 - 2026-12-27

Saved searches as buttons, with folders.

### Added
- **Folders:** Save a search as **Folder/Name**. More slashes make folders inside folders.
- **Search Buttons:** Saved searches and folders sit beside the search box. What does not fit is under **»**.

### Changed
- **Saving:** One name field replaces the name and group fields. Searches with a group are now in a folder of that name.

## 2.13.0 - 2026-12-27

A new Events chart that keeps you oriented.

### Added
- **Day Labels:** Lines and names mark each day, down to hours, minutes and seconds when zoomed in.
- **Zoom and Periods:** **Zoom in**, **Zoom out**, arrows, the last 24 hours, 7 days, 30 days or all time, and a date picker.

### Changed
- **Selecting:** A chosen part stays lit and the rest stays visible but dimmed, with the time before and after it. **Deselect** clears it.
- **Chart Controls:** They move the chart only. The list changes when you select.
- **Bars:** Wider and more compact.

### Removed
- **Range Slider:** The zoom buttons replace it.

## 2.12.0 - 2026-12-26

Continuous scrolling, a new Events chart and a cleaner look.

### Added
- **Continuous Scrolling:** An option in **Settings**. You can scroll as far as the log goes; only the rows near the view are kept, so it stays quick.
- **Go to a Row:** Type **#5000** in the search box. It goes there at once; with search text it has to read up to that row.
- **Chart Range:** A slider and arrows under the Events chart. Drag across the chart to choose a period.
- **Color Intensity:** A slider beside the row colors.
- **Source Squares:** Select the colored squares to show or hide Sysmon or Windows, on **Events** and in the **Overview** chart.
- **Color Marker:** A new option for the colored mark at the start of each row. It is off.

### Changed
- **Events Chart:** It counts every event in the log, not only the newest 5,000. It opens on the last 24 hours, scales to the tallest bar, and a few events beside many stay visible.
- **Time Choice:** Exact times open in a small panel. **Reset** shows all time again.
- **Row Colors:** Stronger by default.
- **New Pages:** They start at the top. This can be turned off.
- **Overview:** The hourly chart has a scale, and each hour with events opens them. Alerts are shown with color instead of borders.
- **Versions:** The list in **Settings** can be closed.
- **Page Size:** The control is quieter.

### Fixed
- Choosing **Around a moment** before entering a time showed an error.

## 2.11.0 - 2026-12-26

A new Overview that puts open alerts first and fits on one screen.

### Added
- **Open Alerts:** A large band at the top of **Overview** counts alerts that are new or in review, by severity. Select a number to see them.
- **Events per Hour:** A chart of the last 24 hours.
- **About:** It is in the new gear menu.

### Changed
- **One Screen:** Overview needs no scrolling on a desktop screen.
- **Gear Menu:** It replaces the three dots at the top right.
- **Status Text:** It says what is being read, such as **Monitoring: Sysmon + Windows**.
- **Update Notice:** It shows the installed version and the new one, and what changes.
- **Recent Alerts:** Only open alerts are listed.
- **Sources:** Overview shows every source that is turned on. It no longer has its own switch.

### Removed
- **Overview:** The title, the Sysmon panel, the activity bars, the Windows logs table and the administrator notice.

## 2.10.0 - 2026-12-26

Choose your version.

### Added
- **Version List:** **Settings** lists every release with its notes. Install an older or newer one.
- **Stored Copies:** Versions saved on this computer are shown, can be installed without a download, and can be deleted.

### Changed
- **Deleted Releases:** A release removed from GitHub stays in the list as **No longer available**.
- **Update History:** It says **Changed**, as a version can now be older or newer.

## 2.9.0 - 2026-12-26

Keep your searches.

### Added
- **Saved Searches:** Save a search under a name, group it, and run it with one click.
- **Filter Reference:** **Settings, Filters** lists fields, operators and examples.

### Changed
- **Filters:** Every Sysmon field now works with every operator.

## 2.8.2 - 2026-12-26

Smaller and tidier pages.

### Changed
- **All Pages:** Text, buttons, boxes and tables are smaller.
- **Monitor State:** Alerts shows a status light and the time of the last check. The details show on hover.
- **Refresh:** Overview uses the same icon button as Events.
- **More Menu:** The three dots are upright, without a box.
- **Row Numbers:** The column is narrower.

## 2.8.1 - 2026-12-26

A denser screen and clearer filtering.

### Added
- **Column Order:** Drag a column title, or select it to move or hide the column.
- **Filter Marks:** A field used to filter, exclude or add a column stays marked.
- **Chart Height:** Drag the line under the chart.

### Changed
- **All Columns:** Every column can be hidden, including **What happened**.
- **More Room:** The top bar, bottom bar, buttons and rows are smaller.
- **Buttons:** Time is in the top row, and **Chart** is an icon.
- **Search at Once:** The event details stay open.
- **Alerts Page:** Smaller layout, with the monitor state beside the buttons.
- **Log List:** A long list of Windows logs scrolls in its own box.

### Fixed
- **New Alerts:** They appear sooner and on every Alerts tab. Events are checked every 10 seconds.

## 2.8.0 - 2026-12-25

Choose the columns you need.

### Added
- **Field Columns:** Select **+** beside a field in the event details to add it to the table. Delete it from **Columns**.
- **Column Widths:** Drag a column edge to resize it.
- **Fit to Screen:** All columns fit at once. Long text is cut and shows in full on hover.

### Changed
- **Columns Menu:** Shown and hidden columns are listed separately.

## 2.7.1 - 2026-12-25

A tidier Events page and calmer filtering.

### Added
- **Stop:** Any search can be stopped. What was found stays on the screen.
- **Search Setting:** Choose in Settings whether **Filter** and **Exclude** search at once.
- **Thin Scrollbars:** They grow under the pointer.

### Changed
- **Filter and Exclude:** The event details stay open, so several can be chosen before the search.
- **Bottom Bar:** Events per page, search progress and **Stop** are there now.
- **Buttons:** Time is a clock, **Refresh** is a green icon, **Reset** is beside it, and **Chart** shows an open or closed eye.
- **More Space:** Smaller margins, and no extra text above the chart.

### Fixed
- **Import Rules:** It now looks and works like the other menu items.

## 2.7.0 - 2026-12-25

A simpler Events page that fits one screen.

### Added
- **Exact Matches:** The bottom bar shows how many events match your search, type and time. A large log is counted in steps.
- **Search Progress:** A busy sign shows for every search, then **Done**.
- **Row Numbers:** Events and alerts are numbered.

### Changed
- **One Screen:** Only the event list scrolls. The counts and page buttons stay at the bottom.
- **Search:** Select the magnifier or press Enter to search.
- **Activity Chart:** It is smaller, and the **Chart** button hides it.
- **Top Bar:** It is lower on every page.

## 2.6.1 - 2026-12-25

Small fixes for alerts and search.

### Changed
- **Event Copies:** The dashboard explains why alerts keep a copy of their event, and asks before this is turned off.
- **Search:** **Searching…** appears as soon as a search starts.

### Fixed
- **Messages:** No more than three show at once.
- **Confirm Boxes:** A stray word no longer shows under the text.
- **Empty List:** The "no events" message no longer looks like something to click.

## 2.6.0 - 2026-12-24

Filter events by their fields.

### Added
- **Field Filters:** Type filters such as **DestinationPort == 443** in the search box. Combine them with **and**, **or**, **not** and brackets.
- **Filter from Details:** Use **=** or **≠** beside a field to show only it, or leave it out.
- **Windows Event Types:** Select one in the totals to show only those events.

### Fixed
- **Rule Switch:** The on/off switch for a rule shows one dot again.

### Good to Know
- Plain words search as before.
- Filters apply to the event list. The activity chart and totals do not change with them.

## 2.5.0 - 2026-12-24

Alerts now work with Windows logs too.

### Added
- **Windows Alerts:** Each rule applies to Sysmon, Windows or both.
- **Ready-made Windows Rules:** Many failed logons, event log cleared, new user account, new service and Defender detection. None is on until you add it.
- **Count Within a Time:** A rule can wait for a number of events in a set number of minutes.

### Changed
- **Conditions:** A rule with an event type no longer needs a condition.

### Good to Know
- Your current rules stay Sysmon rules.
- Windows rules watch from the time you add them. Use **Check past events** for older events.
- The Security log needs **Run as administrator**.
- **Save related events** is for Sysmon alerts only.

## 2.4.9 - 2026-12-24

See how many events you have, and hear about updates as soon as you start.

### Added
- **Totals on Events:** The count now shows **shown / total**. Point to it to see Sysmon and Windows apart.
- **Totals by Type:** Select the count to see each event type and log. Select a Sysmon type or a Windows log to show only that.
- **Counts in Menus:** The event type and log menus show how many events each one has.

### Changed
- **Update Check:** When checks are on, the dashboard now looks for a new version every time it starts. A new version appears at the top.

### Good to Know
- Totals follow the chosen logs, not the search, time or event type.
- A very large log is counted in steps. A **+** shows that counting is not finished.
- For Windows logs, the total covers the events the dashboard shows.

## 2.4.8 - 2026-12-23

Choose several things at once, and an Overview that follows your sources.

### Added
- **Several Choices:** Pick more than one Sysmon event type and more than one Windows log, on **Events** and **Export**.
- **Windows on Overview:** Each log now shows its events in the last 24 hours, its latest event and whether it can be read.

### Changed
- **Overview:** Sysmon cards appear only when Sysmon is part of the view. With Sysmon turned off, the top light says **Dashboard running**.
- **Export and Events:** Event types stay available when Windows logs are included. They apply to Sysmon events only.
- **Log Filter:** With **Both** selected, choosing Windows logs no longer hides Sysmon.
- **Look:** A smoother Sysmon / Windows switch and lighter row colors.

### Fixed
- Time text on a highlighted colored row is easy to read again.

## 2.4.7 - 2026-12-23

Overview and Export can now use Windows logs too.

### Added
- **Overview:** Choose **Sysmon**, **Windows** or **Both**. Latest activity shows the source of each event, and a new view counts activity by log.
- **Export:** Choose which logs go into the file, including a single Windows log. A **source** column is added when Windows logs are included.

### Good to Know
- If a chosen log cannot be read, the export says which one was left out.
- These choices appear only when Windows logs are on. Alerts still use Sysmon only.

## 2.4.6 - 2026-12-23

Sysmon and Windows events are easier to tell apart.

### Added
- **Row Colors:** With Windows logs on, Sysmon rows and Windows rows have their own color. A small key next to the event count shows which is which.
- **Your Colors:** Choose them, or turn row coloring off, in **Settings → Logs → Row colors**.

### Changed
- **Source Column:** You can now hide it from **Columns** to save space. A colored edge stays on each row, and pointing at a row shows its log.

## 2.4.5 - 2026-12-23

A clearer Settings page, and an easier way to choose Windows logs.

### Added
- **Log Picker:** Search the logs on your computer, select several at once, and review your choice before adding.
- **Log Check:** Each log is test-read before it is added. If it cannot be read, you see why and what to try.
- **Remove Several:** Select any number of logs and remove them together.

### Changed
- **Settings Page:** Centered, with **General**, **Logs**, **Help** and **About** on the left. Switches turn Sysmon and Windows logs on or off.
- **⋯ Menu:** Now holds **Settings** and **Help**. Settings is no longer in the top bar.

## 2.4.4 - 2026-12-23

The Events page can now show Windows logs beside Sysmon.

### Added
- **Windows Logs:** Turn them on in **Settings**. They are off until you do. You start with important events from Security, System, Application, PowerShell and Windows Defender.
- **Your Own Choice of Logs:** Remove any of them, or add another log from your computer.
- **Sysmon, Windows or Both:** A switch on the Events page, a log filter and a **Source** column show where each event comes from.
- **Sysmon Switch:** Sysmon events can be turned off separately.

### Fixed
- **Downloads:** `start.bat` and `Create Desktop Shortcut.bat` now come with the line endings Windows expects.

### Good to Know
- Reading the Security log needs administrator rights.
- The event type filter is for Sysmon events. Choose **Sysmon** to use it.
- Overview, Export and Alerts still use Sysmon only.

## 2.4.3 - 2026-12-23

Added a Settings page. The update options now live there, and going back to an older version is explained in plain words.

### Added
- **Settings Page:** A new **Settings** page in the menu holds the options of the dashboard itself. Update checking and installing moved there from Configuration.
- **"Something wrong after an update?":** A short, collapsed section in Settings explains why **Go back** exists: if the dashboard shows errors or behaves differently after an update, you can return to the version you used before. Your alerts, rules, configuration and exports are not changed.

### Changed
- **Configuration Page:** It now only shows the Sysmon configuration. The Updates box is no longer there.
- **Help and README:** Updated to point to **Settings** for updates and for going back.