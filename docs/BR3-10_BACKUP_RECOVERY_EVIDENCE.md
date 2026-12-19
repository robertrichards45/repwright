# BR3-10 backup recovery evidence

The Chromium fixture uses synthetic workouts and blocks requests outside the local app.

- Restoring a verified backup preserves logged sets and a paused rest timer. Closing the tab while offline and reopening Train preserves a new draft, the completed set, and the paused timer.
- A modified checksummed file is rejected before the restore preview. The current workout, programs, history, and meals remain identical. A legacy file with duplicate workout IDs is also rejected with no writes. Retrying with the original file succeeds without replacing matching local records.
- The existing fixture still covers a local workout opened or completed while restore is pending. A conflict prevents all writes.

This covers local recovery. Account sync, native Files behavior, and a physical iPhone cold launch remain separate checks.

The restore preview also refuses invalid diary calendar dates, damaged day lists and repeated meal IDs on one day. The browser fixture checks that the device’s existing data is unchanged and the original backup still previews successfully afterward. Legacy meal rows without IDs and the same ID on distinct days remain compatible.

Plan phases, week lists, training days and exercise rows must be structurally readable before preview. The backup fixture puts a damaged plan alongside a valid plan, workout and meal and verifies that none is written. Empty rest-day exercise lists and older structured exercise records stay supported.
