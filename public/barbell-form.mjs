const visible = p => p && (p.visibility ?? 0) >= .6 && p.x > .02 && p.x < .98 && p.y > .02 && p.y < .98;
function side(lm, sides) {
  return sides.map(ids=>ids.map(id=>lm?.[id])).filter(points=>points.every(visible))
    .sort((a,b)=>b.reduce((n,p)=>n+p.visibility,0)-a.reduce((n,p)=>n+p.visibility,0))[0];
}
function angle(a,b,c,w,h) {
  const ax = (a.x-b.x)*w, ay = (a.y-b.y)*h, cx = (c.x-b.x)*w, cy = (c.y-b.y)*h;
  const length = Math.hypot(ax,ay)*Math.hypot(cx,cy);
  return length > 1 ? Math.acos(Math.max(-1, Math.min(1,(ax*cx+ay*cy)/length)))*180/Math.PI : NaN;
}

export function benchFrame(lm,w,h) {
  const joints = side(lm,[[11,13,15,23],[12,14,16,24]]);
  if (!joints) return {ok:false,msg:"Move the camera so it can see your near shoulder, elbow, wrist, and hip."};
  const [shoulder,elbow,wrist,hip] = joints;
  const horizontal = Math.abs(shoulder.x-hip.x)*w;
  const elbowAngle = angle(shoulder,elbow,wrist,w,h);
  if (horizontal < w*.09 || Math.abs(shoulder.y-hip.y)*h > horizontal*.4 || !Number.isFinite(elbowAngle))
    return {ok:false,msg:"Use a side view at bench height. Keep your torso and near arm visible."};
  if (wrist.y > shoulder.y+.055) return {ok:false,msg:"I lost the press position. Keep the near wrist visible above the bench."};
  return {ok:true,view:"side",angle:elbowAngle};
}

export function deadliftFrame(lm,w,h) {
  const joints = side(lm,[[11,23,25,27],[12,24,26,28]]);
  if (!joints) return {ok:false,msg:"Keep your near shoulder, hip, knee, and ankle in view from the side."};
  const [shoulder,hip,knee,ankle] = joints;
  const kneeAngle = angle(hip,knee,ankle,w,h);
  const dx = Math.abs(shoulder.x-hip.x)*w, dy = (hip.y-shoulder.y)*h;
  if (Math.hypot(dx,dy) < h*.10 || hip.y >= ankle.y || !Number.isFinite(kneeAngle))
    return {ok:false,msg:"Use a side view and move back until your full body is visible."};
  const torsoAngle = Math.atan2(dx,Math.max(0,dy))*180/Math.PI;
  return {ok:true,view:"side",angle:torsoAngle,kneeAngle};
}

export function createBarbellAnalyzer(lift) {
  const bench = lift === "barbell-bench-press";
  const frame = bench ? benchFrame : deadliftFrame;
  let readyAt = null, start = null, bottomTime = 0, extreme = null, frames = 0, tracked = 0, partials = 0, topSince = null;
  const reps = [];
  const clear = () => { readyAt = start = extreme = topSince = null; };
  return {
    get count() { return reps.length; },
    push({t,lm,w,h}) {
      const status = frame(lm,w,h);
      frames++;
      let event = null;
      if (!status.ok) {
        if (start !== null) partials++;
        clear();
        return {status,event,lost:0,standing:0};
      }
      tracked++;
      const a = status.angle;
      const top = bench ? a >= 154 : a <= 16 && status.kneeAngle >= 152;
      const bottom = bench ? a <= 111 : a >= 40;
      if (bench) {
        if (top) {
          if (start !== null) {
            if (extreme <= 111 && t-start >= .45) {
              reps.push({n:reps.length+1,t0:start,descent:bottomTime-start,pause:0,ascent:t-bottomTime,minAngle:Math.round(extreme)});
              event = {type:"rep"};
            } else partials++;
            start = extreme = null;
          }
          readyAt = t; topSince ??= t;
        } else if (readyAt !== null && a < 145) {
          topSince = null;
          if (start === null || a < extreme) { start ??= t; extreme = a; bottomTime = t; }
        }
      } else if (bottom) {
        if (start !== null) partials++;
        readyAt = t; extreme = Math.max(extreme ?? a,a); start = null; topSince = null;
      } else if (readyAt !== null) {
        start ??= t;
        if (top) {
          if (t-readyAt >= .35) {
            reps.push({n:reps.length+1,t0:readyAt,descent:0,pause:0,ascent:t-readyAt,minAngle:Math.round(extreme)});
            event = {type:"rep"};
          } else partials++;
          readyAt = start = extreme = null; topSince = t;
        }
      } else if (top) topSince ??= t;
      else topSince = null;
      return {status,event,lost:0,standing:topSince === null ? 0 : t-topSince};
    },
    summary() {
      const values = reps.map(r=>r.minAngle);
      const metric = bench ? "bottom elbow angle" : "starting torso angle from upright";
      const pointers = values.length ?
        [`Visible ${metric}: ${Math.min(...values)}–${Math.max(...values)}°. Compare reps filmed from the same fixed side view.`] :
        ["No complete cycles were detected. Keep the required landmarks visible for the full movement."];
      return {reps,partials,pointers,view:"side",lowConfReps:[],trackedPct:Math.round(100*tracked/Math.max(frames,1))};
    }
  };
}
