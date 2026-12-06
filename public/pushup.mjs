export function pushupFrame(lm, w, h) {
  const visible = p => p && (p.visibility ?? 0) >= .55 && p.x > .02 && p.x < .98 && p.y > .02 && p.y < .98;
  const sides = [[11,13,15,23,27], [12,14,16,24,28]].map(ids => ids.map(i => lm?.[i])).filter(side => side.every(visible));
  if (!sides.length) return {ok:false, msg:"Keep your shoulder, elbow, wrist, hip and ankle visible from the side."};
  sides.sort((a,b) => b.reduce((n,p)=>n+p.visibility,0) - a.reduce((n,p)=>n+p.visibility,0));
  const [shoulder, elbow, wrist, hip, ankle] = sides[0];
  if (Math.abs(shoulder.x-ankle.x)*w < Math.abs(shoulder.y-ankle.y)*h*1.4 ||
      Math.abs(shoulder.x-hip.x) < .08) return {ok:false, msg:"Turn side-on and get into a full push-up position."};
  const a = [(shoulder.x-elbow.x)*w,(shoulder.y-elbow.y)*h], b = [(wrist.x-elbow.x)*w,(wrist.y-elbow.y)*h];
  const length = Math.hypot(...a)*Math.hypot(...b);
  if (length < 1) return {ok:false, msg:"Keep the near arm visible."};
  const angle = Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/length)))*180/Math.PI;
  return {ok:true, view:"side", angle};
}

export function createPushupAnalyzer() {
  let armed = false, rep = null, topSince = null, tracked = 0, frames = 0, partials = 0;
  const reps = [];
  return {
    get count() { return reps.length; },
    push({t,lm,w,h}) {
      const status = pushupFrame(lm,w,h);
      let event = null;
      frames++;
      if (!status.ok) {
        if (rep) partials++;
        armed = false; rep = null; topSince = null;
        return {status, event, lost:0, standing:0};
      }
      tracked++;
      const angle = status.angle;
      if (angle >= 155) {
        if (rep) {
          if (rep.minAngle <= 115 && t - rep.t0 >= .45) {
            reps.push({n:reps.length+1, t0:rep.t0, descent:rep.bottom-rep.t0, pause:0, ascent:t-rep.bottom,
              minAngle:Math.round(rep.minAngle), lowConf:false});
            event = {type:"rep"};
          } else partials++;
          rep = null;
        }
        armed = true; topSince ??= t;
      } else {
        topSince = null;
        if (armed && angle < 145) {
          rep ||= {t0:t, bottom:t, minAngle:angle};
          if (angle < rep.minAngle) { rep.minAngle = angle; rep.bottom = t; }
        }
      }
      return {status, event, lost:0, standing:topSince == null ? 0 : t-topSince};
    },
    summary() {
      const angles = reps.map(r=>r.minAngle);
      const pointers = !reps.length ? ["No complete push-ups were detected. Try a side view with your full body and near arm in frame."] :
        [`Counted ${reps.length} push-up${reps.length === 1 ? "" : "s"}. Observed bottom elbow angle: ${Math.min(...angles)}–${Math.max(...angles)}°. Compare the angles across reps for consistency.`];
      return {reps, partials, pointers, view:"side", lowConfReps:[], trackedPct:Math.round(100*tracked/Math.max(1,frames))};
    }
  };
}
