const {createHash,randomUUID} = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const FILE = /^[a-f0-9]{64}\.audio$/;
function createGenericSpeechCache(directory, {publicDir, ttlMs = 7 * 86400000, maxBytes = 16 * 1024 * 1024} = {}) {
  if (!directory) return async (descriptor, generate, {cacheOnly=false}={}) =>
    cacheOnly ? {audio:null, cacheStatus:"miss"} : {audio:await generate(), cacheStatus:"disabled"};
  if (!path.isAbsolute(directory)) throw new Error("The generic audio cache needs an absolute private directory.");
  const inflight = new Map();
  async function root() {
    const real = await fs.realpath(directory);
    const publicRoot = publicDir && await fs.realpath(publicDir);
    if (publicRoot && (real === publicRoot || real.startsWith(publicRoot + path.sep))) throw new Error("Unsafe cache location");
    return real;
  }
  async function prune(directoryPath, incoming) {
    const names = (await fs.readdir(directoryPath)).filter(name => FILE.test(name));
    const files = await Promise.all(names.map(async name => {
      const file = path.join(directoryPath,name);
      const stat = await fs.lstat(file).catch(() => null);
      return stat?.isFile() ? {file, size:stat.size, modified:stat.mtimeMs} : null;
    }));
    let occupied = files.reduce((total,entry) => total + (entry?.size || 0),0);
    const now = Date.now();
    for (const entry of files.filter(Boolean).sort((a,b) => a.modified - b.modified)) {
      if (occupied + incoming <= maxBytes && now - entry.modified <= ttlMs) continue;
      await fs.unlink(entry.file).catch(() => {});
      occupied -= entry.size;
    }
  }
  let writes = Promise.resolve();
  async function load(key, generate, cacheOnly=false) {
    const cachePath = await root().catch(() => null);
    if (!cachePath) return cacheOnly ? {audio:null,cacheStatus:"miss"} : {audio:await generate(), cacheStatus:"unavailable"};
    const file = path.join(cachePath,key + ".audio");
    const stat = await fs.lstat(file).catch(() => null);
    if (stat?.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= maxBytes && Date.now() - stat.mtimeMs <= ttlMs) {
      const audio = await fs.readFile(file).catch(() => null);
      if (audio) return {audio, cacheStatus:"hit"};
    }
    if(cacheOnly)return {audio:null,cacheStatus:"miss"};
    const audio = await generate();
    if (Buffer.isBuffer(audio) && audio.length > 0 && audio.length <= maxBytes) {
      const temporary = file + "." + randomUUID() + ".tmp";
      const write = writes.then(async () => {
        await prune(cachePath,audio.length);
        await fs.writeFile(temporary,audio,{flag:"wx",mode:0o600});
        await fs.rename(temporary,file);
      }).catch(async () => { await fs.unlink(temporary).catch(() => {}); });
      writes = write;
      await write;
    }
    return {audio,cacheStatus:"miss"};
  }
  return async (descriptor,generate,{cacheOnly=false}={}) => {
    if (!descriptor) return cacheOnly ? {audio:null,cacheStatus:"miss"} : {audio:await generate(),cacheStatus:"disabled"};
    const key = createHash("sha256").update(JSON.stringify(descriptor)).digest("hex");
    if(cacheOnly)return load(key,null,true); // never join or create paid provider work
    const pending = inflight.get(key);
    if (pending) {
      const result = await pending;
      return {audio:result.audio,cacheStatus:"coalesced"};
    }
    const work = load(key,generate);
    inflight.set(key,work);
    try { return await work; }
    finally { inflight.delete(key); }
  };
}
module.exports = {createGenericSpeechCache};
