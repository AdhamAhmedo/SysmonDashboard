"""Background alert monitoring.

Every few seconds the monitor asks Windows only for events *newer than the last one it
processed* (the "watermark"), evaluates them against the alert rules and stores any
alerts. Because it follows record IDs instead of re-reading a fixed window, a burst of
events cannot slip through unseen, and events that arrived while the dashboard was
closed are processed the next time it starts.
"""
import threading
from datetime import datetime, timezone

from services import alert_service, event_service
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

    def run_once(self):
        """One monitoring cycle. Returns the number of new alerts."""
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
            "alerts_created": self.alerts_created,
        }


monitor = AlertMonitor()
