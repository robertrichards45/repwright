"use strict";

// Admission policy only. This module makes no provider calls. A live smoke
// must run with verified main-workflow identity and an independently attested
// deployed commit, and use requestCompletion directly (never a fallback).
const fs = require("node:fs");
const path = require("node:path");

const MODEL = "gpt-6-luna";
const MAX_ATTEMPTS = 4;
const MAX_INPUT_BYTES = 12000;
const MAX_OUTPUT_TOKENS = 512;
// Standard public rates checked 2026-12-20, OpenAI model page. Reserve well
// above the bounded text-only cost including billable input/output overhead.
const RESERVE_PER_CALL_MICROS = 25000;
const SPENDING_CAP_MICROS = 1000000;

function admitSmoke(input, {approved, verifiedRef, runId, actualCommit, expectedCommit, attempts} = {}) {
  if (approved !== true || verifiedRef !== "refs/heads/main" || !/^[1-9]\d{0,24}$/.test(runId || ""))
    return {ok:false,reason:"not_authorized"};
  if (!/^[0-9a-f]{40}$/.test(expectedCommit || "") || actualCommit !== expectedCommit)
    return {ok:false,reason:"wrong_release"};
  if (!Number.isInteger(attempts) || attempts < 0 || attempts >= MAX_ATTEMPTS
      || (attempts+1)*RESERVE_PER_CALL_MICROS > SPENDING_CAP_MICROS)
    return {ok:false,reason:"attempt_cap"};
  if (input?.task !== "coach" || input.tier === "strong" || typeof input.system !== "string"
      || !Array.isArray(input.messages) || input.messages.length < 1 || input.messages.length > 6
      || input.messages.some(m => !["user","assistant"].includes(m?.role) || typeof m?.content !== "string")
      || Object.keys(input).some(k => !["task","tier","system","messages"].includes(k)))
    return {ok:false,reason:"text_only"};
  const payload={system:input.system,messages:input.messages.map(({role,content})=>({role,content})),maxTokens:MAX_OUTPUT_TOKENS};
  if (Buffer.byteLength(JSON.stringify(payload),"utf8") > MAX_INPUT_BYTES)
    return {ok:false,reason:"too_large"};
  return {ok:true,model:MODEL,payload,reservedMicros:RESERVE_PER_CALL_MICROS};
}
// A one-shot reservation, even if a process dies right after sending a request.
// No "refund on error": the call might already have been billed. A rerun for
// this approved release must never reset the counter. Use only a dedicated
// private directory on the verified existing deployment volume.
function reserveAttempt(directory, {commit, ordinal} = {}) {
  if (!path.isAbsolute(directory || "") || !/^[0-9a-f]{40}$/.test(commit || "")
      || !Number.isInteger(ordinal) || ordinal < 0 || ordinal >= MAX_ATTEMPTS)
    return {ok:false,reason:"invalid_reservation"};
  let fd;
  try {
    const st=fs.lstatSync(directory);
    if (!st.isDirectory() || st.isSymbolicLink() ||
        (process.platform !== "win32" && (st.mode & 0o077))) return {ok:false,reason:"invalid_storage"};
    fd=fs.openSync(path.join(directory,`${commit}.${ordinal}.reserved`),"wx",0o600);
    fs.writeSync(fd,`${RESERVE_PER_CALL_MICROS}\n`);
    fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;
    // Persist the directory entry, not only the file contents, on POSIX.
    if(process.platform !== "win32"){
      const dir=fs.openSync(directory,"r");
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    }
    return {ok:true,reservedMicros:RESERVE_PER_CALL_MICROS};
  } catch(error) {
    return {ok:false,reason:error.code==="EEXIST"?"already_reserved":"storage_unavailable"};
  } finally { if(fd!==undefined){try{fs.closeSync(fd);}catch{}} }
}
module.exports={admitSmoke,reserveAttempt,MODEL,MAX_ATTEMPTS,RESERVE_PER_CALL_MICROS,SPENDING_CAP_MICROS};
