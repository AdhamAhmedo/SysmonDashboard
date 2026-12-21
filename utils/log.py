"""Technical details go to the terminal window; the interface only ever shows plain language."""
import logging

logger = logging.getLogger("sysmon_dashboard")


def log_problem(message, exc=None):
    logger.warning(message, exc_info=exc if exc is not None else None)
