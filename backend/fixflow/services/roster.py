"""Deterministic reference data + rule-based complaint classifier.

The roster mirrors the trades the frontend contract examples use.
The classifier is the fallback/bodyguard for the Gemini planner: it
understands English and Malayalam keywords and only ever *escalates*
priority relative to the reporter's hint, never downgrades it.
"""

import re

from django.conf import settings

from ..enums import MaintenanceCategory, PriorityLevel, PRIORITY_ORDER, SLA_BY_PRIORITY


def email_domain_allowed(email):
    """True when the recipient is at an approved campus domain (SEC-06)."""
    if not email or "@" not in email:
        return False
    domain = email.rsplit("@", 1)[-1].strip().lower()
    allowed = getattr(settings, "EMAIL_ALLOWED_DOMAINS", ["campus.edu"])
    return domain in [item.lower() for item in allowed]

# category -> (technician name, technician email)
TRADE_ROSTER = {
    MaintenanceCategory.PLUMBING: ("Marcus Vance", "mvance-facilities@campus.edu"),
    MaintenanceCategory.ELECTRICAL: ("Elena Rostova", "erostova-facilities@campus.edu"),
    MaintenanceCategory.HVAC: ("Devon Brooks", "dbrooks-facilities@campus.edu"),
    MaintenanceCategory.STRUCTURAL: ("Priya Nair", "pnair-facilities@campus.edu"),
    MaintenanceCategory.IT_NETWORK: ("Jordan Lee", "jlee-campusit@campus.edu"),
    MaintenanceCategory.SAFETY_SECURITY: ("Samira Patel", "spatel-safety@campus.edu"),
    MaintenanceCategory.CUSTODIAL: ("Carlos Rivera", "crivera-custodial@campus.edu"),
    MaintenanceCategory.OTHER: ("Campus Operations Desk", "opsdesk@campus.edu"),
}

# keyword (lowercase substring) -> category. Malayalam entries included.
CATEGORY_KEYWORDS = {
    MaintenanceCategory.PLUMBING: [
        "leak", "water leaking", "pipe burst", "burst pipe", "toilet", "tap ",
        "faucet", "drain", "sink blocked", "overflow", "water drip",
        "ചോർച്ച", "വെള്ളം ചോരുന്നു", "പൈപ്പ്", "ടോയ്‌ലറ്റ്", "വെള്ളം leakage",
    ],
    MaintenanceCategory.ELECTRICAL: [
        "electric shock", "sparking", "power outage", "power cut", "socket",
        "wiring", "fuse", "light not working", "fan not working", "short circuit",
        "വൈദ്യുതി", "ലൈറ്റ്", "ഫാൻ", "സോക്കറ്റ്", "വൈദ്യുതാഘാതം",
    ],
    MaintenanceCategory.HVAC: [
        "air condition", " ac ", "ac not", "hvac", "no cooling", "no heating",
        "എസി", "എയർ കണ്ടീഷണർ", "തണുപ്പില്ല",
    ],
    MaintenanceCategory.IT_NETWORK: [
        "wifi", "wi-fi", "internet", "network down", "ethernet", "lan cable",
        "വൈഫൈ", "നെറ്റ്‌വർക്ക്", "ഇന്റർനെറ്റ്",
    ],
    MaintenanceCategory.SAFETY_SECURITY: [
        "cctv", "security camera", "door lock broken", "lock broken", "alarm",
        "fire alarm", "സുരക്ഷ", "ക്യാമറ", "പൂട്ട് തകർന്നു",
    ],
    MaintenanceCategory.STRUCTURAL: [
        "crack in wall", "wall crack", "broken wall", "ceiling collapsed",
        "falling plaster", "broken stairs", "ചുമരിൽ വിള്ളൽ", "വിള്ളൽ",
        "പൊട്ടൽ", "വീണു",
    ],
    MaintenanceCategory.CUSTODIAL: [
        "garbage", "trash overflow", "cleaning needed", "spilled waste",
        "dustbin full", "ശുചീകരണം", "മാലിന്യം", "ചപ്പുചവറുകൾ",
    ],
}

EMERGENCY_PHRASES = [
    "emergency", "urgent", "immediately", "dangerous", "fire", "smoke",
    "flooding", "sparking", "electric shock", "gas leak",
    "അടിയന്തര", "വളരെ അടിയന്തരം", "ഉടൻ", "അപകടം", "തീപിടുത്തം",
]

HIGH_PHRASES = [
    "broken", "not working", "stopped working", "blocked", "overflow",
    "ഉടച്ച", "തകരാറിലായി", "പ്രവർത്തിക്കുന്നില്ല",
]

EQUIPMENT_KEYWORDS = {
    "fume hood": "fume hood",
    "ceiling pipe": "ceiling pipe",
    "pipe": "pipe",
    "toilet": "toilet fixture",
    "fan": "ceiling fan",
    "light": "light fitting",
    "ac": "air conditioner",
    "wifi": "wireless access point",
    "elevator": "elevator",
    "lift": "elevator",
    "ഫാൻ": "ceiling fan",
    "ലൈറ്റ്": "light fitting",
    "എസി": "air conditioner",
    "പൈപ്പ്": "pipe",
}


def _contains(text, phrases):
    return any(phrase in text for phrase in phrases)


def sla_for(priority):
    return SLA_BY_PRIORITY.get(priority, SLA_BY_PRIORITY[PriorityLevel.MEDIUM])


def technician_for(category, priority):
    name, email = TRADE_ROSTER.get(
        category, TRADE_ROSTER[MaintenanceCategory.OTHER]
    )
    return {
        "primary_technician": name,
        "technician_email": email,
        "sla_response_minutes": sla_for(priority),
        "department": str(category),
    }


def extract_equipment(description):
    text = (description or "").lower()
    for keyword, label in EQUIPMENT_KEYWORDS.items():
        if keyword in text:
            return label
    return ""


def classify_complaint(complaint):
    """Rule-based extraction. Returns (category, priority, hazards list)."""
    text = f"{complaint.description} {complaint.room_or_zone} {complaint.building}".lower()

    inferred_category = None
    for category, keywords in CATEGORY_KEYWORDS.items():
        if _contains(text, keywords):
            inferred_category = category
            break

    hint_category = complaint.category_hint or MaintenanceCategory.OTHER
    if hint_category != MaintenanceCategory.OTHER:
        category = hint_category
    else:
        category = inferred_category or MaintenanceCategory.OTHER

    hint_priority = complaint.urgency_hint or PriorityLevel.MEDIUM
    inferred_priority = hint_priority
    if _contains(text, EMERGENCY_PHRASES):
        inferred_priority = PriorityLevel.EMERGENCY
    elif _contains(text, HIGH_PHRASES) and hint_priority == PriorityLevel.LOW:
        inferred_priority = PriorityLevel.HIGH

    hazards = []
    water = _contains(text, ["leak", "water", "flooding", "ചോർച്ച", "വെള്ളം"])
    electric = _contains(
        text, ["electric", "socket", "sparking", "outlet", "വൈദ്യുതി", "ലൈറ്റ്"]
    )
    if water and electric:
        hazards.append(
            "Water leak near electrical outlet/fittings: isolate the nearby "
            "circuit before inspection."
        )
        # Water + electricity is always an emergency.
        inferred_priority = PriorityLevel.EMERGENCY
    if _contains(text, ["fire", "smoke", "gas leak", "തീപിടുത്തം"]):
        hazards.append("Possible fire/smoke/gas hazard: evacuate and alert safety lead.")

    priority = (
        inferred_priority
        if PRIORITY_ORDER.get(inferred_priority, 1) > PRIORITY_ORDER.get(hint_priority, 1)
        else hint_priority
    )
    return category, priority, hazards
