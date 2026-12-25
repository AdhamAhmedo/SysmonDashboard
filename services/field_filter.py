"""The search box: plain words, or field filters such as  DestinationPort == 443 && Image : chrome."""
import re

from services import event_service, sysmon_schema as schema
from utils.validators import InputError

TOKENS = re.compile(r""""[^"]*"|'[^']*'|\(|\)|==|!=|>=|<=|&&|\|\||[^\s()"'=<>!&|]+|[=<>!&|]""")
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_.]*$")
OPERATORS = ("==", "!=", ">=", "<=", "=", ">", "<", ":", "contains", "startswith", "endswith")

# Short names that are not event fields, and names that mean "any of these fields".
ALIASES = {"id", "event_id", "type", "process", "program", "user", "computer", "log", "source",
           "src", "dst", "proto", "details", "record_id", "ip", "port"}
ANY_OF = {"ip": ("sourceip", "destinationip", "ipaddress"), "port": ("sourceport", "destinationport", "ipport")}
FIELDS = set("""image commandline parentimage parentcommandline processid processguid parentprocessid
currentdirectory originalfilename company product description integritylevel parentuser hashes
sourceip sourceport sourcehostname destinationip destinationport destinationhostname protocol initiated
queryname queryresults querystatus targetfilename targetobject imageloaded signed signature pipename
sourceimage targetimage grantedaccess calltrace sourceuser targetuser rulename eventtype
targetusername subjectusername logontype ipaddress ipport servicename imagepath workstationname""".split())


# every field a Sysmon event type has is known too, so all operators work with it
FIELDS |= {field["name"].lower() for event in schema.builder_schema()["events"] for field in event["fields"]}


def tokens(text):
    result = []
    for token in TOKENS.findall(text):
        name, colon, rest = token.partition(":")
        if colon and NAME.match(name) and name.lower() in ALIASES | FIELDS and token[0] not in "\"'":
            result += [name, ":"] + ([rest] if rest else [])
        else:
            result.append(token)
    return result


def is_filter(parts):
    """True when the text uses filter syntax. Anything else stays an ordinary word search."""
    if "&&" in parts or "||" in parts:
        return True
    for name, operator in zip(parts, parts[1:]):
        if NAME.match(name):
            if operator in ("==", "!="):
                return True
            if operator.lower() in OPERATORS and name.lower() in ALIASES | FIELDS:
                return True
    return False


def _unquote(token):
    return token[1:-1] if len(token) > 1 and token[0] == token[-1] and token[0] in "\"'" else token


def _values(event, name):
    """The values a name stands for in one event; empty when the event does not have it."""
    if name in ("id", "event_id"):
        found = [event.get("id")]
    elif name == "type":
        found = [event.get("type_name") or schema.event_name(event.get("id"))]
    elif name in ("log", "source"):
        found = [event.get("log") or "Sysmon"]
    elif name in ("process", "program"):
        found = [event.get("process")]
    elif name in ("user", "computer", "src", "dst", "proto", "details", "record_id"):
        found = [event.get(name)]
    else:
        wanted = ANY_OF.get(name, (name,))
        found = [value for key, value in event.get("fields", {}).items() if key.lower() in wanted]
    return [str(event_service._flat(v)).casefold() for v in found if v not in (None, "")]


def _number(text):
    try:
        return int(text, 0)
    except ValueError:
        return None


def _comparison(name, operator, value):
    name, value = name.lower(), value.casefold()
    if operator in (">", "<", ">=", "<="):
        limit = _number(value)
        if limit is None:
            raise InputError(f"'{operator}' needs a number.")
        test = {">": int.__gt__, "<": int.__lt__, ">=": int.__ge__, "<=": int.__le__}[operator]
        return lambda e: any(n is not None and test(n, limit) for n in map(_number, _values(e, name)))
    if operator == "!=":                      # the field is there, and none of its values is this one
        return lambda e: bool(_values(e, name)) and value not in _values(e, name)
    if operator in ("==", "="):
        return lambda e: value in _values(e, name)
    check = {"startswith": str.startswith, "endswith": str.endswith}.get(operator, str.__contains__)
    return lambda e: any(check(v, value) for v in _values(e, name))


class _Parser:
    def __init__(self, parts):
        self.parts, self.at, self.highlight, self.negated = parts, 0, [], 0

    def peek(self, offset=0):
        index = self.at + offset
        return self.parts[index].lower() if index < len(self.parts) else None

    def take(self):
        self.at += 1
        return self.parts[self.at - 1]

    def either(self):
        options = [self.both()]
        while self.peek() in ("or", "||"):
            self.take()
            options.append(self.both())
        return lambda e: any(test(e) for test in options)

    def both(self):
        tests = [self.one()]
        while self.peek() not in (None, ")", "or", "||"):
            if self.peek() in ("and", "&&"):
                self.take()
            tests.append(self.one())
        return lambda e: all(test(e) for test in tests)

    def one(self):
        word = self.peek()
        if word is None or word in ("and", "&&", "or", "||", ")") or word in OPERATORS[:8]:
            raise InputError("The filter is not complete.")
        if word in ("not", "!"):
            self.take()
            self.negated += 1
            test = self.one()
            self.negated -= 1
            return lambda e: not test(e)
        if word == "(":
            self.take()
            test = self.either()
            if self.peek() != ")":
                raise InputError("A closing bracket is missing.")
            self.take()
            return test
        first = self.take()
        operator = self.peek()
        if operator in OPERATORS and NAME.match(first):
            self.take()
            if self.peek() is None or self.peek() in ("(", ")", "&&", "||"):
                raise InputError(f"A value is missing after '{first} {operator}'.")
            value = _unquote(self.take())
            # Event numbers and one-letter values would mark stray characters all over the details.
            if (not self.negated and operator != "!=" and operator[0] not in "<>" and len(value) > 1
                    and first.lower() not in ("id", "event_id")):
                self.highlight.append(value)
            return _comparison(first, operator, value)
        text = _unquote(first).casefold()
        if not self.negated:
            self.highlight.append(text)
        return lambda e: text in event_service._haystack(e)


def build(text):
    """(test, words to highlight) for the search text; test is None when there is nothing to search."""
    parts = tokens(text or "")
    if not is_filter(parts):
        words = event_service.parse_search_terms(text)
        return ((lambda e: event_service._matches_text(e, words)) if words else None), words
    if len(parts) > 100:
        raise InputError("The filter is too long.")
    parser = _Parser(parts)
    test = parser.either()
    if parser.at < len(parts):
        raise InputError("There is an extra closing bracket.")
    return test, parser.highlight
