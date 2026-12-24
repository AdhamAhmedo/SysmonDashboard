"""Background alert monitoring.

Every few seconds the monitor asks Windows only for events *newer than the last one it
processed* (the "watermark"), evaluates them against the alert rules and stores any
alerts. Because it follows record IDs instead of re-reading a fixed window, a burst of
events cannot slip through unseen, and events that arrived while the dashboard was
closed are processed the next time it starts.
"""
import threading
from datetime import datetime, timezone

from services import alert_service, event_service, log_reader, log_sources
from utils.log import log_problem

MAX_EVENTS_PER_CYCLE = 5000


class AlertMonitor:
    def __init__(self, interval=30):
        self.interval = interval
        self._thread = None
        self._stop = threading.Event()
        self.last_run = None
        self.last_error = None
        self.events_checked = 0
        self.alerts_created = 0
        self.watching = []

    def prime(self):
        """Note where each watched Windows log ends now, so a new rule sees what happens next."""
        watched = log_reader.watched(alert_service.load_rules())
        marks = alert_service.get_state().get("watermarks") or {}
        marks = {channel: mark for channel, mark in marks.items() if channel in watched}
        for channel, ids in watched.items():
            if channel not in marks:
                try:
                    marks[channel] = log_reader.newest(channel, ids)
                except event_service.EventLogError:
                    pass                      # reported by the next cycle
        alert_service.update_state(watermarks=marks)

    def _run_windows(self):
        """New events from the Windows logs the rules read. Returns (new alerts, problems)."""
        watched = log_reader.watched(alert_service.load_rules())
        self.prime()
        created, problems = 0, []
        for channel, ids in watched.items():
            try:
                marks = alert_service.get_state().get("watermarks") or {}
                if channel not in marks:
                    log_reader.newest(channel, ids)          # raises the reason
                    continue
                mark = marks[channel]
                if log_reader.newest(channel, ids) < mark:   # cleared: record numbers started again
                    mark = 0
                events = log_reader.read(channel, ids, after=mark, count=MAX_EVENTS_PER_CYCLE,
                                         newest_first=False, keep_raw=True)
                if events:
                    new = alert_service.evaluate_events(events)
                    mark = max(int(e["record_id"]) for e in events)
                    created += len(new)
                    self.events_checked += len(events)
                marks[channel] = mark
                alert_service.update_state(watermarks=marks)
            except event_service.EventLogError as error:
                problems.append(log_reader.problem(channel, error))
        self.watching = [log_sources.label(channel) for channel in watched]
        return created, problems

    def run_once(self):
        """One monitoring cycle. Returns the number of new alerts."""
        windows, problems = 0, []
        try:
            windows, problems = self._run_windows()
        except Exception as error:  # keep the monitor alive whatever happens
            log_problem("Alert monitor problem", error)
        self.alerts_created += windows
        sysmon = self._run_sysmon()
        rules = [r for r in alert_service.load_rules() if r["enabled"]]
        if self.last_error and not log_sources.load()["sysmon"] and not any(r["source"] != "windows" for r in rules):
            self.last_error = None          # Sysmon is not in use
        self.last_error = " ".join(filter(None, [self.last_error, *problems])) or None
        return windows + sysmon

    def _run_sysmon(self):
        self.last_run = datetime.now(timezone.utc).isoformat(timespec="seconds")
        try:
            state = alert_service.get_state()
            watermark = state.get("watermark")
            if watermark is None:
                # First start: begin with *new* activity; "Scan now" can inspect history.
                alert_service.update_state(watermark=event_service.latest_record_id())
                self.last_error = None
                return 0
            events = event_service.fetch_after(watermark, MAX_EVENTS_PER_CYCLE, keep_raw=True)
            if not events:
                newest = event_service.latest_record_id()
                if newest < watermark:  # the log was cleared: record IDs started again
                    alert_service.update_state(watermark=0)
                self.last_error = None
                return 0
            created = alert_service.evaluate_events(events)
            alert_service.update_state(watermark=max(int(e["record_id"]) for e in events))
            self.events_checked += len(events)
            self.alerts_created += len(created)
            self.last_error = None
            return len(created)
        except event_service.EventLogError as error:
            self.last_error = str(error)
        except Exception as error:  # keep the monitor alive whatever happens
            log_problem("Alert monitor problem", error)
            self.last_error = "The monitor ran into a problem and will try again."
        return 0

    def _loop(self):
        while not self._stop.is_set():
            self.run_once()
            self._stop.wait(self.interval)

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="alert-monitor", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()

    def status(self):
        return {
            "running": bool(self._thread and self._thread.is_alive()),
            "interval_seconds": self.interval, "last_run": self.last_run,
            "last_error": self.last_error, "events_checked": self.events_checked,
            "alerts_created": self.alerts_created, "windows_logs": self.watching,
        }


monitor = AlertMonitor()
