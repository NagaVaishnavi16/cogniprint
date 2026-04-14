import { useState, useEffect, useRef, useCallback, useMemo } from "react";

// ─── Config ────────────────────────────────────────────────────────────────
const API            = "https://redesigned-space-waffle-v6g95w74vjvvhpjj7-8000.app.github.dev";
const MAX_CHART_PTS  = 150;
const MAX_ANOMALIES  = 100;

// ─── Colour tokens ─────────────────────────────────────────────────────────
const C = {
  safe:  "#22d3a5",
  warn:  "#f59e0b",
  crit:  "#ef4444",
  temp:  "#f472b6",
  ext:   "#60a5fa",
  z:     "#a78bfa",
  risk:  "#fb923c",
  pred:  { NOMINAL: "#22d3a5", MONITOR: "#f59e0b", DEFECT_LIKELY: "#ef4444" },
  sev:   { SAFE: "#22d3a5",    WARNING: "#f59e0b",  CRITICAL:     "#ef4444"  },
  sevBg: {
    SAFE:     "rgba(34,211,165,0.07)",
    WARNING:  "rgba(245,158,11,0.12)",
    CRITICAL: "rgba(239,68,68,0.16)",
  },
};

const fmt3  = (v) => { if (v==null||isNaN(v)) return "—"; const n=Number(v); return (n>=0?"+":"")+n.toFixed(3); };
const fmt2  = (v) => v==null||isNaN(v) ? "—" : Number(v).toFixed(2);
const pct   = (v) => `${(Number(v)*100).toFixed(1)}%`;
const clamp = (v,lo,hi) => Math.min(hi,Math.max(lo,v));

// ─── Canvas Sparkline ──────────────────────────────────────────────────────
function Sparkline({ data, color, fill=false, w=100, h=48, showZero=true, aidx=[] }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || data.length < 2) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = w*dpr; canvas.height = h*dpr;
    canvas.style.width=`${w}px`; canvas.style.height=`${h}px`;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr,dpr); ctx.clearRect(0,0,w,h);
    const pad=6, vals=data.map(Number);
    const lo=Math.min(...vals), hi2=Math.max(...vals), span=hi2-lo||0.001;
    const px = i => pad + (i/(vals.length-1))*(w-pad*2);
    const py = v => h-pad-((v-lo)/span)*(h-pad*2);

    // Grid lines
    for(let g=0;g<=3;g++){
      const gy=pad+(g/3)*(h-pad*2);
      ctx.strokeStyle="rgba(255,255,255,0.035)"; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(pad,gy); ctx.lineTo(w-pad,gy); ctx.stroke();
    }
    // Zero line
    if(showZero && lo<0 && hi2>0){
      ctx.setLineDash([3,4]); ctx.strokeStyle="rgba(255,255,255,0.2)"; ctx.lineWidth=1;
      ctx.beginPath(); ctx.moveTo(pad,py(0)); ctx.lineTo(w-pad,py(0)); ctx.stroke(); ctx.setLineDash([]);
    }
    // Anomaly highlight bands
    aidx.forEach(i => {
      if(i<0||i>=vals.length) return;
      ctx.fillStyle="rgba(239,68,68,0.11)";
      ctx.fillRect(Math.max(pad,px(i)-5),pad,10,h-pad*2);
    });
    // Fill
    if(fill){
      ctx.beginPath(); ctx.moveTo(px(0),py(vals[0]));
      for(let i=1;i<vals.length;i++){const cx=(px(i-1)+px(i))/2; ctx.bezierCurveTo(cx,py(vals[i-1]),cx,py(vals[i]),px(i),py(vals[i]));}
      ctx.lineTo(px(vals.length-1),h-pad); ctx.lineTo(px(0),h-pad); ctx.closePath();
      const g=ctx.createLinearGradient(0,0,0,h); g.addColorStop(0,color+"50"); g.addColorStop(1,color+"04");
      ctx.fillStyle=g; ctx.fill();
    }
    // Line
    ctx.beginPath(); ctx.moveTo(px(0),py(vals[0]));
    for(let i=1;i<vals.length;i++){const cx=(px(i-1)+px(i))/2; ctx.bezierCurveTo(cx,py(vals[i-1]),cx,py(vals[i]),px(i),py(vals[i]));}
    ctx.strokeStyle=color; ctx.lineWidth=1.8; ctx.lineJoin="round"; ctx.lineCap="round"; ctx.stroke();
    // Dot
    const lx=px(vals.length-1), ly=py(vals[vals.length-1]);
    ctx.beginPath(); ctx.arc(lx,ly,3,0,Math.PI*2);
    ctx.fillStyle=color; ctx.shadowColor=color; ctx.shadowBlur=10; ctx.fill(); ctx.shadowBlur=0;
  }, [data,color,fill,w,h,showZero,aidx]);
  return <canvas ref={ref} style={{display:"block"}} />;
}

// ─── Before/After Chart ────────────────────────────────────────────────────
function BeforeAfterChart({ before, after, w=500, h=110 }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas=ref.current;
    if(!canvas||before.length<2) return;
    const dpr=window.devicePixelRatio||1;
    canvas.width=w*dpr; canvas.height=h*dpr;
    canvas.style.width=`${w}px`; canvas.style.height=`${h}px`;
    const ctx=canvas.getContext("2d"); ctx.scale(dpr,dpr); ctx.clearRect(0,0,w,h);
    const pad=10, maxN=Math.max(before.length,after.length);
    const px=i=>pad+(i/(maxN-1))*(w-pad*2);
    const py=v=>h-pad-(v)*(h-pad*2);

    // Grid + threshold
    [[0.25,"rgba(255,255,255,0.05)",[]], [0.55,"rgba(239,68,68,0.3)",[4,3]], [0.75,"rgba(255,255,255,0.05)",[]]].forEach(([g,col,dash])=>{
      const gy=py(g); ctx.strokeStyle=col; ctx.lineWidth=1; ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(pad,gy); ctx.lineTo(w-pad,gy); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.fillStyle="rgba(239,68,68,0.5)"; ctx.font="9px monospace";
    ctx.fillText("DEFECT THRESHOLD (55%)", pad+4, py(0.55)-4);

    // Before fill
    ctx.beginPath(); ctx.moveTo(px(0),py(before[0]));
    for(let i=1;i<before.length;i++){const cx=(px(i-1)+px(i))/2; ctx.bezierCurveTo(cx,py(before[i-1]),cx,py(before[i]),px(i),py(before[i]));}
    ctx.lineTo(px(before.length-1),h-pad); ctx.lineTo(px(0),h-pad); ctx.closePath();
    const fg=ctx.createLinearGradient(0,0,0,h); fg.addColorStop(0,"rgba(239,68,68,0.2)"); fg.addColorStop(1,"rgba(239,68,68,0.01)");
    ctx.fillStyle=fg; ctx.fill();

    // Before line
    ctx.beginPath(); ctx.moveTo(px(0),py(before[0]));
    for(let i=1;i<before.length;i++){const cx=(px(i-1)+px(i))/2; ctx.bezierCurveTo(cx,py(before[i-1]),cx,py(before[i]),px(i),py(before[i]));}
    ctx.strokeStyle="#ef4444"; ctx.lineWidth=2; ctx.setLineDash([]); ctx.stroke();

    // After line
    ctx.setLineDash([5,4]);
    ctx.beginPath(); ctx.moveTo(px(0),py(after[0]));
    for(let i=1;i<after.length;i++){const cx=(px(i-1)+px(i))/2; ctx.bezierCurveTo(cx,py(after[i-1]),cx,py(after[i]),px(i),py(after[i]));}
    ctx.strokeStyle="#22d3a5"; ctx.lineWidth=1.8; ctx.stroke(); ctx.setLineDash([]);
  }, [before,after,w,h]);
  return (
    <div style={{position:"relative"}}>
      <canvas ref={ref} style={{display:"block"}} />
      <div style={{position:"absolute",bottom:6,right:8,display:"flex",gap:14,fontSize:10}}>
        <span style={{color:"#ef4444"}}>━━ Raw Risk</span>
        <span style={{color:"#22d3a5"}}>╌╌ After Correction</span>
      </div>
    </div>
  );
}

// ─── Primitive components ──────────────────────────────────────────────────
const LiveBadge = () => (
  <span style={{display:"inline-flex",alignItems:"center",gap:6,padding:"5px 10px",borderRadius:6,fontSize:10,fontWeight:700,letterSpacing:"0.2em",textTransform:"uppercase",background:"rgba(34,211,165,0.12)",border:"1px solid rgba(34,211,165,0.35)",color:"#22d3a5"}}>
    <span style={{position:"relative",display:"inline-flex",width:8,height:8}}>
      <span style={{position:"absolute",inset:0,borderRadius:"50%",background:"#22d3a5",animation:"ping 1.2s cubic-bezier(0,0,0.2,1) infinite",opacity:0.7}} />
      <span style={{position:"relative",width:8,height:8,borderRadius:"50%",background:"#22d3a5"}} />
    </span>
    LIVE
  </span>
);

const StatusPill = ({ severity, prediction }) => {
  const col=C.sev[severity]||C.safe, bg=C.sevBg[severity]||C.sevBg.SAFE;
  const label={SAFE:"STABLE",WARNING:"WARNING",CRITICAL:"CRITICAL"}[severity]||"STABLE";
  return (
    <div style={{display:"flex",alignItems:"center",gap:10,padding:"6px 14px",borderRadius:8,background:bg,border:`1px solid ${col}33`}}>
      <span style={{color:col,fontSize:11,fontWeight:700,letterSpacing:"0.14em"}}>
        {severity==="CRITICAL"?"⬤":severity==="WARNING"?"◆":"●"} {label}
      </span>
      <span style={{color:"rgba(255,255,255,0.18)",fontSize:10}}>│</span>
      <span style={{color:C.pred[prediction]||C.safe,fontSize:10,letterSpacing:"0.1em"}}>
        {(prediction||"NOMINAL").replace(/_/g," ")}
      </span>
    </div>
  );
};

const AnomalyChip = ({ type, severity, animate=false }) => {
  const col=C.sev[severity]||C.warn, bg=C.sevBg[severity]||C.sevBg.WARNING;
  return (
    <span style={{display:"inline-flex",alignItems:"center",gap:5,padding:"2px 7px",borderRadius:4,fontSize:9,fontFamily:"inherit",fontWeight:700,textTransform:"uppercase",letterSpacing:"0.1em",background:bg,color:col,border:`1px solid ${col}33`}}>
      {animate&&<span style={{position:"relative",display:"inline-flex",width:6,height:6}}>
        <span style={{position:"absolute",inset:0,borderRadius:"50%",background:col,animation:"ping 1s cubic-bezier(0,0,0.2,1) infinite",opacity:0.75}}/>
        <span style={{position:"relative",width:6,height:6,borderRadius:"50%",background:col}}/>
      </span>}
      {(type||severity||"ANOMALY").replace(/_/g," ")}
    </span>
  );
};

const ZBar = ({ label, value, color }) => {
  const w=clamp(value/8,0,1)*100, c=value>5?C.crit:value>2.5?C.warn:color;
  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",fontSize:10,marginBottom:4}}>
        <span style={{color:"rgba(255,255,255,0.4)"}}>{label}</span>
        <span style={{color:c,fontWeight:600}}>{value.toFixed(2)}σ</span>
      </div>
      <div style={{height:5,borderRadius:3,background:"rgba(255,255,255,0.06)",overflow:"hidden"}}>
        <div style={{width:`${w}%`,height:"100%",borderRadius:3,background:c,transition:"width 0.4s ease, background 0.3s",boxShadow:value>4?`0 0 8px ${c}`:"none"}}/>
      </div>
    </div>
  );
};

const Panel = ({ children, style={} }) => (
  <div style={{borderRadius:12,padding:20,background:"rgba(255,255,255,0.028)",border:"1px solid rgba(255,255,255,0.07)",...style}}>
    {children}
  </div>
);

const SHead = ({ children, right }) => (
  <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:16}}>
    <span style={{fontSize:9,letterSpacing:"0.22em",textTransform:"uppercase",color:"rgba(255,255,255,0.35)"}}>
      {children}
    </span>
    {right}
  </div>
);

// ─── KPI Card ──────────────────────────────────────────────────────────────
function KpiCard({ label, value, unit, color, sublabel, spark, glow, extra }) {
  const glowStyle = glow==="red"
    ? {boxShadow:"0 0 20px rgba(239,68,68,0.22),inset 0 0 20px rgba(239,68,68,0.04)",background:"rgba(239,68,68,0.08)",border:"1px solid rgba(239,68,68,0.25)"}
    : glow==="yellow"
    ? {boxShadow:"0 0 18px rgba(245,158,11,0.18),inset 0 0 18px rgba(245,158,11,0.04)",background:"rgba(245,158,11,0.07)",border:"1px solid rgba(245,158,11,0.22)"}
    : {background:"rgba(255,255,255,0.028)",border:"1px solid rgba(255,255,255,0.07)"};
  return (
    <div style={{borderRadius:12,padding:16,display:"flex",flexDirection:"column",gap:12,transition:"all 0.4s",...glowStyle}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
        <span style={{fontSize:9,letterSpacing:"0.2em",textTransform:"uppercase",color:"rgba(255,255,255,0.35)"}}>{label}</span>
        {sublabel&&<span style={{fontSize:9,color:"rgba(255,255,255,0.28)"}}>{sublabel}</span>}
      </div>
      <div style={{display:"flex",alignItems:"baseline",gap:5}}>
        <span style={{fontSize:24,fontWeight:700,color:color||"#fff",letterSpacing:"-0.03em",lineHeight:1}}>{value}</span>
        {unit&&<span style={{fontSize:11,color:"rgba(255,255,255,0.3)"}}>{unit}</span>}
      </div>
      {spark&&spark.length>3&&<Sparkline data={spark} color={color||"#fff"} fill w={180} h={38}/>}
      {extra}
    </div>
  );
}

// ─── Main App ──────────────────────────────────────────────────────────────
export default function App() {
  const [running,   setRunning]   = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [tickCount, setTickCount] = useState(0);
  const [latest,    setLatest]    = useState(null);
  const [stats,     setStats]     = useState(null);
  const [anomalies, setAnomalies] = useState([]);
  const [chart,     setChart]     = useState({
    tempDev:[], extDev:[], zDev:[], risk:[], corrRisk:[],
    nozzleActual:[], extActual:[], timestamps:[],
    aidxTemp:[], aidxExt:[], aidxZ:[],
  });
  const [tab,       setTab]       = useState("telemetry");
  const [errMsg,    setErrMsg]    = useState(null);
  const esRef = useRef(null);
  const cw = 430;

  const ingestRows = useCallback((rows) => {
    if (!rows?.length) return;
    setLatest(rows[rows.length-1]);
    setTickCount(t => t+rows.length);
    setChart(prev => {
      const push = (arr,vals) => [...arr,...vals].slice(-MAX_CHART_PTS);
      const aidxT=[...prev.aidxTemp], aidxE=[...prev.aidxExt], aidxZ=[...prev.aidxZ];
      rows.forEach((r,i)=>{
        const idx=prev.tempDev.length+i;
        if(r.anomaly_type){aidxT.push(idx);aidxE.push(idx);aidxZ.push(idx);}
      });
      const trim=arr=>arr.map(x=>x-rows.length).filter(x=>x>=0);
      return {
        tempDev:      push(prev.tempDev,    rows.map(r=>r.temp_dev??0)),
        extDev:       push(prev.extDev,     rows.map(r=>r.ext_dev??0)),
        zDev:         push(prev.zDev,       rows.map(r=>r.z_dev??0)),
        risk:         push(prev.risk,       rows.map(r=>r.defect_risk??0)),
        corrRisk:     push(prev.corrRisk,   rows.map(r=>Math.max(0,(r.defect_risk??0)-0.12))),
        nozzleActual: push(prev.nozzleActual,rows.map(r=>r.nozzle_actual??240)),
        extActual:    push(prev.extActual,  rows.map(r=>r.ext_actual??100)),
        timestamps:   push(prev.timestamps, rows.map(r=>r.timestamp)),
        aidxTemp:trim(aidxT), aidxExt:trim(aidxE), aidxZ:trim(aidxZ),
      };
    });
    const newA=rows.filter(r=>r.anomaly_type).map(r=>({
      timestamp:r.timestamp,type:r.anomaly_type,severity:r.severity,
      temp_dev:r.temp_dev,ext_dev:r.ext_dev,z_dev:r.z_dev,risk:r.defect_risk,
    }));
    if(newA.length) setAnomalies(prev=>[...newA,...prev].slice(0,MAX_ANOMALIES));
  },[]);

  const startSim = async () => {
    setErrMsg(null);
    setChart({tempDev:[],extDev:[],zDev:[],risk:[],corrRisk:[],nozzleActual:[],extActual:[],timestamps:[],aidxTemp:[],aidxExt:[],aidxZ:[]});
    setAnomalies([]); setLatest(null); setStats(null); setTickCount(0);
    try {
      const res = await fetch(`${API}/api/simulate/start?minutes=1440`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) {
        const text = await res.text();
        console.error("Backend error:", res.status, text);
        setErrMsg(`Backend responded with error ${res.status}. Check console.`);
        return;
      }
      const d = await res.json();
      setSessionId(d.session_id);
    } catch(e) {
      console.error("Fetch failed:", e);
      setErrMsg(`Cannot reach backend at ${API}. Check network/CORS.`);
      return;
    }
    if (esRef.current) esRef.current.close();
    const es = new EventSource(`${API}/api/simulate/stream?batch=3`);
    esRef.current = es;
    es.onmessage = e => {
      try {
        const p = JSON.parse(e.data);
        if (p.done) { setRunning(false); es.close(); return; }
        if (p.error) { setErrMsg(p.error); es.close(); setRunning(false); return; }
        ingestRows(p.rows || []);
        if (p.stats) setStats(p.stats);
      } catch(_) {}
    };
    es.onerror = () => {
      console.error("SSE stream failed");
      setErrMsg("Stream connection failed. Check backend is running.");
      setRunning(false);
      es.close();
    };
    setRunning(true);
  };

  const stopSim = () => {
    esRef.current?.close(); esRef.current = null;
    fetch(`${API}/api/simulate/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    }).catch(e => console.error("Stop failed:", e));
    setRunning(false);
  };

  useEffect(()=>()=>esRef.current?.close(),[]);

  const sev   = latest?.severity    || "SAFE";
  const pred  = latest?.prediction  || "NOMINAL";
  const risk  = latest?.defect_risk ?? 0;
  const critC = useMemo(()=>anomalies.filter(a=>a.severity==="CRITICAL").length,[anomalies]);
  const warnC = useMemo(()=>anomalies.filter(a=>a.severity==="WARNING").length,[anomalies]);

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&display=swap');
        *{box-sizing:border-box;margin:0;padding:0;}
        html,body,#root{height:100%;}
        body{background:#050812;color:#fff;font-family:'Space Mono',monospace;-webkit-font-smoothing:antialiased;}
        ::-webkit-scrollbar{width:4px;height:4px;}
        ::-webkit-scrollbar-track{background:transparent;}
        ::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.12);border-radius:2px;}
        @keyframes ping{75%,100%{transform:scale(2);opacity:0;}}
        @keyframes slideIn{from{opacity:0;transform:translateX(-6px);}to{opacity:1;transform:none;}}
        .slide-in{animation:slideIn 0.25s ease-out;}
        .chart-grid{
          background-image:
            linear-gradient(rgba(255,255,255,0.03) 1px,transparent 1px),
            linear-gradient(90deg,rgba(255,255,255,0.03) 1px,transparent 1px);
          background-size:48px 24px;
        }
      `}</style>

      <div style={{minHeight:"100vh",background:"#050812",fontFamily:"'Space Mono',monospace"}}>

        {/* Header */}
        <header style={{position:"sticky",top:0,zIndex:30,background:"rgba(5,8,18,0.9)",backdropFilter:"blur(12px)",borderBottom:"1px solid rgba(255,255,255,0.07)",padding:"0 32px",height:60,display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <div style={{display:"flex",alignItems:"center",gap:20}}>
            <div>
              <div style={{fontSize:15,fontWeight:700,letterSpacing:"0.25em",color:"rgba(255,255,255,0.92)"}}>COGNIPRINT</div>
              <div style={{fontSize:8,letterSpacing:"0.35em",color:"rgba(255,255,255,0.3)",textTransform:"uppercase"}}>AI Print Quality Monitor</div>
            </div>
            {sessionId&&<div style={{fontSize:9,color:"rgba(255,255,255,0.3)",paddingLeft:16,borderLeft:"1px solid rgba(255,255,255,0.07)"}}>
              Session {sessionId} &nbsp;·&nbsp; {tickCount} ticks
            </div>}
          </div>
          <div style={{display:"flex",alignItems:"center",gap:12}}>
            {running&&<LiveBadge/>}
            {latest&&<StatusPill severity={sev} prediction={pred}/>}
            <button onClick={running?stopSim:startSim} style={{
              padding:"8px 22px",borderRadius:8,fontSize:11,fontWeight:700,letterSpacing:"0.15em",textTransform:"uppercase",cursor:"pointer",transition:"all 0.2s",fontFamily:"inherit",
              background:running?"rgba(239,68,68,0.13)":"rgba(34,211,165,0.13)",
              border:running?"1px solid rgba(239,68,68,0.45)":"1px solid rgba(34,211,165,0.45)",
              color:running?"#ef4444":"#22d3a5",
            }}>
              {running?"⬛ Stop":"▶ Start Simulation"}
            </button>
          </div>
        </header>

        {/* Error */}
        {errMsg&&<div style={{background:"rgba(239,68,68,0.10)",border:"1px solid rgba(239,68,68,0.28)",borderRadius:8,margin:"14px 32px",padding:"10px 16px",fontSize:12,color:"#ef4444"}}>
          ⚠ {errMsg}
        </div>}

        {/* Empty state */}
        {!latest&&!running&&<div style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",height:"70vh",gap:14,opacity:0.38}}>
          <div style={{fontSize:52}}>🖨</div>
          <div style={{fontSize:11,letterSpacing:"0.25em",textTransform:"uppercase"}}>Press Start Simulation to begin monitoring</div>
          <div style={{fontSize:10,color:"rgba(255,255,255,0.4)",maxWidth:360,textAlign:"center",lineHeight:2}}>
            Streams live telemetry · Detects anomalies in real-time<br/>
            Predicts print defects before they become visible
          </div>
        </div>}

        {/* Dashboard */}
        {latest&&<main style={{padding:"22px 32px",maxWidth:1440,margin:"0 auto",display:"flex",flexDirection:"column",gap:18}}>

          {/* KPIs */}
          <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:12}}>
            <KpiCard label="Temp Deviation" value={fmt3(latest.temp_dev)} unit="°C"
              color={C.sev[latest.zones?.temp_dev===3?"CRITICAL":latest.zones?.temp_dev===2?"WARNING":"SAFE"]}
              sublabel={`Zone ${latest.zones?.temp_dev??1}`} spark={chart.tempDev}
              glow={latest.zones?.temp_dev===3?"red":latest.zones?.temp_dev===2?"yellow":null}/>
            <KpiCard label="Extrusion Dev" value={fmt3(latest.ext_dev)} unit="%"
              color={C.sev[latest.zones?.ext_dev===3?"CRITICAL":latest.zones?.ext_dev===2?"WARNING":"SAFE"]}
              sublabel={`Zone ${latest.zones?.ext_dev??1}`} spark={chart.extDev}
              glow={latest.zones?.ext_dev===3?"red":latest.zones?.ext_dev===2?"yellow":null}/>
            <KpiCard label="Z-Axis Dev" value={fmt3(latest.z_dev)} unit="mm"
              color={C.sev[latest.zones?.z_dev===3?"CRITICAL":latest.zones?.z_dev===2?"WARNING":"SAFE"]}
              sublabel={`Zone ${latest.zones?.z_dev??1}`} spark={chart.zDev}
              glow={latest.zones?.z_dev===3?"red":latest.zones?.z_dev===2?"yellow":null}/>
            <KpiCard label="Defect Risk" value={pct(risk)}
              color={risk>0.55?C.crit:risk>0.2?C.warn:C.safe}
              sublabel={pred.replace(/_/g," ")} spark={chart.risk}
              glow={risk>0.55?"red":risk>0.2?"yellow":null}
              extra={<div style={{height:4,borderRadius:2,background:"rgba(255,255,255,0.06)",overflow:"hidden",marginTop:-4}}>
                <div style={{width:pct(risk),height:"100%",borderRadius:2,background:risk>0.55?C.crit:risk>0.2?C.warn:C.safe,transition:"width 0.5s ease",boxShadow:risk>0.4?`0 0 8px ${C.crit}`:"none"}}/>
              </div>}/>
          </div>

          {/* Tabs */}
          <div style={{display:"flex",gap:2,borderBottom:"1px solid rgba(255,255,255,0.07)"}}>
            {[["telemetry","📈 Telemetry"],["risk","🎯 Risk & Predictions"],["anomalies","⚡ Anomaly Log"]].map(([id,lbl])=>(
              <button key={id} onClick={()=>setTab(id)} style={{
                padding:"7px 16px",fontSize:10,letterSpacing:"0.14em",textTransform:"uppercase",cursor:"pointer",
                background:"none",border:"none",borderBottom:tab===id?"2px solid #22d3a5":"2px solid transparent",
                color:tab===id?"#22d3a5":"rgba(255,255,255,0.35)",transition:"all 0.2s",fontFamily:"inherit",
              }}>
                {lbl}
                {id==="anomalies"&&anomalies.length>0&&<span style={{marginLeft:6,background:"rgba(239,68,68,0.22)",color:"#ef4444",borderRadius:10,padding:"1px 5px",fontSize:9}}>{anomalies.length}</span>}
              </button>
            ))}
          </div>

          {/* TELEMETRY TAB */}
          {tab==="telemetry"&&(
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
              <Panel>
                <SHead right={latest.anomaly_type&&<AnomalyChip type={latest.anomaly_type} severity={latest.severity} animate/>}>
                  Channel Deviations — last {chart.tempDev.length} ticks
                </SHead>
                <div style={{display:"flex",flexDirection:"column",gap:16}}>
                  {[
                    {lbl:"NOZZLE TEMP DEV (°C)", data:chart.tempDev, col:C.temp, aidx:chart.aidxTemp},
                    {lbl:"EXTRUSION DEV (%)",    data:chart.extDev,  col:C.ext,  aidx:chart.aidxExt},
                    {lbl:"Z-AXIS DEV (mm)",      data:chart.zDev,    col:C.z,    aidx:chart.aidxZ},
                  ].map(({lbl,data,col,aidx})=>(
                    <div key={lbl}>
                      <div style={{fontSize:9,letterSpacing:"0.16em",color:"rgba(255,255,255,0.3)",marginBottom:5}}>{lbl}</div>
                      <div className="chart-grid" style={{borderRadius:6,overflow:"hidden"}}>
                        <Sparkline data={data} color={col} fill w={cw} h={58} aidx={aidx}/>
                      </div>
                    </div>
                  ))}
                </div>
              </Panel>

              <div style={{display:"flex",flexDirection:"column",gap:12}}>
                <Panel>
                  <SHead>Live Readings — {latest.timestamp}</SHead>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"5px 0"}}>
                    {[
                      ["Nozzle Target",`${fmt2(latest.nozzle_target)}°C`],
                      ["Nozzle Actual",`${fmt2(latest.nozzle_actual)}°C`],
                      ["Ext Target",   `${fmt2(latest.ext_target)}%`],
                      ["Ext Actual",   `${fmt2(latest.ext_actual)}%`],
                      ["Z Target",     `${fmt2(latest.z_target)} mm`],
                      ["Z Actual",     `${fmt2(latest.z_actual)} mm`],
                    ].map(([k,v])=>(
                      <div key={k} style={{display:"flex",justifyContent:"space-between",fontSize:12,padding:"4px 0",borderBottom:"1px solid rgba(255,255,255,0.04)"}}>
                        <span style={{color:"rgba(255,255,255,0.38)"}}>{k}</span>
                        <span style={{fontWeight:600}}>{v}</span>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel>
                  <SHead>Z-Scores (deviation in σ)</SHead>
                  <div style={{display:"flex",flexDirection:"column",gap:14}}>
                    <ZBar label="Temperature" value={latest.z_scores?.temp_dev??0} color={C.temp}/>
                    <ZBar label="Extrusion"   value={latest.z_scores?.ext_dev??0}  color={C.ext}/>
                    <ZBar label="Z-Axis"      value={latest.z_scores?.z_dev??0}    color={C.z}/>
                  </div>
                  <div style={{marginTop:10,fontSize:9,color:"rgba(255,255,255,0.25)",lineHeight:1.8}}>
                    &gt;2σ = WARNING &nbsp;│&nbsp; &gt;5σ = CRITICAL
                  </div>
                </Panel>

                <Panel>
                  <SHead>Session Summary</SHead>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
                    {[
                      {lbl:"Total Ticks",  val:tickCount,        col:null},
                      {lbl:"Anomalies",    val:anomalies.length, col:anomalies.length>0?C.warn:null},
                      {lbl:"Warnings",     val:warnC,            col:warnC>0?C.warn:null},
                      {lbl:"Criticals",    val:critC,            col:critC>0?C.crit:null},
                      {lbl:"Avg Temp Dev", val:`${fmt3(stats?.avg_temp_dev??0)}°C`, col:null},
                      {lbl:"Avg Ext Dev",  val:`${fmt3(stats?.avg_ext_dev??0)}%`,   col:null},
                    ].map(({lbl,val,col})=>(
                      <div key={lbl} style={{padding:"8px 10px",borderRadius:8,background:"rgba(255,255,255,0.04)"}}>
                        <div style={{fontSize:8,color:"rgba(255,255,255,0.3)",letterSpacing:"0.14em",textTransform:"uppercase",marginBottom:4}}>{lbl}</div>
                        <div style={{fontSize:16,fontWeight:700,color:col||"#fff"}}>{val}</div>
                      </div>
                    ))}
                  </div>
                </Panel>
              </div>
            </div>
          )}

          {/* RISK TAB */}
          {tab==="risk"&&(
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
              <Panel>
                <SHead right={<span style={{fontSize:10,color:"rgba(255,255,255,0.3)"}}>0 → 100%</span>}>
                  Defect Risk Before &amp; After Intervention
                </SHead>
                <div className="chart-grid" style={{borderRadius:8,overflow:"hidden"}}>
                  <BeforeAfterChart before={chart.risk} after={chart.corrRisk} w={cw} h={110}/>
                </div>
                <div style={{marginTop:14,display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
                  {[
                    {lbl:"Current Risk",     val:pct(risk),                     col:risk>0.55?C.crit:risk>0.2?C.warn:C.safe},
                    {lbl:"After Correction", val:pct(Math.max(0,risk-0.12)),    col:C.safe},
                    {lbl:"Risk Reduced",     val:pct(Math.min(risk,0.12)),      col:C.safe},
                  ].map(({lbl,val,col})=>(
                    <div key={lbl} style={{textAlign:"center",padding:"10px 8px",borderRadius:8,background:"rgba(255,255,255,0.04)"}}>
                      <div style={{fontSize:8,color:"rgba(255,255,255,0.3)",textTransform:"uppercase",letterSpacing:"0.14em",marginBottom:6}}>{lbl}</div>
                      <div style={{fontSize:18,fontWeight:700,color:col}}>{val}</div>
                    </div>
                  ))}
                </div>
              </Panel>

              <div style={{display:"flex",flexDirection:"column",gap:12}}>
                <Panel>
                  <SHead>Risk Trend</SHead>
                  <div className="chart-grid" style={{borderRadius:8,overflow:"hidden"}}>
                    <Sparkline data={chart.risk} color={C.risk} fill w={cw} h={90} showZero={false}/>
                  </div>
                </Panel>

                <Panel>
                  <SHead>Tick Distribution</SHead>
                  {(()=>{
                    const total=tickCount||1;
                    const wn=stats?.warnings||warnC, cr=stats?.criticals||critC, nm=total-wn-cr;
                    return(
                      <div style={{display:"flex",flexDirection:"column",gap:10}}>
                        {[
                          {lbl:"Nominal",  count:nm, col:C.safe, frac:nm/total},
                          {lbl:"Warning",  count:wn, col:C.warn, frac:wn/total},
                          {lbl:"Critical", count:cr, col:C.crit, frac:cr/total},
                        ].map(({lbl,count,col,frac})=>(
                          <div key={lbl} style={{display:"flex",alignItems:"center",gap:10}}>
                            <span style={{fontSize:9,color:"rgba(255,255,255,0.35)",width:56,textTransform:"uppercase",letterSpacing:"0.1em"}}>{lbl}</span>
                            <div style={{flex:1,height:6,borderRadius:3,background:"rgba(255,255,255,0.06)",overflow:"hidden"}}>
                              <div style={{width:`${clamp(frac,0,1)*100}%`,height:"100%",background:col,borderRadius:3,transition:"width 0.6s ease"}}/>
                            </div>
                            <span style={{fontSize:10,color:col,width:36,textAlign:"right",fontWeight:600}}>{count}</span>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </Panel>

                <Panel>
                  <SHead>Current Prediction</SHead>
                  <div style={{textAlign:"center",padding:"16px 0"}}>
                    <div style={{fontSize:9,letterSpacing:"0.2em",textTransform:"uppercase",color:"rgba(255,255,255,0.3)",marginBottom:8}}>Status</div>
                    <div style={{fontSize:22,fontWeight:700,color:C.pred[pred]||C.safe,letterSpacing:"0.05em"}}>
                      {pred.replace(/_/g," ")}
                    </div>
                    <div style={{fontSize:10,color:"rgba(255,255,255,0.3)",marginTop:8}}>
                      {pred==="DEFECT_LIKELY"?"Pause and inspect — defect probability high":
                       pred==="MONITOR"?"Monitor closely — anomaly detected":
                       "Parameters nominal — continue print"}
                    </div>
                  </div>
                </Panel>
              </div>
            </div>
          )}

          {/* ANOMALY LOG TAB */}
          {tab==="anomalies"&&(
            <Panel>
              <SHead right={
                <div style={{display:"flex",gap:14,fontSize:10}}>
                  <span style={{color:C.crit}}>● {critC} Critical</span>
                  <span style={{color:C.warn}}>● {warnC} Warning</span>
                </div>
              }>
                Anomaly Event Log — {anomalies.length} events detected
              </SHead>
              {anomalies.length===0
                ? <div style={{textAlign:"center",padding:"40px 0",color:"rgba(255,255,255,0.3)",fontSize:12}}>No anomalies detected yet.</div>
                : <div style={{overflowX:"auto"}}>
                    <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
                      <thead>
                        <tr style={{borderBottom:"1px solid rgba(255,255,255,0.07)"}}>
                          {["#","Time","Type","Severity","Temp Dev","Ext Dev","Z Dev","Risk"].map(h=>(
                            <th key={h} style={{padding:"5px 14px 8px 0",textAlign:"left",fontWeight:400,fontSize:9,letterSpacing:"0.18em",textTransform:"uppercase",color:"rgba(255,255,255,0.3)"}}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {anomalies.map((a,i)=>(
                          <tr key={i} className={i===0?"slide-in":""} style={{
                            borderBottom:"1px solid rgba(255,255,255,0.04)",
                            background:i===0?C.sevBg[a.severity]:"transparent",
                            transition:"background 0.3s",
                          }}>
                            <td style={{padding:"8px 14px 8px 0",color:"rgba(255,255,255,0.28)",fontSize:9}}>{anomalies.length-i}</td>
                            <td style={{padding:"8px 14px 8px 0",color:"rgba(255,255,255,0.5)"}}>{a.timestamp}</td>
                            <td style={{padding:"8px 14px 8px 0"}}><AnomalyChip type={a.type} severity={a.severity} animate={i===0}/></td>
                            <td style={{padding:"8px 14px 8px 0",color:C.sev[a.severity],fontWeight:600}}>{a.severity}</td>
                            <td style={{padding:"8px 14px 8px 0",color:Math.abs(a.temp_dev??0)>1.5?C.crit:undefined}}>{fmt3(a.temp_dev)}°C</td>
                            <td style={{padding:"8px 14px 8px 0",color:Math.abs(a.ext_dev??0)>2?C.crit:undefined}}>{fmt3(a.ext_dev)}%</td>
                            <td style={{padding:"8px 14px 8px 0",color:Math.abs(a.z_dev??0)>0.1?C.crit:undefined}}>{fmt3(a.z_dev)} mm</td>
                            <td style={{padding:"8px 0",color:(a.risk??0)>0.55?C.crit:(a.risk??0)>0.2?C.warn:C.safe,fontWeight:700}}>{pct(a.risk??0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
              }
            </Panel>
          )}

        </main>}

        {/* Footer */}
        <footer style={{textAlign:"center",padding:"20px 32px",fontSize:9,color:"rgba(255,255,255,0.2)",letterSpacing:"0.2em",textTransform:"uppercase",borderTop:"1px solid rgba(255,255,255,0.06)",marginTop:32}}>
          COGNIPRINT © 2026 — AI-Powered FDM Print Quality Monitoring
        </footer>
      </div>
    </>
  );
}
