"""Tool registry: deterministic, DB-backed functions the agent may call.

Every execution is timed and persisted as a ToolExecution row before its
output is used. Unknown tools / unexpected arguments are rejected, never
silently ignored. AI-generated IDs are never accepted as arguments.
"""

import logging
import re
import time

from ..enums import AgentState, ToolExecutionStatus
from ..models import AgentRun, Complaint, ToolExecution, WorkOrder
from .roster import sla_for, technician_for

logger = logging.getLogger("fixflow.tools")

TERMINAL_STATES = [AgentState.COMPLETED, AgentState.REJECTED, AgentState.FAILED]


def lookup_building_zone(building, room_or_zone):
    """Derive the campus zone code for a building/room (read-only)."""
    initials = "".join(word[0] for word in re.findall(r"[A-Za-z]+", building or "")).upper()
    prefix = (initials or "BLD")[:3]
    digits = re.search(r"\d+", room_or_zone or "")
    zone_code = f"{prefix}-{digits.group(0)}" if digits else f"{prefix}-Z1"
    text = f"{building} {room_or_zone}".lower()
    critical = any(word in text for word in ("lab", "chemistry", "server", "medical", "datacenter"))
    return {
        "zone_code": zone_code,
        "critical_facility": critical,
        "building": building,
        "room_or_zone": room_or_zone,
    }


def search_existing_complaints(building, room_or_zone, exclude_complaint_id=None):
    """Search prior complaints for the same building + room (read-only)."""
    queryset = Complaint.objects.filter(
        building__iexact=building, room_or_zone__iexact=room_or_zone
    )
    if exclude_complaint_id:
        queryset = queryset.exclude(id=exclude_complaint_id)
    # SEC-08: reporter email is PII - never persist it in tool traces.
    def _category_of(complaint):
        run = complaint.agent_runs.order_by("-created_at").first()
        if run is not None:
            return (
                (run.draft_work_order or {}).get("category")
                or (run.extracted or {}).get("category")
                or complaint.category_hint
            )
        return complaint.category_hint

    matches = [
        {
            "complaint_id": str(item.id),
            "category": _category_of(item),
            "created_at": item.created_at,
            "description_preview": (item.description or "")[:160],
        }
        for item in queryset.order_by("-created_at")[:10]
    ]
    # "open_matches" mirrors check_open_work_orders so timeline consumers
    # reading either duplicate-search tool see the same count.
    return {"match_count": len(matches), "open_matches": len(matches), "matches": matches}


def check_open_work_orders(building, room_or_zone, exclude_run_id=None):
    """Detect duplicates: open work orders / active runs at the same location."""
    work_orders = [
        {
            "work_order_id": str(item.id),
            "work_order_number": item.work_order_number,
            "complaint_id": str(item.run.complaint_id),
            "status": item.status,
            "category": item.category,
            "title": item.title,
            "priority": item.priority,
            "building": item.building,
            "room_or_zone": item.room_or_zone,
            "created_at": item.created_at,
        }
        for item in WorkOrder.objects.filter(
            building__iexact=building, room_or_zone__iexact=room_or_zone
        )
        .select_related("run")
        .order_by("-created_at")[:10]
    ]
    active_runs_qs = AgentRun.objects.filter(
        complaint__building__iexact=building,
        complaint__room_or_zone__iexact=room_or_zone,
    ).exclude(state__in=TERMINAL_STATES)
    if exclude_run_id:
        active_runs_qs = active_runs_qs.exclude(id=exclude_run_id)
    active_runs = [
        {
            "run_id": str(item.id),
            "complaint_id": str(item.complaint_id),
            "category": (
                (item.draft_work_order or {}).get("category")
                or (item.extracted or {}).get("category")
                or item.complaint.category_hint
            ),
            "state": item.state,
            "created_at": item.created_at.isoformat(),
        }
        for item in active_runs_qs.order_by("-created_at")[:10]
    ]
    return {
        "open_matches": len(work_orders) + len(active_runs),
        "work_orders": work_orders,
        "active_runs": active_runs,
    }


def find_on_call_technician(category, priority):
    """Look up the on-call technician + SLA for a category/priority (read-only)."""
    return technician_for(category, priority)


def estimate_sla_priority(priority):
    return {"priority": priority, "sla_response_minutes": sla_for(priority)}


TOOL_REGISTRY = {
    "lookup_building_zone": (lookup_building_zone, {"building", "room_or_zone"}),
    "search_existing_complaints": (
        search_existing_complaints,
        {"building", "room_or_zone", "exclude_complaint_id"},
    ),
    "check_open_work_orders": (
        check_open_work_orders,
        {"building", "room_or_zone", "exclude_run_id"},
    ),
    "find_on_call_technician": (find_on_call_technician, {"category", "priority"}),
    "estimate_sla_priority": (estimate_sla_priority, {"priority"}),
}


def _jsonable(value):
    """Recursively convert datetimes/UUIDs inside tool outputs to strings."""
    if isinstance(value, dict):
        return {key: _jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(item) for item in value]
    if hasattr(value, "isoformat"):
        return value.isoformat()
    return str(value) if type(value).__name__ == "UUID" else value


def execute_tool(run, tool_name, arguments):
    """Validate, time and persist one tool call. Returns the (JSON-safe) output."""
    if tool_name not in TOOL_REGISTRY:
        raise ValueError(f"Unknown tool: {tool_name!r}")
    func, allowed_args = TOOL_REGISTRY[tool_name]
    arguments = dict(arguments or {})
    unexpected = set(arguments) - allowed_args
    if unexpected:
        raise ValueError(f"Tool {tool_name} got unexpected arguments: {sorted(unexpected)}")
    missing = {name for name in allowed_args if name not in arguments and name not in ("exclude_complaint_id", "exclude_run_id")}
    if missing:
        raise ValueError(f"Tool {tool_name} missing arguments: {sorted(missing)}")

    sequence = ToolExecution.objects.filter(run=run).count() + 1
    started = time.perf_counter()
    try:
        raw_output = func(**arguments)
    except Exception as exc:
        duration_ms = int((time.perf_counter() - started) * 1000)
        ToolExecution.objects.create(
            run=run,
            sequence=sequence,
            tool_name=tool_name,
            arguments=_jsonable(arguments),
            output={"error": f"{type(exc).__name__}: {exc}"},
            status=ToolExecutionStatus.FAILED,
            duration_ms=duration_ms,
        )
        logger.error(
            "tool failed tool=%s run_id=%s error=%s", tool_name, run.id, type(exc).__name__
        )
        raise
    duration_ms = int((time.perf_counter() - started) * 1000)
    output = _jsonable(raw_output)
    ToolExecution.objects.create(
        run=run,
        sequence=sequence,
        tool_name=tool_name,
        arguments=_jsonable(arguments),
        output=output,
        status=ToolExecutionStatus.COMPLETED,
        duration_ms=duration_ms,
    )
    logger.info("tool completed tool=%s run_id=%s duration_ms=%s", tool_name, run.id, duration_ms)
    return output
