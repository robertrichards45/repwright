// Private problem-report collection (RW-P53). Disabled unless RW_FEEDBACK_FILE names an
// absolute private path. No endpoint reads reports back; the owner reviews the file directly.
const { randomUUID } = require("node:crypto");
const { createSecureAppend } = require("./ai-usage");
const { validate } = require("./public/problem-report");

function createFeedbackStore(file, {publicDir, warn = () => {}, now = () => new Date()} = {}) {
  if (!file) return {enabled:false, submit:async () => ({ok:false, status:503})};
  const append = createSecureAppend(file, {publicDir, name:"RW_FEEDBACK_FILE"});
  const seen = new Set();
  let queue = Promise.resolve();
  async function submit(body) {
    const report = validate(body);
    if (!report) return {ok:false, status:400};
    // Serialize the duplicate check with the append and receipt; simultaneous retries
    // must not both pass the check before either write has completed.
    const write = queue.then(async () => {
      if (seen.has(report.id)) return {ok:true, duplicate:true};
      const entry = {version:1, receivedId:randomUUID(), received:now().toISOString(), ...report};
      await append(entry);
      seen.add(report.id);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      return {ok:true, duplicate:false};
    });
    queue = write.catch(() => {});
    try { return await write; }
    catch { warn("Problem report could not be written."); return {ok:false, status:500}; }
  }
  return {enabled:true, submit};
}

module.exports = {createFeedbackStore};
