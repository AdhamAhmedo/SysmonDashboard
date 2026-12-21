"""Turn the bytes a Windows console tool wrote into clean text.

Sysmon (and some other Sysinternals tools) write UTF-16 into pipes. Reading that as UTF-8 puts an
empty character after every letter, which looks like "S y s t e m". This module detects the
encoding instead of assuming one.
"""
import codecs
import locale


def decode_console(data):
    """bytes (or str) -> clean str with \\n line endings and no NUL characters."""
    if data is None:
        return ""
    if isinstance(data, str):
        text = data
    else:
        text = _decode_bytes(bytes(data))
    return text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "").lstrip("\ufeff")


def _decode_bytes(data):
    if not data:
        return ""
    if data.startswith(codecs.BOM_UTF16_LE) or data.startswith(codecs.BOM_UTF16_BE):
        return data.decode("utf-16", errors="replace")
    if data.startswith(codecs.BOM_UTF8):
        return data[3:].decode("utf-8", errors="replace")
    sample = data[:400]
    if sample.count(b"\x00") >= max(2, len(sample) // 4):   # many NULs: UTF-16 without a BOM
        even = sample[0::2].count(b"\x00")
        odd = sample[1::2].count(b"\x00")
        codec = "utf-16-be" if even > odd else "utf-16-le"
        usable = data[: len(data) - (len(data) % 2)]
        return usable.decode(codec, errors="replace")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        pass
    for codec in (locale.getpreferredencoding(False), "cp1252"):   # the legacy "ANSI" code page
        try:
            return data.decode(codec)
        except (UnicodeDecodeError, LookupError):
            continue
    return data.decode("utf-8", errors="replace")
