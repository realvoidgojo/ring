"""Single-source typed tool registry with strict Pydantic argument schemas and policy metadata."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError


class ToolValidationError(ValueError):
    """Raised when a model or caller supplies an unknown, malformed, or unexpected tool argument."""


class StrictToolArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class EmptyArgs(StrictToolArgs):
    pass


class QueryArgs(StrictToolArgs):
    query: str = Field(min_length=1, max_length=2000)


class OptionalQueryArgs(StrictToolArgs):
    query: str = Field(default="", max_length=2000)


class ItemIdArgs(StrictToolArgs):
    id: str = Field(min_length=1, max_length=256)


class TaskListArgs(StrictToolArgs):
    query: str = Field(default="", max_length=2000)
    status: str = Field(default="", max_length=32)
    due: str = Field(default="", max_length=32)
    list_name: str = Field(default="", max_length=200)


class TaskCreateArgs(StrictToolArgs):
    title: str = Field(min_length=1, max_length=1000)
    description: str = Field(default="", max_length=4000)
    due_date: str = Field(default="", max_length=32)
    priority: str = Field(default="", max_length=16)
    list_name: str = Field(default="", max_length=200)


class TaskUpdateArgs(StrictToolArgs):
    id: str = Field(min_length=1, max_length=256)
    title: str = Field(default="", max_length=1000)
    description: str = Field(default="", max_length=4000)
    due_date: str = Field(default="", max_length=32)
    priority: str = Field(default="", max_length=16)
    status: str = Field(default="", max_length=32)


class TaskMoveArgs(StrictToolArgs):
    id: str = Field(min_length=1, max_length=256)
    list_name: str = Field(min_length=1, max_length=200)


class ReminderCreateArgs(StrictToolArgs):
    title: str = Field(min_length=1, max_length=1000)
    remind_at: str = Field(min_length=1, max_length=128)


class MemorySaveArgs(StrictToolArgs):
    text: str = Field(min_length=1, max_length=4000)


class DriveCreateArgs(StrictToolArgs):
    name: str = Field(min_length=1, max_length=512)
    body: str = Field(min_length=1, max_length=8000)


class DriveRenameArgs(StrictToolArgs):
    id: str = Field(min_length=1, max_length=256)
    name: str = Field(min_length=1, max_length=512)


class MailComposeArgs(StrictToolArgs):
    to: str = Field(min_length=1, max_length=320)
    subject: str = Field(min_length=1, max_length=998)
    body: str = Field(min_length=1, max_length=8000)


class DraftUpdateArgs(StrictToolArgs):
    id: str = Field(min_length=1, max_length=256)
    to: str = Field(min_length=1, max_length=320)
    subject: str = Field(min_length=1, max_length=998)
    body: str = Field(min_length=1, max_length=8000)


class CalendarCreateArgs(StrictToolArgs):
    name: str = Field(min_length=1, max_length=512)
    start: str = Field(min_length=1, max_length=128)
    end: str = Field(min_length=1, max_length=128)


class CalendarUpdateArgs(StrictToolArgs):
    id: str = Field(min_length=1, max_length=256)
    name: str = Field(min_length=1, max_length=512)


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    schema: type[StrictToolArgs]
    mode: Literal["read", "write"]
    category: Literal["personal", "memory", "drive", "mail", "calendar", "tasks"]
    requires_confirmation: bool
    requires_explicit_personal_intent: bool = False
    allow_empty_fields: tuple[str, ...] = ()
    field_descriptions: dict[str, str] | None = None

    @property
    def field_names(self) -> list[str]:
        return list(self.schema.model_fields.keys())

    def to_openai_tool(self) -> dict[str, Any]:
        properties: dict[str, Any] = {}
        required: list[str] = []
        descriptions = self.field_descriptions or {}
        for fname in self.field_names:
            properties[fname] = {
                "type": "string",
                "description": descriptions.get(fname, fname.replace("_", " ")),
            }
            if fname not in self.allow_empty_fields:
                required.append(fname)
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": {
                    "type": "object",
                    "properties": properties,
                    "required": required,
                    "additionalProperties": False,
                },
            },
        }


_TOOLS: tuple[ToolSpec, ...] = (
    ToolSpec(
        name="task_lists",
        description="List the user's Google Task lists (e.g. Ring, My Tasks).",
        schema=EmptyArgs,
        mode="read",
        category="tasks",
        requires_confirmation=False,
    ),
    ToolSpec(
        name="task_list",
        description="Retrieve tasks from Ring and synchronized Google Tasks lists. Supports optional filters.",
        schema=TaskListArgs,
        mode="read",
        category="tasks",
        requires_confirmation=False,
        allow_empty_fields=("query", "status", "due", "list_name"),
        field_descriptions={
            "query": "Optional keyword filter",
            "status": "Optional status filter: todo, in_progress, done, pending, or empty for all",
            "due": "Optional due filter: today, upcoming, or empty for all",
            "list_name": "Optional Google Task list name (e.g. Ring)",
        },
    ),
    ToolSpec(
        name="task_search",
        description="Search the user's tasks by natural language keywords.",
        schema=QueryArgs,
        mode="read",
        category="tasks",
        requires_confirmation=False,
        field_descriptions={"query": "Search words from task title or description"},
    ),
    ToolSpec(
        name="task_sync",
        description="Synchronize Ring tasks two-way with Google Tasks immediately.",
        schema=EmptyArgs,
        mode="read",
        category="tasks",
        requires_confirmation=False,
    ),
    ToolSpec(
        name="task_create",
        description="Prepare a task/to-do item for user confirmation. Only use when the user explicitly wants a task tracked.",
        schema=TaskCreateArgs,
        mode="write",
        category="personal",
        requires_confirmation=True,
        requires_explicit_personal_intent=True,
        allow_empty_fields=("description", "due_date", "priority", "list_name"),
        field_descriptions={
            "title": "Concise task title requested by the user",
            "description": "Optional task notes or details",
            "due_date": "Optional due date in YYYY-MM-DD format",
            "priority": "Optional priority: low, medium, or high",
            "list_name": "Optional Google Task list name (defaults to Ring)",
        },
    ),
    ToolSpec(
        name="task_update",
        description="Prepare edits to an existing task from earlier task results (requires confirmation).",
        schema=TaskUpdateArgs,
        mode="write",
        category="tasks",
        requires_confirmation=True,
        allow_empty_fields=("title", "description", "due_date", "priority", "status"),
        field_descriptions={
            "id": "Ordinal (e.g. 'second') or title words from recent task results",
            "title": "Updated task title (leave empty to keep current)",
            "description": "Updated notes (leave empty to keep current)",
            "due_date": "Updated due date in YYYY-MM-DD format (or 'clear' to remove)",
            "priority": "Updated priority: low, medium, or high",
            "status": "Updated status: todo, in_progress, or done",
        },
    ),
    ToolSpec(
        name="task_complete",
        description="Mark an existing task complete (requires confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="tasks",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or title words of the task to complete"},
    ),
    ToolSpec(
        name="task_reopen",
        description="Reopen a completed task back to todo (requires confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="tasks",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or title words of the task to reopen"},
    ),
    ToolSpec(
        name="task_delete",
        description="Permanently delete a task from Ring and Google Tasks (requires confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="tasks",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or title words of the task to delete"},
    ),
    ToolSpec(
        name="task_move",
        description="Move an existing task to another Google Task list (requires confirmation).",
        schema=TaskMoveArgs,
        mode="write",
        category="tasks",
        requires_confirmation=True,
        field_descriptions={
            "id": "Ordinal or title words of the task to move",
            "list_name": "Destination Google Task list name",
        },
    ),
    ToolSpec(
        name="reminder_create",
        description="Prepare a timed reminder for user confirmation. Requires an explicit user request and future RFC3339 timestamp with UTC offset.",
        schema=ReminderCreateArgs,
        mode="write",
        category="personal",
        requires_confirmation=True,
        requires_explicit_personal_intent=True,
        field_descriptions={
            "title": "What to remind the user about",
            "remind_at": "Future RFC3339 datetime with UTC offset",
        },
    ),
    ToolSpec(
        name="memory_save",
        description="Pin an explicit note to the user's memory graph. Only use when explicitly asked to save/pin to memory.",
        schema=MemorySaveArgs,
        mode="write",
        category="personal",
        requires_confirmation=True,
        requires_explicit_personal_intent=True,
        field_descriptions={"text": "Explicit note text to save"},
    ),
    ToolSpec(
        name="memory_search",
        description="Search the user's past saved conversations and explicit memories for recalled details.",
        schema=QueryArgs,
        mode="read",
        category="memory",
        requires_confirmation=False,
        field_descriptions={"query": "Search query for prior conversations or facts"},
    ),
    ToolSpec(
        name="drive_search",
        description="List recent Google Drive files (pass empty query '') or search Drive files by name/type (e.g. 'pdf').",
        schema=OptionalQueryArgs,
        mode="read",
        category="drive",
        requires_confirmation=False,
        allow_empty_fields=("query",),
        field_descriptions={"query": "Optional search keyword, file type like 'pdf', or '' for recent files"},
    ),
    ToolSpec(
        name="drive_read",
        description="Read text from a Google Drive file, Doc, or PDF referenced from earlier Drive results.",
        schema=ItemIdArgs,
        mode="read",
        category="drive",
        requires_confirmation=False,
        field_descriptions={"id": "Ordinal (e.g. 'third', '9th') or exact file name from recent Drive results"},
    ),
    ToolSpec(
        name="drive_create",
        description="Create a plain text file in Google Drive (requires user confirmation).",
        schema=DriveCreateArgs,
        mode="write",
        category="drive",
        requires_confirmation=True,
        field_descriptions={"name": "Filename", "body": "Plain text file contents"},
    ),
    ToolSpec(
        name="drive_rename",
        description="Rename a Google Drive file from earlier search results (requires user confirmation).",
        schema=DriveRenameArgs,
        mode="write",
        category="drive",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or file name from recent Drive results", "name": "New filename"},
    ),
    ToolSpec(
        name="drive_trash",
        description="Move a Google Drive file to trash (requires user confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="drive",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or file name from recent Drive results"},
    ),
    ToolSpec(
        name="mail_list",
        description="List the user's most recent Gmail emails.",
        schema=EmptyArgs,
        mode="read",
        category="mail",
        requires_confirmation=False,
    ),
    ToolSpec(
        name="mail_search",
        description="Search Gmail emails by query, sender, or subject keywords.",
        schema=QueryArgs,
        mode="read",
        category="mail",
        requires_confirmation=False,
        field_descriptions={"query": "Gmail search query"},
    ),
    ToolSpec(
        name="mail_read",
        description="Read a specific Gmail message from earlier list/search results.",
        schema=ItemIdArgs,
        mode="read",
        category="mail",
        requires_confirmation=False,
        field_descriptions={"id": "Ordinal (e.g. 'third') or subject/sender words from recent email results"},
    ),
    ToolSpec(
        name="mail_trash",
        description="Move a Gmail email to trash (requires user confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="mail",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or subject/sender words from recent email results"},
    ),
    ToolSpec(
        name="draft_list",
        description="List existing Gmail drafts.",
        schema=EmptyArgs,
        mode="read",
        category="mail",
        requires_confirmation=False,
    ),
    ToolSpec(
        name="draft_read",
        description="Read a Gmail draft from earlier draft results.",
        schema=ItemIdArgs,
        mode="read",
        category="mail",
        requires_confirmation=False,
        field_descriptions={"id": "Ordinal or recipient/subject words from recent drafts"},
    ),
    ToolSpec(
        name="draft_create",
        description="Prepare a new Gmail draft for user confirmation.",
        schema=MailComposeArgs,
        mode="write",
        category="mail",
        requires_confirmation=True,
        field_descriptions={
            "to": "Exact recipient email address provided by the user",
            "subject": "Email subject line",
            "body": "Email body text",
        },
    ),
    ToolSpec(
        name="draft_update",
        description="Prepare an update to an existing Gmail draft for user confirmation.",
        schema=DraftUpdateArgs,
        mode="write",
        category="mail",
        requires_confirmation=True,
        field_descriptions={
            "id": "Ordinal or subject words of the draft to update",
            "to": "Recipient email address",
            "subject": "Updated subject",
            "body": "Updated email body",
        },
    ),
    ToolSpec(
        name="draft_delete",
        description="Delete a Gmail draft (requires user confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="mail",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or subject words of the draft to delete"},
    ),
    ToolSpec(
        name="mail_send",
        description="Prepare an outgoing email for explicit user confirmation before sending.",
        schema=MailComposeArgs,
        mode="write",
        category="mail",
        requires_confirmation=True,
        field_descriptions={
            "to": "Exact recipient email address provided by the user",
            "subject": "Email subject line",
            "body": "Email body text",
        },
    ),
    ToolSpec(
        name="calendar_list",
        description="List upcoming events from the user's primary Google Calendar.",
        schema=EmptyArgs,
        mode="read",
        category="calendar",
        requires_confirmation=False,
    ),
    ToolSpec(
        name="calendar_create",
        description="Prepare a new Google Calendar event for user confirmation.",
        schema=CalendarCreateArgs,
        mode="write",
        category="calendar",
        requires_confirmation=True,
        field_descriptions={
            "name": "Event title",
            "start": "RFC3339 start datetime with UTC offset",
            "end": "RFC3339 end datetime with UTC offset",
        },
    ),
    ToolSpec(
        name="calendar_update",
        description="Rename an existing Google Calendar event from earlier calendar results (requires confirmation).",
        schema=CalendarUpdateArgs,
        mode="write",
        category="calendar",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or title of the event", "name": "New event title"},
    ),
    ToolSpec(
        name="calendar_delete",
        description="Delete a Google Calendar event from earlier calendar results (requires confirmation).",
        schema=ItemIdArgs,
        mode="write",
        category="calendar",
        requires_confirmation=True,
        field_descriptions={"id": "Ordinal or title of the event to delete"},
    ),
)

TOOL_REGISTRY: dict[str, ToolSpec] = {spec.name: spec for spec in _TOOLS}
FIELDS: dict[str, list[str]] = {spec.name: spec.field_names for spec in _TOOLS}
READ_ACTIONS: set[str] = {spec.name for spec in _TOOLS if spec.mode == "read"}
WRITE_ACTIONS: set[str] = {spec.name for spec in _TOOLS if spec.mode == "write"}


def get_tool_spec(name: str) -> ToolSpec:
    spec = TOOL_REGISTRY.get(name)
    if spec is None:
        raise ToolValidationError(f"Unsupported action: {name}")
    return spec


def openai_tools() -> list[dict[str, Any]]:
    return [spec.to_openai_tool() for spec in _TOOLS]


def check_argument_structure(spec: ToolSpec, raw_args: Any) -> dict[str, str]:
    """Validate that raw_args is a dict with only declared string fields and valid lengths."""
    if not isinstance(raw_args, dict):
        raise ToolValidationError("Tool arguments must be a JSON object")
    allowed = set(spec.field_names)
    unexpected = set(raw_args.keys()) - allowed
    if unexpected:
        raise ToolValidationError(f"Unexpected arguments for {spec.name}: {sorted(unexpected)}")
    out: dict[str, str] = {}
    for key, val in raw_args.items():
        if not isinstance(val, str):
            raise ToolValidationError(f"Invalid type for {spec.name}.{key}: expected string")
        if len(val) > 8000:
            raise ToolValidationError(f"Argument {spec.name}.{key} exceeds length limit")
        out[key] = val
    for opt in spec.allow_empty_fields:
        out.setdefault(opt, "")
    return out


def validate_strict_schema(spec: ToolSpec, args: dict[str, str]) -> dict[str, str]:
    """Run strict Pydantic model validation on resolved and policy-checked arguments."""
    try:
        model = spec.schema.model_validate(args)
    except ValidationError as exc:
        raise ToolValidationError(f"Invalid arguments for {spec.name}") from exc
    return model.model_dump()
