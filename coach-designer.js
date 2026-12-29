"use strict";
// Who designs the plan (owner decision 2026-12-28): the everyday Coach model keeps the conversation; building or
// changing a training plan goes to the stronger planning model. The everyday model decides by calling a tool, or shows
// it by trying to write a plan itself, so no word list guesses from what the person typed. The person sees one Coach.
const DESIGN_TOOLS = new Set(["plan_create", "plan_edit", "program_build"]);
const ONE_DAY = new Set(["today", "tomorrow"]);
const HANDOFF = Object.freeze({
  type:"function", name:"beyondrep_plan_designer",
  description:"Hand this turn to BeyondRep's plan designer, who has the whole conversation, the athlete's record and every plan tool (plan_create, plan_edit, program_build and lasting workout_edit). " +
    "Call it, with no other text or tools, whenever the turn is about what their training plan should be: building a plan, adding, removing, swapping or changing exercises, sets, reps, rest or days beyond today, fixing a stuck or painful lift, judging whether a plan or a change to it is a good idea, or agreeing to a plan change you two discussed. " +
    "Complaints about a planned exercise (it hurts, it's boring, it's pointless) and asking for ideas about one are plan turns too. Don't call it for today's workout only, logging, timers, food, settings, form questions, how a workout went, or moving a whole workout to another day.",
  parameters:{type:"object", properties:{}, additionalProperties:false},
});

function callsIn(text) {
  const out = [];
  for (const [, body] of String(text || "").matchAll(/```(?:beyondrep-tools|json)?\s*([\s\S]*?)```/gi)) {
    let value; try { value = JSON.parse(body); } catch { continue; }
    for (const call of Array.isArray(value) ? value : Array.isArray(value?.calls) ? value.calls : [value])
      if (call && typeof call === "object") out.push(call);
  }
  return out;
}
const toolOf = call => String(call?.tool || call?.name || "").replace(/^beyondrep_/, "");
function isDesign(call) {
  const tool = toolOf(call);
  if (tool === "batch") return Array.isArray(call.calls) && call.calls.some(isDesign);
  return tool === "plan_designer" || DESIGN_TOOLS.has(tool) || tool === "workout_edit" && !!call.scope && !ONE_DAY.has(call.scope);
}
const wantsDesigner = text => callsIn(text).some(isDesign);
const talkTools = tools => [...tools.filter(t => !DESIGN_TOOLS.has(toolOf(t))), HANDOFF];

module.exports = {HANDOFF, callsIn, isDesign, wantsDesigner, talkTools};
