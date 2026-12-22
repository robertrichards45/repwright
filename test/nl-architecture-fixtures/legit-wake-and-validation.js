// Permitted: wake phrase, emergency stop, schema and security validation, structured tool execution.
const WAKE = /\bhey coach\b/i;
const STOP = /^stop$/i;
const SUBJECT = /^[A-Za-z0-9_-]{1,96}$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
function runTool(call, registry) {
  const tool = registry[call.name];
  if (!tool || !SUBJECT.test(call.id)) return {ok:false, error:"unknown tool"};
  const input = tool.validate(call.arguments);
  return input.ok ? tool.execute(input.value) : {ok:false, error:input.error};
}
module.exports = {WAKE, STOP, ISO, runTool};
