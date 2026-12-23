# Cloud backup (2026-12-22)

Private copies of the Settings backup in the person's own account, so a lost phone doesn't mean lost workouts.
It is a backup, not live sync: two devices don't merge continuously.

- **Opt-in per device.** Nothing uploads until the person taps Turn on cloud backup (Settings → Your data). The choice is device-only (`kv.cloudBackup`), tied to one account, and never travels in a backup. Like other consent and account controls it stays the person's own tap; Coach doesn't change it.
- **When:** about 8 s after a finished workout, and when the app returns or reconnects (at most hourly unless the last try failed). Never while a workout is open. Unchanged data isn't uploaded again.
- **What:** exactly the Files backup (`buildDeviceBackup` in `app.js`), including workout notes and this phone's Coach chat. No access keys, AI consent or progress photos.
- **Never overwrites:** every upload is a new copy. The server keeps the newest 5 plus the one with the most workouts, so a nearly empty new phone can't push out a full history.
- **Restore** uses the same review and transaction as a file (`reviewBackupRestore`).
- **Delete:** Delete cloud copies, or account deletion (`onPurgeSync`), removes every copy.

Server: `cloud-backup-store.js`, SQLite `cloud-backups.sqlite` beside the account database on the private volume. It switches on wherever accounts are on. Copies are compressed but **not encrypted by the app**; protection is the account session, private file permissions and the host's volume. It refuses uploads (507) below 200 MB free so it can't starve the account database.

**For the accounts work:** the route only needs `resolveOwner(req) → {owner:"acct:<id>"}` and the client `RWMemoryClient.getState()` account/scope. If the account IDs change, migrate the `owner` column.

Platform-neutral: no Apple-only code. Not verified: a physical iPhone, or production volume size. Before release: turn on Railway volume backups, and list this storage in the privacy policy and App Store privacy answers.
