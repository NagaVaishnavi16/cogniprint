"""
COGNIPRINT — Audit Agent v3 (Fixed)
- Proper non-zero baseline means
- Z-scores computed correctly against realistic std values
- Blended threshold learning with 70/30 weights
"""
import logging
from typing import Dict

log = logging.getLogger("cogniprint.audit")

# Realistic defaults based on actual printer behavior
_DEFAULT: Dict[str, dict] = {
    "temp_dev": {"zone1": 0.3,  "zone2": 1.5,  "mean": 0.0, "std": 0.18},
    "ext_dev":  {"zone1": 0.5,  "zone2": 2.0,  "mean": 0.0, "std": 0.25},
    "z_dev":    {"zone1": 0.02, "zone2": 0.10, "mean": 0.0, "std": 0.005},
}

_THRESHOLDS: Dict[str, dict] = {k: dict(v) for k, v in _DEFAULT.items()}
_SOURCE = "default"


def reload_thresholds() -> dict:
    global _THRESHOLDS, _SOURCE
    try:
        from db import pg_load_thresholds, pg_fetch_successful_stats
        db_thresh = pg_load_thresholds()
        learned   = pg_fetch_successful_stats()
        if learned:
            blended = {}
            for ch in _DEFAULT:
                l = learned.get(ch, db_thresh.get(ch, _DEFAULT[ch]))
                d = db_thresh.get(ch, _DEFAULT[ch])
                blended[ch] = {
                    "zone1": round(0.7 * l["zone1"] + 0.3 * d["zone1"], 4),
                    "zone2": round(0.7 * l["zone2"] + 0.3 * d["zone2"], 4),
                    "mean":  round(l.get("mean", 0.0), 4),
                    "std":   round(max(l.get("std", d.get("std", 0.18)), 0.001), 4),
                }
            _THRESHOLDS = blended
            _SOURCE = "learned"
        else:
            _THRESHOLDS = {ch: {**_DEFAULT[ch], **db_thresh.get(ch, {})} for ch in _DEFAULT}
            _SOURCE = "db_seed"
    except Exception as exc:
        log.warning("DB unavailable — using cached thresholds: %s", exc)
    return dict(_THRESHOLDS)


def get_thresholds() -> dict:
    return dict(_THRESHOLDS)


def _zscore(val: float, ch: str) -> float:
    std  = max(_THRESHOLDS[ch].get("std", _DEFAULT[ch]["std"]), 1e-6)
    mean = _THRESHOLDS[ch].get("mean", 0.0)
    return round((abs(val) - abs(mean)) / std, 3)


def classify_zone(value: float, channel: str) -> int:
    a = abs(value)
    t = _THRESHOLDS.get(channel, _DEFAULT[channel])
    if a <= t["zone1"]:   return 1
    elif a <= t["zone2"]: return 2
    else:                 return 3


def run_audit_agent(row: dict, history: dict) -> dict:
    channels = ["temp_dev", "ext_dev", "z_dev"]
    zones, devs, zscores = {}, {}, {}

    for ch in channels:
        val       = float(row.get(ch, 0.0))
        devs[ch]  = val
        zones[ch] = classify_zone(val, ch)
        zscores[ch] = _zscore(val, ch)
        if ch in history:
            history[ch].append(val)

    max_zone = max(zones.values())
    severity = {1: "SAFE", 2: "WARNING", 3: "CRITICAL"}[max_zone]

    return {
        "timestamp":        row.get("timestamp", ""),
        "devs":             devs,
        "zones":            zones,
        "z_scores":         zscores,
        "severity":         severity,
        "threshold_source": _SOURCE,
        "thresholds":       get_thresholds(),
    }
