"""HTTP clients for Gemini and Resend.

Both clients enforce timeouts + bounded retries (only on timeouts,
connection errors, HTTP 429 and 5xx). Callers must validate output —
nothing here is trusted blindly downstream.
"""

import json
import logging
import time

import requests
from django.conf import settings

from ..enums import MaintenanceCategory, PriorityLevel

logger = logging.getLogger("fixflow.clients")

GEMINI_ENDPOINT = (
    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
)
RESEND_ENDPOINT = "https://api.resend.com/emails"

CATEGORIES = set(MaintenanceCategory.values)
PRIORITIES = set(PriorityLevel.values)


class ExternalServiceError(RuntimeError):
    """Raised when an external API fails after retries (or is unconfigured)."""


def _request_with_retries(method, url, *, timeout, max_retries, **kwargs):
    """Returns the response on 2xx; raises ExternalServiceError otherwise."""
    last_error = None
    for attempt in range(max_retries + 1):
        try:
            response = requests.request(method, url, timeout=timeout, **kwargs)
        except (requests.Timeout, requests.ConnectionError) as exc:
            last_error = exc
            logger.warning("external request retryable failure attempt=%s error=%s", attempt + 1, type(exc).__name__)
        else:
            if 200 <= response.status_code < 300:
                return response
            if response.status_code == 429 or response.status_code >= 500:
                last_error = ExternalServiceError(f"HTTP {response.status_code}")
                logger.warning("external request retryable status=%s attempt=%s", response.status_code, attempt + 1)
            else:
                raise ExternalServiceError(
                    f"External API returned HTTP {response.status_code}: {response.text[:200]}"
                )
        if attempt < max_retries:
            time.sleep(min(0.5 * (2 ** attempt), 4.0))
    raise ExternalServiceError(f"External API request failed after retries: {last_error}")


class GeminiPlanner:
    """Plans a run with Gemini structured JSON output.

    Raises ExternalServiceError/ValueError on any problem; the orchestrator
    falls back to the deterministic classifier in that case.
    """

    def __init__(self, api_key=None, model=None, timeout=None, max_retries=None):
        self.api_key = settings.GEMINI_API_KEY if api_key is None else api_key
        self.model = settings.GEMINI_MODEL if model is None else model
        self.timeout = settings.GEMINI_TIMEOUT_SECONDS if timeout is None else timeout
        self.max_retries = settings.GEMINI_MAX_RETRIES if max_retries is None else max_retries

    def is_configured(self):
        return bool(self.api_key)

    def plan(self, complaint):
        if not self.api_key:
            raise ExternalServiceError("GEMINI_API_KEY is not configured")
        prompt = self._build_prompt(complaint)
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.2,
                "responseMimeType": "application/json",
            },
        }
        url = GEMINI_ENDPOINT.format(model=self.model)
        response = _request_with_retries(
            "POST",
            url,
            timeout=self.timeout,
            max_retries=self.max_retries,
            headers={"x-goog-api-key": self.api_key, "Content-Type": "application/json"},
            json=payload,
        )
        try:
            data = response.json()
            text = data["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise ValueError(f"Malformed Gemini response shape: {exc}") from exc
        return validate_plan_payload(text)

    @staticmethod
    def _build_prompt(complaint):
        return (
            "You are the planning component of a campus maintenance agent. "
            "Complaints may be in English or Malayalam (translate Malayalam "
            "meaning yourself, but write your JSON values in English).\n"
            "Return ONLY a JSON object with exactly these keys:\n"
            '{"category": one of ELECTRICAL|PLUMBING|HVAC|STRUCTURAL|IT_NETWORK|'
            "SAFETY_SECURITY|CUSTODIAL|OTHER, "
            '"priority": one of LOW|MEDIUM|HIGH|EMERGENCY, '
            '"equipment": short name of the faulty equipment or empty string, '
            '"summary_title": short work-order title (max 120 chars), '
            '"safety_notes": safety/isolation notes (max 400 chars), '
            '"action_items": array of 2-5 short repair action strings, '
            '"plan_steps": array of {\\"title\\": ..., \\"rationale\\": ...} '
            "with 3-5 steps to resolve this complaint, "
            '"selected_tools": array of 1-6 {"tool_name": ..., "arguments": {...}} '
            "choosing which of these allowlisted tools to run, in order: "
            "lookup_building_zone{building, room_or_zone}, "
            "search_existing_complaints{building, room_or_zone}, "
            "check_open_work_orders{building, room_or_zone}, "
            "find_on_call_technician{category, priority}, "
            "estimate_sla_priority{priority}.}\n"
            "Tool arguments must copy values from the complaint below. "
            "Do not invent people, email addresses, IDs, technician names "
            "or zone codes; omit exclude_*_id arguments entirely (the "
            "backend supplies real IDs itself).\n\n"
            f"Reporter: {complaint.reporter_name}\n"
            f"Building: {complaint.building}\n"
            f"Room/zone: {complaint.room_or_zone}\n"
            f"Category hint: {complaint.category_hint}\n"
            f"Urgency hint: {complaint.urgency_hint}\n"
            f"Description: {complaint.description}\n"
        )


def _clean_string(value, max_length):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > max_length:
        return None
    return value


def validate_plan_payload(text):
    """Strictly validate Gemini JSON. Unknown IDs/emails are never read."""
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Gemini returned empty output")
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").strip()
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise ValueError(f"Gemini output is not valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError("Gemini output must be a JSON object")

    category = data.get("category")
    if category not in CATEGORIES:
        raise ValueError(f"Invalid Gemini category: {category!r}")
    priority = data.get("priority")
    if priority not in PRIORITIES:
        raise ValueError(f"Invalid Gemini priority: {priority!r}")

    title = _clean_string(data.get("summary_title"), 160)
    if title is None:
        raise ValueError("Invalid Gemini summary_title")

    safety_notes = _clean_string(data.get("safety_notes"), 600) or ""
    equipment = _clean_string(data.get("equipment"), 80) or ""

    raw_items = data.get("action_items")
    if not isinstance(raw_items, list) or not (1 <= len(raw_items) <= 6):
        raise ValueError("Invalid Gemini action_items")
    action_items = []
    for item in raw_items:
        cleaned_item = _clean_string(item, 200)
        if cleaned_item is None:
            raise ValueError("Invalid Gemini action item")
        action_items.append(cleaned_item)

    raw_steps = data.get("plan_steps")
    if not isinstance(raw_steps, list) or not (2 <= len(raw_steps) <= 6):
        raise ValueError("Invalid Gemini plan_steps")
    plan_steps = []
    for step in raw_steps:
        if not isinstance(step, dict):
            raise ValueError("Invalid Gemini plan step")
        step_title = _clean_string(step.get("title"), 160)
        rationale = _clean_string(step.get("rationale"), 300)
        if step_title is None or rationale is None:
            raise ValueError("Invalid Gemini plan step fields")
        plan_steps.append({"title": step_title, "rationale": rationale})

    selected_tools = _validate_selected_tools(data.get("selected_tools"))

    return {
        "category": category,
        "priority": priority,
        "equipment": equipment,
        "summary_title": title,
        "safety_notes": safety_notes,
        "action_items": action_items,
        "plan_steps": plan_steps,
        "selected_tools": selected_tools,
    }


def _validate_selected_tools(raw):
    """Shape-check Gemini's tool selection (allowlist enforced downstream).

    Returns None when the key is absent (backend uses its canonical
    sequence); raises ValueError on malformed shapes. Tool *names* are
    checked against the registry by the orchestrator, which is the single
    place that owns the allowlist.
    """
    if raw is None:
        return None
    if not isinstance(raw, list) or not (1 <= len(raw) <= 6):
        raise ValueError("Invalid Gemini selected_tools")
    selected = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Invalid Gemini selected tool entry")
        tool_name = _clean_string(item.get("tool_name"), 80)
        arguments = item.get("arguments", {})
        if tool_name is None or not isinstance(arguments, dict) or len(arguments) > 6:
            raise ValueError("Invalid Gemini selected tool entry")
        clean_args = {}
        for key, value in arguments.items():
            if not isinstance(key, str) or not key or len(key) > 40:
                raise ValueError("Invalid Gemini tool argument name")
            if not isinstance(value, str) or not value.strip() or len(value) > 200:
                raise ValueError("Invalid Gemini tool argument value")
            clean_args[key] = value.strip()
        selected.append({"tool_name": tool_name, "arguments": clean_args})
    return selected


class ResendClient:
    """Sends email via Resend. Only called post-approval by the orchestrator."""

    def __init__(self, api_key=None, from_email=None, timeout=None, max_retries=None):
        self.api_key = settings.RESEND_API_KEY if api_key is None else api_key
        self.from_email = (
            settings.RESEND_FROM_EMAIL if from_email is None else from_email
        )
        self.timeout = settings.RESEND_TIMEOUT_SECONDS if timeout is None else timeout
        self.max_retries = settings.RESEND_MAX_RETRIES if max_retries is None else max_retries

    def is_configured(self):
        return bool(self.api_key)

    def send(self, *, to, cc=None, subject, body_text, idempotency_key=None):
        """Returns the Resend provider message id, or raises ExternalServiceError."""
        if not self.api_key:
            raise ExternalServiceError("RESEND_API_KEY is not configured")
        payload = {
            "from": self.from_email,
            "to": list(to),
            "cc": list(cc or []),
            "subject": subject,
            "text": body_text,
        }
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        response = _request_with_retries(
            "POST",
            RESEND_ENDPOINT,
            timeout=self.timeout,
            max_retries=self.max_retries,
            headers=headers,
            json=payload,
        )
        try:
            provider_id = response.json().get("id")
        except ValueError as exc:
            raise ExternalServiceError(f"Malformed Resend response: {exc}") from exc
        if not provider_id:
            raise ExternalServiceError("Resend response did not include a message id")
        return provider_id
