"""A tiny thread-safe time-based cache (avoids re-reading the event log on every refresh)."""
import threading
import time

_lock = threading.Lock()
_store = {}


def cached(key, ttl_seconds, producer):
    now = time.monotonic()
    with _lock:
        hit = _store.get(key)
        if hit and now - hit[0] < ttl_seconds:
            return hit[1]
    value = producer()
    with _lock:
        _store[key] = (time.monotonic(), value)
    return value


def clear_cache():
    with _lock:
        _store.clear()
