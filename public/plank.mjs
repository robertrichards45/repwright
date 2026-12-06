export function plankFrame(lm, width, height) {
  const visible = p => p && (p.visibility ?? 0) >= .6 && p.x > .02 && p.x < .98 && p.y > .02 && p.y < .98;
  const sides = [[11,23,27],[12,24,28]].map(indices=>indices.map(i=>lm?.[i])).filter(points=>points.every(visible))
    .sort((a,b)=>b.reduce((n,p)=>n+p.visibility,0)-a.reduce((n,p)=>n+p.visibility,0));
  if (!sides.length) return {ok:false,msg:"Keep your shoulder, hip, and ankle in frame from the side."};
  const [shoulder,hip,ankle] = sides[0];
  const dx = (ankle.x-shoulder.x)*width, dy = (ankle.y-shoulder.y)*height;
  if (Math.abs(dx) < width*.25 || Math.abs(dy) > Math.abs(dx)*.4) return {ok:false,msg:"Film from the side and keep your full body in view."};
  const offset = ((hip.y-shoulder.y)*height - (hip.x-shoulder.x)*width*dy/dx) / Math.hypot(dx,dy);
  return {ok:true,view:"side",offset};
}

export function createPlankAnalyzer() {
  let last = 0, tracked = 0, elapsed = 0, frames = 0, elevated = 0, lowered = 0;
  return {
    get count() { return 0; },
    push({t,lm,w,h}) {
      const status = plankFrame(lm,w,h);
      const step = Math.min(.15,Math.max(0,t-last));
      last = elapsed = t;
      if (status.ok) {
        tracked += step;
        frames++;
        if (status.offset > .07) lowered++;
        if (status.offset < -.07) elevated++;
      }
      return {status,elapsed,standing:0,lost:0};
    },
    summary() {
      const pct = Math.round(100*tracked/Math.max(.001,elapsed));
      const pointers = [];
      if (tracked < 3) pointers.push("There wasn't enough clearly visible time to evaluate this hold.");
      else if (lowered/frames >= .25) pointers.push("Your hips were below the shoulder-to-ankle line for part of the hold. Use the same camera angle next time to compare.");
      else if (elevated/frames >= .25) pointers.push("Your hips were above the shoulder-to-ankle line for part of the hold. Use the same side view next time to compare.");
      else pointers.push("Your hips stayed close to the shoulder-to-ankle line in the visible portion.");
      if (pct < 70) pointers.push("Visibility was limited. Keep all three landmarks in frame for a better comparison.");
      return {tracked, elapsed, pointers};
    }
  };
}
