'use strict';
// Private server file guards shared by the usage ledger, the problem-report store and the cost report reader.
// Refuses public paths, symlinks and hard links everywhere. The POSIX permission check (owner-only, no
// group/world bits) is only meaningful where the platform actually stores POSIX modes: on Windows the
// reported mode is synthesised (0o666 or read-only) and never reflects the ACL, so the mode test is skipped
// there and the remaining checks (real path outside public assets, single link, regular file) still apply.
const path = require('node:path');

// True where file modes carry permission information (macOS, Linux, most BSDs). False on Windows.
const MODE_ENFORCED = process.platform !== 'win32';

// Owner-only mode with no group/world access. On Windows the mode is ignored by the OS.
const isUnsafeMode = mode => MODE_ENFORCED && (mode & 0o077) !== 0;

const within = (candidate, root) => candidate === root || candidate.startsWith(root + path.sep);

module.exports = {MODE_ENFORCED, isUnsafeMode, within};
