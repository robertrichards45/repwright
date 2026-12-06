import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { File, Paths } from 'expo-file-system';

const TASK = 'repwright-outdoor-run';
const MAX_RUN_MS = 8 * 3600000;
const storage = new File(Paths.document, 'outdoor-run.json');

type Point = { lat: number; lon: number; at: number };
type Run = {
  id: string;
  unit: 'mi' | 'km';
  created: number;
  started?: number;
  ended?: number;
  meters: number;
  anchor?: Point;
  splits: number[];
};
let operation = Promise.resolve();

function loadRun(): Run | null {
  return storage.exists ? JSON.parse(storage.textSync()) as Run : null;
}

function writeRun(run: Run) {
  if (!storage.exists) storage.create();
  storage.write(JSON.stringify(run));
}

function distance(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const g = Math.sin((a.lat - b.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((a.lon - b.lon) * rad / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, g)));
}

async function stopTask() {
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
}

function summary(run: Run, running: boolean) {
  const until = run.ended ?? Date.now();
  return {
    running, unit:run.unit,
    meters:run.meters, started:run.started, ended:run.ended,
    seconds:run.started ? Math.max(0, (until - run.started) / 1000) : 0,
    splits:run.splits,
  };
}

TaskManager.defineTask<{locations: Location.LocationObject[]}>(TASK, async ({data, error}) => {
  if (error || !data?.locations?.length) return;
  const run = loadRun();
  if (!run || run.ended) return;
  const step = run.unit === 'km' ? 1000 : 1609.344;
  for (const position of data.locations) {
    const {latitude, longitude, accuracy} = position.coords;
    if (accuracy === null || accuracy > 25 || position.timestamp < run.created) continue;
    const point = {lat:latitude, lon:longitude, at:position.timestamp};
    if (point.at - run.created > MAX_RUN_MS) continue;
    run.started ??= point.at;
    if (!run.anchor) { run.anchor = point; continue; }
    const dt = (point.at - run.anchor.at) / 1000;
    if (dt <= 0) continue;
    // A gap can indicate an obstructed signal. Resume from the new fix.
    if (dt > 45) { run.anchor = point; continue; }
    const meters = distance(run.anchor, point);
    if (meters < 6 || meters / dt > 12) continue;
    const next = (run.splits.length + 1) * step;
    if (run.meters + meters >= next) {
      const crossing = run.anchor.at + (point.at - run.anchor.at) * (next - run.meters) / meters;
      const elapsed = (crossing - run.started) / 1000;
      run.splits.push(elapsed);
    }
    run.meters += meters;
    run.anchor = point;
  }
  if (Date.now() - run.created > MAX_RUN_MS) {
    run.ended = run.created + MAX_RUN_MS;
    delete run.anchor;
    writeRun(run);
    await stopTask();
  } else writeRun(run);
});

async function runCommand(action: string, id: string, unit: 'mi' | 'km') {
  let run = loadRun();
  if (run && run.id !== id) {
    if (Date.now() - run.created < MAX_RUN_MS) throw new Error('There is another outdoor run saved. Reopen its workout to finish or discard it.');
    await stopTask();
    storage.delete();
    run = null;
  }
  if (action === 'runClear') {
    await stopTask();
    if (storage.exists) storage.delete();
    return {};
  }
  if (action === 'runStop') {
    if (!run) throw new Error('No outdoor run is available.');
    if (!run.ended) {
      run.ended = Math.min(Date.now(), run.created + MAX_RUN_MS);
      delete run.anchor;
      writeRun(run);
    }
    await stopTask();
    return summary(run, false);
  }
  const running = await Location.hasStartedLocationUpdatesAsync(TASK);
  if (action === 'runStatus') return run ? summary(run, running) : {};
  if (run?.ended || running && run) return summary(run, running);
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) throw new Error('Allow precise location in iPhone Settings to track this run.');
  const background = await Location.requestBackgroundPermissionsAsync();
  if (!background.granted) throw new Error('Choose Always in iPhone Settings to record while the screen is locked.');
  const current = run || {id, unit, created:Date.now(), meters:0, splits:[]};
  writeRun(current);
  try {
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy:Location.Accuracy.BestForNavigation, distanceInterval:5,
      activityType:Location.ActivityType.Fitness, pausesUpdatesAutomatically:false,
      showsBackgroundLocationIndicator:true,
    });
    return summary(current, true);
  } catch (error) {
    if (!run && storage.exists) storage.delete();
    throw error;
  }
}

export function outdoorRunCommand(action: string, id: string, unit: 'mi' | 'km') {
  const result = operation.then(() => runCommand(action,id,unit));
  operation = result.then(() => {}, () => {});
  return result;
}
