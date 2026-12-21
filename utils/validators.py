"""Small, strict input validators shared by the routes."""
from pathlib import PurePath
import re


class InputError(ValueError):
    """Raised for invalid user input; routes turn it into HTTP 400."""


def parse_int(value, name, default=None, minimum=None, maximum=None):
    """Parse an integer query/body value, raising InputError when it is invalid."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return default
    if isinstance(value, bool):
        raise InputError(f"{name} must be a whole number.")
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        raise InputError(f"{name} must be a whole number.") from None
    if minimum is not None and number < minimum:
        raise InputError(f"{name} must be at least {minimum}.")
    if maximum is not None and number > maximum:
        raise InputError(f"{name} must be at most {maximum}.")
    return number


def clamp_choice(value, allowed, default):
    """Return value as int if it is in allowed, otherwise default."""
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return number if number in allowed else default


def validate_backup_filename(value):
    if not isinstance(value, str) or not value.strip():
        return False
    if PurePath(value).name != value or value in {".", ".."}:
        return False
    return bool(re.fullmatch(r"[A-Za-z0-9_. -]{1,150}\.xml", value, re.IGNORECASE))


def validate_template_name(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[a-z0-9][a-z0-9-]{0,60}", value))
