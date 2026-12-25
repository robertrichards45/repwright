// Regression test for Coach memory context-retention gap
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCoachMemoryStore } = require('../coach-memory-store');

test('Coach persistent store context retention - sync_meta context row created for new owner', async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'coach-mem-ctx-'));
  const dbFile = path.join(tempDir, 'coach.sqlite');
  const store = createCoachMemoryStore(dbFile, {});
  assert(store.enabled, 'Store should be enabled');
  // Simulate a new owner context
  const owner = 'acct_testuser_' + Math.random().toString(36).slice(2,10);
  // Context row should not exist yet, but getMeta should create it
  let metaRowRaw = null;
  {
    const sqlite = require('node:sqlite');
    const db = new sqlite.DatabaseSync(dbFile);
    metaRowRaw = db.prepare('SELECT memory_revision, conversation_revision FROM sync_meta WHERE owner = ?').get(owner);
    db.close();
  }
  assert(!metaRowRaw, 'No context row should exist before API is called');
  // Calling getMeta should create the row
  const meta = store.getMeta(owner);
  // Now the raw row should exist
  {
    const sqlite = require('node:sqlite');
    const db = new sqlite.DatabaseSync(dbFile);
    metaRowRaw = db.prepare('SELECT memory_revision, conversation_revision FROM sync_meta WHERE owner = ?').get(owner);
    db.close();
  }
  assert(metaRowRaw, 'sync_meta context row should be created after getMeta');
  assert.equal(meta.memoryRevision, 0, 'memoryRevision should start at 0');
  assert.equal(meta.conversationRevision, 0, 'conversationRevision should start at 0');
});
