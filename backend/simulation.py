"""
COGNIPRINT — Simulation Engine v2
Generates realistic 3D-printer telemetry with:
- Gaussian noise on all channels
- Occasional drift events (gradual temperature shift)
- Random anomaly spikes (nozzle clog, underextrusion, Z-wobble)
- Defect probability rises with cumulative anomaly exposure
"""
import random
import math
from typing import Iterator

# Telemetry defaults
NOZZLE_TARGET = 240.0
EXT_TARGET    = 100.0
Z_STEP        = 0.17   # mm per layer (0.17 mm layer height)

# Noise parameters (σ)
TEMP_NOISE_STD = 0.18
EXT_NOISE_STD  = 0.25
Z_NOISE_STD    = 0.005

# Zone thresholds (match audit_agent)
ZONE1_TEMP = 0.3
ZONE2_TEMP = 1.5
ZONE1_EXT  = 0.5
ZONE2_EXT  = 2.0
ZONE1_Z    = 0.02
ZONE2_Z    = 0.1

# Anomaly event definitions
ANOMALY_TYPES = {
    "nozzle_clog":       {"prob": 0.003, "temp_spike": 2.5,  "ext_spike": -8.0,  "z_spike": 0.0,   "duration": 8},
    "underextrusion":    {"prob": 0.005, "temp_spike": 0.4,  "ext_spike": -4.5,  "z_spike": 0.0,   "duration": 5},
    "thermal_runaway":   {"prob": 0.002, "temp_spike": 5.0,  "ext_spike": 0.0,   "z_spike": 0.0,   "duration": 12},
    "z_wobble":          {"prob": 0.004, "temp_spike": 0.0,  "ext_spike": 0.0,   "z_spike": 0.25,  "duration": 6},
    "grinding_filament": {"prob": 0.003, "temp_spike": 0.3,  "ext_spike": -6.0,  "z_spike": 0.0,   "duration": 7},
    "stringing":         {"prob": 0.006, "temp_spike": 1.2,  "ext_spike": 2.5,   "z_spike": 0.0,   "duration": 4},
}


def _gauss(std: float) -> float:
    return random.gauss(0, std)


def _classify_zone(val: float, z1: float, z2: float) -> int:
    a = abs(val)
    if a <= z1:   return 1
    elif a <= z2: return 2
    else:         return 3


def _severity(zones: dict) -> str:
    m = max(zones.values())
    return {1: "SAFE", 2: "WARNING", 3: "CRITICAL"}[m]


def generate_session(total_minutes: int = 1440) -> Iterator[dict]:
    """
    Yields one telemetry dict per simulated minute.
    Introduces realistic anomalies, drift, and defect accumulation.
    """
    active_anomalies: list[dict] = []
    drift_temp   = 0.0
    drift_ext    = 0.0
    defect_prob  = 0.0
    cumulative_anomaly_exposure = 0.0

    for minute in range(total_minutes):
        hh = minute // 60
        mm = minute % 60
        timestamp = f"{hh:02d}:{mm:02d}"

        if minute == 0:
            # Heating phase
            yield {
                "timestamp":  timestamp,
                "operation":  "Heating",
                "nozzle_target":  NOZZLE_TARGET,
                "nozzle_actual":  25.0,
                "temp_dev":       -215.0,
                "ext_target":     0.0,
                "ext_actual":     0.0,
                "ext_dev":        0.0,
                "z_target":       0.0,
                "z_actual":       0.0,
                "z_dev":          0.0,
                "severity":       "SAFE",
                "zones":          {"temp_dev": 1, "ext_dev": 1, "z_dev": 1},
                "z_scores":       {"temp_dev": 0.0, "ext_dev": 0.0, "z_dev": 0.0},
                "anomaly_type":   None,
                "defect_risk":    0.0,
                "prediction":     "NOMINAL",
            }
            continue

        # --- Occasional slow drift ---
        if minute % 120 == 0:
            drift_temp = random.uniform(-0.4, 0.4)
            drift_ext  = random.uniform(-0.6, 0.6)

        # --- Trigger new anomaly events ---
        for atype, cfg in ANOMALY_TYPES.items():
            if random.random() < cfg["prob"] and not any(a["type"] == atype for a in active_anomalies):
                active_anomalies.append({
                    "type":     atype,
                    "remaining": cfg["duration"],
                    "cfg":      cfg,
                })

        # --- Compute anomaly contributions ---
        temp_anom = 0.0
        ext_anom  = 0.0
        z_anom    = 0.0
        anomaly_type_str = None

        for ev in active_anomalies:
            progress = 1.0 - (ev["remaining"] / ev["cfg"]["duration"])
            envelope = math.sin(math.pi * progress)  # smooth pulse shape
            temp_anom += ev["cfg"]["temp_spike"] * envelope
            ext_anom  += ev["cfg"]["ext_spike"]  * envelope
            z_anom    += ev["cfg"]["z_spike"]    * envelope
            anomaly_type_str = ev["type"]
            ev["remaining"] -= 1

        active_anomalies = [a for a in active_anomalies if a["remaining"] > 0]

        # --- Compute deviations ---
        temp_dev = round(_gauss(TEMP_NOISE_STD) + drift_temp + temp_anom, 3)
        ext_dev  = round(_gauss(EXT_NOISE_STD)  + drift_ext  + ext_anom,  3)
        z_dev    = round(_gauss(Z_NOISE_STD)    + z_anom,                  4)

        nozzle_actual = round(NOZZLE_TARGET + temp_dev, 2)
        ext_actual    = round(EXT_TARGET    + ext_dev,  2)
        z_target      = round(minute * Z_STEP, 3)
        z_actual      = round(z_target + z_dev, 3)

        zones = {
            "temp_dev": _classify_zone(temp_dev, ZONE1_TEMP, ZONE2_TEMP),
            "ext_dev":  _classify_zone(ext_dev,  ZONE1_EXT,  ZONE2_EXT),
            "z_dev":    _classify_zone(z_dev,    ZONE1_Z,    ZONE2_Z),
        }
        sev = _severity(zones)

        z_scores = {
            "temp_dev": round(abs(temp_dev) / 0.18, 3),
            "ext_dev":  round(abs(ext_dev)  / 0.25, 3),
            "z_dev":    round(abs(z_dev)    / 0.005, 3),
        }

        # --- Defect risk accumulation ---
        if sev == "CRITICAL":
            cumulative_anomaly_exposure += 0.8
        elif sev == "WARNING":
            cumulative_anomaly_exposure += 0.15
        else:
            cumulative_anomaly_exposure = max(0, cumulative_anomaly_exposure - 0.02)

        defect_risk = min(1.0, cumulative_anomaly_exposure / 50.0)

        # --- Prediction ---
        if defect_risk > 0.6:
            prediction = "DEFECT_LIKELY"
        elif defect_risk > 0.25:
            prediction = "MONITOR"
        else:
            prediction = "NOMINAL"

        yield {
            "timestamp":      timestamp,
            "operation":      "Printing",
            "nozzle_target":  NOZZLE_TARGET,
            "nozzle_actual":  nozzle_actual,
            "temp_dev":       temp_dev,
            "ext_target":     EXT_TARGET,
            "ext_actual":     ext_actual,
            "ext_dev":        ext_dev,
            "z_target":       z_target,
            "z_actual":       z_actual,
            "z_dev":          z_dev,
            "severity":       sev,
            "zones":          zones,
            "z_scores":       z_scores,
            "anomaly_type":   anomaly_type_str,
            "defect_risk":    round(defect_risk, 4),
            "prediction":     prediction,
        }
