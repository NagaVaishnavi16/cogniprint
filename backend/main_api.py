"""
COGNIPRINT — FastAPI Backend v2
Fixed endpoints:
  GET  /api/status          → system status
  POST /api/simulate/start  → start/reset simulation
  GET  /api/simulate/tick   → get next N ticks (SSE stream)
  GET  /api/telemetry       → last N rows from current session
  GET  /api/predictions     → prediction summary
  GET  /api/anomalies       → anomaly event list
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

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- In-memory session state ----------
MAX_BUFFER = 2000
_session: dict = {
    "active":       False,
    "rows":         deque(maxlen=MAX_BUFFER),
    "anomalies":    [],
    "generator":    None,
    "tick_index":   0,
    "session_id":   None,
}


def _reset_session():
    _session["active"]     = False
    _session["rows"]       = deque(maxlen=MAX_BUFFER)
    _session["anomalies"]  = []
    _session["generator"]  = None
    _session["tick_index"] = 0
    _session["session_id"] = None


def _get_stats():
    rows = list(_session["rows"])
    if not rows:
        return {
            "total_rows": 0, "warnings": 0, "criticals": 0,
            "anomaly_count": len(_session["anomalies"]),
            "defect_risk": 0.0, "prediction": "NOMINAL",
            "avg_temp_dev": 0.0, "avg_ext_dev": 0.0, "avg_z_dev": 0.0,
        }
    warnings   = sum(1 for r in rows if r["severity"] == "WARNING")
    criticals  = sum(1 for r in rows if r["severity"] == "CRITICAL")
    last        = rows[-1]
    avg_temp   = round(sum(r["temp_dev"] for r in rows) / len(rows), 4)
    avg_ext    = round(sum(r["ext_dev"]  for r in rows) / len(rows), 4)
    avg_z      = round(sum(r["z_dev"]    for r in rows) / len(rows), 5)
    return {
        "total_rows":    len(rows),
        "warnings":      warnings,
        "criticals":     criticals,
        "anomaly_count": len(_session["anomalies"]),
        "defect_risk":   last.get("defect_risk", 0.0),
        "prediction":    last.get("prediction", "NOMINAL"),
        "avg_temp_dev":  avg_temp,
        "avg_ext_dev":   avg_ext,
        "avg_z_dev":     avg_z,
    }


# ---------- Routes ----------

@app.get("/api/status")
def get_status():
    return {
        "active":       _session["active"],
        "tick_index":   _session["tick_index"],
        "session_id":   _session["session_id"],
        "stats":        _get_stats(),
    }


@app.post("/api/simulate/start")
def start_simulation(minutes: int = Query(default=1440, ge=60, le=10000)):
    """Reset and start a new simulation session."""
    import uuid
    _reset_session()
    _session["session_id"] = str(uuid.uuid4())[:8]
    _session["generator"]  = generate_session(total_minutes=minutes)
    _session["active"]     = True
    log.info("Simulation started: session=%s, minutes=%d", _session["session_id"], minutes)
    return {"status": "started", "session_id": _session["session_id"], "total_minutes": minutes}


@app.get("/api/simulate/stream")
async def stream_simulation(batch: int = Query(default=1, ge=1, le=60)):
    """
    Server-Sent Events stream. Yields `batch` ticks per second.
    Client reads: EventSource('/api/simulate/stream?batch=5')
    """
    async def event_generator():
        gen = _session.get("generator")
        if gen is None:
            yield "data: {\"error\": \"No active simulation\"}\n\n"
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
                            "tick":       _session["tick_index"],
                            "timestamp":  row["timestamp"],
                            "type":       row["anomaly_type"],
                            "severity":   row["severity"],
                            "temp_dev":   row["temp_dev"],
                            "ext_dev":    row["ext_dev"],
                            "z_dev":      row["z_dev"],
                        })
                    chunk.append(row)
            except StopIteration:
                _session["active"] = False
                yield f"data: {json.dumps({'done': True, 'stats': _get_stats()})}\n\n"
                return

            payload = json.dumps({"rows": chunk, "stats": _get_stats()})
            yield f"data: {payload}\n\n"
            await asyncio.sleep(1.0)

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.post("/api/simulate/stop")
def stop_simulation():
    _session["active"] = False
    return {"status": "stopped", "stats": _get_stats()}


@app.get("/api/telemetry")
def get_telemetry(limit: int = Query(default=60, ge=1, le=500)):
    rows = list(_session["rows"])[-limit:]
    return {"rows": rows, "total": len(_session["rows"])}


@app.get("/api/anomalies")
def get_anomalies(limit: int = Query(default=50, ge=1, le=200)):
    return {"anomalies": list(reversed(_session["anomalies"]))[:limit]}


@app.get("/api/predictions")
def get_predictions():
    rows = list(_session["rows"])
    if not rows:
        return {"predictions": [], "summary": {}}

    predictions = [
        {
            "timestamp":   r["timestamp"],
            "prediction":  r["prediction"],
            "defect_risk": r["defect_risk"],
            "severity":    r["severity"],
        }
        for r in rows
    ]

    counts = {}
    for p in predictions:
        counts[p["prediction"]] = counts.get(p["prediction"], 0) + 1

    return {
        "predictions": predictions[-100:],
        "summary": {
            "total":          len(predictions),
            "nominal":        counts.get("NOMINAL", 0),
            "monitor":        counts.get("MONITOR", 0),
            "defect_likely":  counts.get("DEFECT_LIKELY", 0),
            "current_risk":   predictions[-1]["defect_risk"] if predictions else 0.0,
        },
    }


@app.get("/health")
def health():
    return {"ok": True}
