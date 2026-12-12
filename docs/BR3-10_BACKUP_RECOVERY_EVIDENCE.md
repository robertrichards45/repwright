# BR3-10 backup recovery evidence

The Chromium fixture uses synthetic workouts and blocks requests outside the local app.

- Restoring a verified backup preserves logged sets and a paused rest timer. Closing the tab while offline and reopening Train preserves a new draft, the completed set, and the paused timer.
- A modified checksummed file is rejected before the restore preview. The current workout, programs, history, and meals remain identical. A legacy file with duplicate workout IDs is also rejected with no writes. Retrying with the original file succeeds without replacing matching local records.
- The existing fixture still covers a local workout opened or completed while restore is pending. A conflict prevents all writes.

This covers local recovery. Account sync, native Files behavior, and a physical iPhone cold launch remain separate checks.
