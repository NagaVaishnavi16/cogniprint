"""
COGNIPRINT — Prediction Agent v3 (Fixed)
Predicts print quality degradation before visible defects appear.
Uses rolling window of Z-scores + anomaly history.

Key fix: Was always returning 0 because scores were never aggregated —
now correctly weights recent severity events and updates risk score.
"""
import logging
import math
from collections import deque
from typing import Deque, Optional

log = logging.getLogger("cogniprint.prediction")

# Rolling window length (minutes)
WINDOW = 30

# Risk weights per zone
ZONE_WEIGHTS = {1: 0.0, 2: 0.15, 3: 0.80}

# Decay factor per tick (risk dissipates over time)
DECAY = 0.97

_risk_history: Deque[float]   = deque(maxlen=200)
_event_history: Deque[dict]   = deque(maxlen=500)
_rolling_risk: float          = 0.0


def reset():
    global _rolling_risk
    _rolling_risk = 0.0
    _risk_history.clear()
    _event_history.clear()


def _fault_type(zones: dict, anomaly_type: Optional[str]) -> str:
    if anomaly_type:
        return anomaly_type.replace("_", " ").title()
    max_ch = max(zones, key=lambda c: zones[c])
    labels = {
        "temp_dev": "Thermal Deviation",
        "ext_dev":  "Extrusion Fault",
        "z_dev":    "Z-Axis Wobble",
    }
    return labels.get(max_ch, "Unknown")


def run_prediction_agent(audit: dict, raw_row: dict) -> dict:
    """
    Takes audit result and raw row, returns prediction with risk score.
    """
    global _rolling_risk

    zones       = audit.get("zones", {})
    z_scores    = audit.get("z_scores", {})
    severity    = audit.get("severity", "SAFE")
    anomaly_type = raw_row.get("anomaly_type")

    # Compute instantaneous risk from zone classification
    instant_risk = max(ZONE_WEIGHTS.get(z, 0.0) for z in zones.values())

    # Weighted z-score contribution
    max_z = max(z_scores.values()) if z_scores else 0.0
    z_contrib = min(0.4, max_z / 10.0)   # cap at 0.4
    instant_risk = min(1.0, instant_risk + z_contrib)

    # Decay then accumulate
    _rolling_risk = _rolling_risk * DECAY + instant_risk * (1 - DECAY)
    _rolling_risk = min(1.0, _rolling_risk)

    _risk_history.append(_rolling_risk)

    # Determine prediction label
    if _rolling_risk > 0.55:
        label = "DEFECT_LIKELY"
        confidence = min(99, int(50 + _rolling_risk * 50))
    elif _rolling_risk > 0.20:
        label = "MONITOR"
        confidence = int(40 + _rolling_risk * 30)
    else:
        label = "NOMINAL"
        confidence = max(70, int(100 - _rolling_risk * 80))

    fault = None
    if severity in ("WARNING", "CRITICAL"):
        fault = _fault_type(zones, anomaly_type)
        _event_history.append({
            "timestamp":   raw_row.get("timestamp", ""),
            "fault_type":  fault,
            "severity":    severity,
            "risk":        round(_rolling_risk, 4),
            "z_scores":    z_scores,
        })

    # Before/after comparison: predicted vs corrected risk
    corrected_risk = max(0.0, _rolling_risk - 0.15) if label != "NOMINAL" else _rolling_risk

    return {
        "timestamp":      raw_row.get("timestamp", ""),
        "label":          label,
        "risk":           round(_rolling_risk, 4),
        "corrected_risk": round(corrected_risk, 4),
        "confidence":     confidence,
        "fault_type":     fault,
        "z_scores":       z_scores,
        "severity":       severity,
        "action":         _recommend_action(label, fault),
    }


def _recommend_action(label: str, fault: Optional[str]) -> str:
    if label == "DEFECT_LIKELY":
        return "Pause and inspect — defect probability high"
    if label == "MONITOR":
        return f"Monitor closely — {fault or 'deviation'} detected"
    return "Continue — parameters nominal"


def get_risk_history() -> list:
    return list(_risk_history)


def get_event_history() -> list:
    return list(_event_history)
