"""
COGNIPRINT — FastAPI Backend v2
"""

import asyncio
import json
import logging
from collections import deque
from typing import Optional

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from simulation import generate_session

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("cogniprint.api")

app = FastAPI(title="COGNIPRINT API", version="2.0")

# ✅ CORS FIX
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ✅ Preflight fix
@app.options("/{rest_of_path:path}")
async def preflight_handler(rest_of_path: str):
    return {}

# ---------- In-memory session state ----------
MAX_BUFFER = 2000

_session = {
    "active": False,
    "rows": deque(maxlen=MAX_BUFFER),
    "anomalies": [],
    "generator": None,
    "tick_index": 0,
    "session_id": None,
}


def _reset_session():
    _session["active"] = False
    _session["rows"] = deque(maxlen=MAX_BUFFER)
    _session["anomalies"] = []
    _session["generator"] = None
    _session["tick_index"] = 0
    _session["session_id"] = None


def _get_stats():
    rows = list(_session["rows"])
    if not rows:
        return {
            "total_rows": 0,
            "warnings": 0,
            "criticals": 0,
            "anomaly_count": len(_session["anomalies"]),
            "defect_risk": 0.0,
            "prediction": "NOMINAL",
            "avg_temp_dev": 0.0,
            "avg_ext_dev": 0.0,
            "avg_z_dev": 0.0,
        }

    warnings = sum(1 for r in rows if r["severity"] == "WARNING")
    criticals = sum(1 for r in rows if r["severity"] == "CRITICAL")
    last = rows[-1]

    return {
        "total_rows": len(rows),
        "warnings": warnings,
        "criticals": criticals,
        "anomaly_count": len(_session["anomalies"]),
        "defect_risk": last.get("defect_risk", 0.0),
        "prediction": last.get("prediction", "NOMINAL"),
        "avg_temp_dev": round(sum(r["temp_dev"] for r in rows) / len(rows), 4),
        "avg_ext_dev": round(sum(r["ext_dev"] for r in rows) / len(rows), 4),
        "avg_z_dev": round(sum(r["z_dev"] for r in rows) / len(rows), 5),
    }


# ---------- Routes ----------

@app.get("/api/status")
def get_status():
    return {
        "active": _session["active"],
        "tick_index": _session["tick_index"],
        "session_id": _session["session_id"],
        "stats": _get_stats(),
    }


# 🔥 FIXED (removed Query)
@app.post("/api/simulate/start")
def start_simulation(minutes: int = 1440):
    import uuid

    _reset_session()
    _session["session_id"] = str(uuid.uuid4())[:8]
    _session["generator"] = generate_session(total_minutes=minutes)
    _session["active"] = True

    log.info("Simulation started: session=%s", _session["session_id"])

    return {
        "status": "started",
        "session_id": _session["session_id"],
        "total_minutes": minutes,
    }


@app.get("/api/simulate/stream")
async def stream_simulation(batch: int = Query(default=1, ge=1, le=60)):

    async def event_generator():
        gen = _session.get("generator")

        if gen is None:
            yield 'data: {"error": "No active simulation"}\n\n'
            return

        while _session["active"]:
            chunk = []

            try:
                for _ in range(batch):
                    row = next(gen)

                    _session["rows"].append(row)
                    _session["tick_index"] += 1

                    if row.get("anomaly_type"):
                        _session["anomalies"].append({
                            "tick": _session["tick_index"],
                            "timestamp": row["timestamp"],
                            "type": row["anomaly_type"],
                            "severity": row["severity"],
                        })

                    chunk.append(row)

            except StopIteration:
                _session["active"] = False
                yield f'data: {json.dumps({"done": True})}\n\n'
                return

            payload = json.dumps({
                "rows": chunk,
                "stats": _get_stats()
            })

            yield f"data: {payload}\n\n"
            await asyncio.sleep(1)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.post("/api/simulate/stop")
def stop_simulation():
    _session["active"] = False
    return {"status": "stopped"}


@app.get("/api/telemetry")
def get_telemetry(limit: int = 60):
    rows = list(_session["rows"])[-limit:]
    return {"rows": rows}


@app.get("/api/anomalies")
def get_anomalies():
    return {"anomalies": list(reversed(_session["anomalies"]))[:50]}


@app.get("/api/predictions")
def get_predictions():
    rows = list(_session["rows"])

    return {
        "count": len(rows),
        "latest": rows[-1] if rows else None
    }


@app.get("/health")
def health():
    return {"ok": True}