"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {randomBytes, createHash, timingSafeEqual} = require("node:crypto");

const PENDING_COOKIE = "__Host-rw-ai-pending";
const SESSION_COOKIE = "__Host-rw-ai-session";
const REQUEST_MS = 15 * 60 * 1000;
const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_PENDING = 20, MAX_SESSIONS = 100;
const token = () => randomBytes(32).toString("base64url");
const identifier = () => randomBytes(12).toString("hex");
const digest = value => createHash("sha256").update(value).digest("hex");
const validToken = value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const validId = value => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
const validDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function equalSecret(supplied, expected) {
  if (typeof supplied !== "string" || !expected) return false;
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
}
function readCookie(headers, name) {
  const cookies = String(headers.cookie || "").split(";").map(part=>part.trim());
  const matches = cookies.filter(part=>part.startsWith(name+"="));
  return matches.length===1 ? matches[0].slice(name.length+1) : "";
}
function cookie(name,value,ms) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(ms/1000)}`;
}
function labelFor(agent) {
  if (/iPhone/i.test(agent)) return "iPhone";
  if (/iPad/i.test(agent)) return "iPad";
  if (/Android/i.test(agent)) return "Android device";
  if (/Windows/i.test(agent)) return "Windows browser";
  if (/Macintosh/i.test(agent)) return "Mac browser";
  return "Other browser";
}
const labels = new Set(["iPhone","iPad","Android device","Windows browser","Mac browser","Other browser"]);

// This is trusted-device access for the private beta. Store only hashes of random
// credentials in a private file; a device must be deliberately approved by an
// operator or prove its existing authorization with the legacy passcode.
function createDeviceAccess(file,adminKey,{publicDir,warn=()=>{},now=Date.now}={}) {
  let state = {version:1,pending:[],sessions:[]}, enabled = false, destination;
  try {
    if (typeof adminKey!=="string" || adminKey.length<32 || !file || !path.isAbsolute(file)) return {enabled:false};
    const dir = fs.realpathSync(path.dirname(file));
    const publicRoot = fs.realpathSync(publicDir);
    if (dir===publicRoot || dir.startsWith(publicRoot+path.sep)) throw Error("public access file");
    destination = path.join(dir,path.basename(file));
    if (fs.existsSync(destination)) {
      const info=fs.lstatSync(destination);
      if(!info.isFile()||info.nlink!==1||info.size>256000) throw Error("invalid access file");
      state=JSON.parse(fs.readFileSync(destination,"utf8"));
    }
    const valid = row=>row&&validId(row.id)&&validDigest(row.hash)&&labels.has(row.label)&&
      Number.isSafeInteger(row.createdAt)&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>row.createdAt;
    if(state?.version!==1||!Array.isArray(state.pending)||!Array.isArray(state.sessions)||
       state.pending.length>MAX_PENDING||state.sessions.length>MAX_SESSIONS||
       state.pending.some(row=>!valid(row)||!(row.approved===true||row.approved===false))||
       state.sessions.some(row=>!valid(row))) throw Error("invalid access state");
    const records=[...state.pending,...state.sessions];
    if(new Set(records.map(row=>row.id)).size!==records.length||
       new Set(records.map(row=>row.hash)).size!==records.length)throw Error("duplicate access records");
    enabled=true;
  } catch (error) { warn("Device access unavailable:",error.code||"invalid configuration"); }
  if(!enabled)return {enabled:false};

  function active() {
    const at=now();
    return {version:1,pending:state.pending.filter(row=>row.expiresAt>at),
      sessions:state.sessions.filter(row=>row.expiresAt>at)};
  }
  function save(next) {
    const temp=destination+"."+identifier()+".tmp";
    try {
      fs.writeFileSync(temp,JSON.stringify(next),{mode:0o600,flag:"wx"});
      fs.renameSync(temp,destination);
      state=next;
    } finally {
      if(fs.existsSync(temp))fs.unlinkSync(temp);
    }
  }
  function find(rows,value) {
    if(!validToken(value))return null;
    const hash=digest(value);
    return rows.find(row=>row.hash===hash)||null;
  }
  const publicRow = row=>({id:row.id,label:row.label,createdAt:row.createdAt,expiresAt:row.expiresAt});
  function addSession(next,agent) {
    if(next.sessions.length>=MAX_SESSIONS)return {status:"full"};
    const value=token(), createdAt=now();
    const row={id:identifier(),hash:digest(value),label:labelFor(agent),createdAt,expiresAt:createdAt+SESSION_MS};
    next.sessions.push(row);
    save(next);
    return {status:"connected",cookie:cookie(SESSION_COOKIE,value,SESSION_MS)};
  }
  return {
    enabled:true,
    adminAuthorized: value=>equalSecret(value,adminKey),
    status(headers) {
      const next=active(), sessionValue=readCookie(headers,SESSION_COOKIE);
      const session=find(next.sessions,sessionValue);
      let renewCookie;
      if(session&&session.expiresAt-now()<SESSION_MS/3){
        // Sliding expiry for a device that keeps using BeyondRep.
        const updated={...session,expiresAt:now()+SESSION_MS};
        next.sessions=next.sessions.map(row=>row.id===session.id?updated:row);
        save(next);
        renewCookie=cookie(SESSION_COOKIE,sessionValue,SESSION_MS);
      }
      return {authorized:!!session,pending:!!find(next.pending,readCookie(headers,PENDING_COOKIE)),renewCookie};
    },
    authorized: headers=>!!find(active().sessions,readCookie(headers,SESSION_COOKIE)),
    request(headers,agent) {
      const next=active(), existing=find(next.pending,readCookie(headers,PENDING_COOKIE));
      if(existing)return {status:"pending",request:publicRow(existing)};
      if(next.pending.length>=MAX_PENDING)return {status:"full"};
      const value=token(), createdAt=now();
      const row={id:identifier(),hash:digest(value),label:labelFor(agent),createdAt,expiresAt:createdAt+REQUEST_MS,approved:false};
      next.pending.push(row);
      save(next);
      return {status:"pending",request:publicRow(row),cookie:cookie(PENDING_COOKIE,value,REQUEST_MS)};
    },
    redeem(headers,agent) {
      const next=active(), row=find(next.pending,readCookie(headers,PENDING_COOKIE));
      if(!row)return {status:"expired"};
      if(!row.approved)return {status:"pending",request:publicRow(row)};
      next.pending=next.pending.filter(item=>item.id!==row.id);
      return addSession(next,agent);
    },
    migrate(agent) { return addSession(active(),agent); },
    disconnect(headers) {
      const next=active(), row=find(next.sessions,readCookie(headers,SESSION_COOKIE));
      if(row){next.sessions=next.sessions.filter(item=>item.id!==row.id);save(next);}
      return cookie(SESSION_COOKIE,"",0);
    },
    list() {
      const next=active();
      return {pending:next.pending.map(row=>({...publicRow(row),approved:row.approved})),devices:next.sessions.map(publicRow)};
    },
    approve(id) {
      const next=active(), row=next.pending.find(item=>item.id===id);
      if(!row)return false;
      next.pending=next.pending.map(item=>item.id===id?{...item,approved:true}:item);
      save(next);
      return true;
    },
    revoke(id) {
      const next=active(), count=next.sessions.length;
      next.sessions=next.sessions.filter(item=>item.id!==id);
      if(count===next.sessions.length)return false;
      save(next);
      return true;
    }
  };
}
module.exports={createDeviceAccess,equalSecret,readCookie,cookie,PENDING_COOKIE,SESSION_COOKIE};
