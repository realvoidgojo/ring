"""Resolve references against the most recent displayed list of the right type."""
import re

LISTS = {
    "mail_list": "mail",
    "mail_search": "mail",
    "drive_search": "drive",
    "draft_list": "draft",
    "calendar_list": "calendar",
    "task_list": "task",
    "task_search": "task",
}
LABELS = {"mail": "email", "drive": "file", "calendar": "event", "draft": "draft", "task": "task"}
ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth".split()
ITEM = re.compile(r"(?:^| \| )(\d+)\. id=([a-zA-Z0-9_-]{1,256})(.*?)" r"(?= \| \d+\. id=|$)")
POSITION = re.compile(
    r"\b(" + "|".join(ORDINALS) + r"|last)\b"
    r"|\b(\d+)(?:st|nd|rd|th)\b"
    r"|(?:#|\bnumber\s+|\b(?:email|message|file|draft|event|one)\s+)(\d+)\b"
    r"|^\s*(\d+)[.):\-]\s+"
    r"|^(\d+)[.!?]?$"
)


def latest(history, family=None):
    selected = None
    for line in reversed(history):
        tool = re.fullmatch(r"Tool \[(\w+)\]: (.*)", line)
        if not tool:
            continue
        action, data = tool.groups()
        kind = action.split("_")[0]
        if family and family != kind:
            continue
        if (
            action.endswith("_read")
            or action.endswith("_create")
            or action in ("task_update", "task_complete", "task_reopen", "task_move")
        ) and selected is None:
            match = re.match(r"id=([\w-]+)(?: |$)", data) or re.search(r'"id"\s*:\s*"([\w-]+)"', data)
            if match:
                selected = match[1]
                family = kind
        if action in LISTS:
            return kind, ITEM.findall(data), selected
    return family, [], selected


def resolve(action, history, suggested):
    family = action.split("_")[0]
    _, items, selected = latest(history, family)
    request = next((x.removeprefix("You: ").strip() for x in reversed(history)
                    if not x.startswith(("Ring:", "Tool ["))), "")
    clicked = re.fullmatch(r"Read (email|Drive file|draft) reference: ([\w-]{1,256})", request)
    if clicked and action.endswith("_read") and family == {"email": "mail", "Drive file": "drive", "draft": "draft"}[clicked[1]]:
        return clicked[2]
    if suggested and re.fullmatch(r"[A-Za-z0-9_-]{1,256}", suggested):
        if re.search(r"(?<![\w@.+-])" + re.escape(suggested) + r"(?![\w@+-]|\.\w)", request) and (
            any(key == suggested for _, key, _ in items)
        ):
            return suggested
    text = request.casefold()
    target = re.split(r"\s+to\s+", text, maxsplit=1)[0]
    positions = list(POSITION.finditer(target))
    if positions:
        if len(positions) != 1 or not items:
            return None
        word, suffix_num, number, lead_num, bare = positions[0].groups()
        if word == "last":
            return items[-1][1]
        index = ORDINALS.index(word) + 1 if word else int(suffix_num or number or lead_num or bare)
        return next((key for n, key, _ in items if int(n) == index), None)
    # Match user words only. A model-picked key cannot break a tie.
    stop = set(
        "please can you read open show me the a an my email mail message draft drive file event calendar "
        "task tasks todo todos list complete completed done reopen mark finish finished "
        "from by about called named with subject titled one delete trash rename move to update change "
        "this that it pdf doc document here as actually ok okay now then also well just hey ring".split()
    )
    words = set(re.findall(r"\w+", target)) - stop
    if words and not words <= {"it", "that", "this"}:
        matches = [key for _, key, label in items if words <= set(re.findall(r"\w+", label.casefold()))]
        if matches:
            return matches[0] if len(matches) == 1 else None
        if items or not (selected and re.search(r"\b(it|that|this)\b", text)):
            return None
    if selected and re.search(r"\b(it|that|this)\b", text):
        return selected
    if len(items) == 1:
        return items[0][1]
    return None


def question(action):
    return f"Which {LABELS[action.split('_')[0]]} do you mean? Tell me its name or position in the list."


def quick_read(history):
    text = history[-1].lower().strip(" .!?")
    clicked = re.fullmatch(r"Read (email|Drive file|draft) reference: [\w-]{1,256}", history[-1])
    if clicked:
        return {"email": "mail_read", "Drive file": "drive_read", "draft": "draft_read"}[clicked[1]]
    if re.search(r"\b(?:and|then|summarize|summary|bullet|bullets|explain|reply|delete|trash|forward)\b", text):
        return None
    if re.match(r"^(?:please )?(?:open|read) (?:the )?(?:email|message|file|draft) ", text):
        family = "drive" if "file" in text.split()[:4] else "draft" if "draft" in text.split()[:4] else "mail"
        action = family + "_read"
        if resolve(action, history, ""):
            return action
    if not re.fullmatch(
        r"(?:please )?(?:read|open|show)(?: me)? (?:the )?(?:(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th)|last|#\d+|number \d+|that|this|it)(?: (?:one|email|message|draft|file|drive file))?|(?:email|message|draft|file) #?\d+)",
        text,
    ):
        return None
    family = next((k for k, v in LABELS.items() if v in text), None)
    if "message" in text:
        family = "mail"
    kind, items, selected = latest(history[:-1], family)
    if kind in ("mail", "drive", "draft") and (items or selected):
        return kind + "_read"
    return None


def target_label(action, key, history):
    family = action.split("_")[0]
    _, items, _ = latest(history, family)
    for number, item_id, details in items:
        if item_id == key:
            fields = re.findall(r'(?:subject|from|name|title|start)="([^"]*)"', details)
            return f"{LABELS[family].title()} {number}" + (
                " — " + " · ".join(fields) if fields else ""
            )
    return f"{LABELS[family].title()} ({key[:12]})" if key else None
