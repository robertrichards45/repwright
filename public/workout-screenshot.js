(function () {
  const overlap = 0.2;
  const batchSize = 3;

  function regions(width, height) {
    if (!(width > 0 && height > 0)) return [];
    const tileHeight = Math.min(height, Math.max(1, Math.round(width * 1.15)));
    if (tileHeight === height) return [{y:0, height}];
    const step = Math.max(1, Math.floor(tileHeight * (1 - overlap)));
    const count = Math.ceil((height - tileHeight) / step) + 1;
    if (count > 12) throw new Error("This screenshot is very long. Split it into two or more screenshots and import them separately.");
    return Array.from({length:count}, (_, i) => ({
      y:Math.round(i * (height - tileHeight) / (count - 1)), height:tileHeight
    }));
  }

  async function fingerprint(file) {
    const bytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2,"0")).join("");
  }

  function visualFingerprint(pixels) {
    if (pixels.length !== 9 * 8 * 4) return "";
    const brightness = index => 299 * pixels[index] + 587 * pixels[index + 1] + 114 * pixels[index + 2];
    let signature = 0n;
    for (let row = 0; row < 8; row++) {
      for (let column = 0; column < 8; column++) {
        const index = (row * 9 + column) * 4;
        signature = (signature << 1n) | (brightness(index) > brightness(index + 4) ? 1n : 0n);
      }
    }
    return signature.toString(16).padStart(16,"0");
  }

  function looksSimilar(a,b) {
    if (!/^[a-f0-9]{16}$/i.test(a || "") || !/^[a-f0-9]{16}$/i.test(b || "")) return false;
    let differing = BigInt("0x" + a) ^ BigInt("0x" + b);
    for (let i = 0; differing; i++) {
      if (i === 4) return false;
      differing &= differing - 1n;
    }
    return true;
  }

  async function crops(file) {
    const url = URL.createObjectURL(file);
    let canvas;
    try {
      const image = await new Promise((resolve, reject) => {
        const photo = new Image();
        photo.onload = () => resolve(photo);
        photo.onerror = () => reject(new Error("This image could not be opened. Choose the original PNG or JPEG screenshot."));
        photo.src = url;
      });
      const width = image.naturalWidth;
      const tiles = regions(width, image.naturalHeight);
      if (!tiles.length) throw new Error("This screenshot could not be opened.");
      const scale = Math.min(1, 1440 / width);
      canvas = document.createElement("canvas");
      const images = [];
      canvas.width = 9;
      canvas.height = 8;
      try {
        const thumbnail = canvas.getContext("2d",{alpha:false,willReadFrequently:true});
        if (thumbnail) {
          thumbnail.fillStyle = "#fff";
          thumbnail.fillRect(0,0,9,8);
          thumbnail.drawImage(image,0,0,9,8);
          images.visualHash = visualFingerprint(thumbnail.getImageData(0,0,9,8).data);
        }
      } catch { /* Exact-file duplicate detection still works if canvas readback is unavailable. */ }
      for (const tile of tiles) {
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(tile.height * scale));
        const context = canvas.getContext("2d", {alpha:false});
        if (!context) throw new Error("This device could not prepare the screenshot.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, tile.y, width, tile.height, 0, 0, canvas.width, canvas.height);
        const encoded = canvas.toDataURL("image/jpeg", .93).split(",")[1];
        if (!encoded) throw new Error("This device could not read one section of the screenshot.");
        images.push({section:images.length + 1, encoded});
      }
      return images;
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      URL.revokeObjectURL(url);
    }
  }

  const normalized = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  const dateKey = entry => normalized(entry.date || entry.dateLabel);
  const exerciseList = entry => Array.isArray(entry?.exercises) ? entry.exercises.filter(e => e && typeof e.name === "string" && e.name.trim()) : [];
  const setList = entry => Array.isArray(entry?.sets) ? entry.sets.filter(z => z && typeof z === "object" && !Array.isArray(z)) : [];
  const setLabel = entry => normalized(entry.label);
  const hasValue = value => value != null && value !== "";

  function fill(target, incoming, fields) {
    for (const field of fields) if (!hasValue(target[field]) && hasValue(incoming[field])) target[field] = incoming[field];
  }

  function sameSet(a, b) {
    const aLabel = setLabel(a), bLabel = setLabel(b);
    if (aLabel && bLabel) return aLabel === bLabel;
    if (aLabel || bLabel) return false;
    const values = ["t","w","u","r","min","dist","hr","rpe"];
    return values.some(k => k !== "t" && k !== "u" && hasValue(a[k])) &&
      values.every(k => String(a[k] ?? "") === String(b[k] ?? ""));
  }

  function sharesWorkoutDetails(a, b) {
    const fields = ["w","r","min","dist","hr"];
    return exerciseList(a).some(exercise => exerciseList(b).some(other => {
      const sameId = exercise.exId && exercise.exId === other.exId;
      if (!sameId && normalized(exercise.name) !== normalized(other.name)) return false;
      return setList(exercise).some(set => setList(other).some(candidate => {
        const common = fields.filter(field => hasValue(set[field]) && hasValue(candidate[field]));
        if (!common.length || !common.every(field => String(set[field]) === String(candidate[field]))) return false;
        if (common.includes("w") && set.u && candidate.u && set.u !== candidate.u) return false;
        if (common.includes("dist") && exercise.distanceUnit && other.distanceUnit && exercise.distanceUnit !== other.distanceUnit) return false;
        if (set.interval && candidate.interval && (set.interval.work !== candidate.interval.work ||
            set.interval.recovery !== candidate.interval.recovery)) return false;
        return set.t === candidate.t && (common.some(field => ["min","dist","hr"].includes(field)) ||
          (common.includes("w") && common.includes("r")));
      }));
    }));
  }

  function mergeExercise(target, incoming) {
    fill(target, incoming, ["kind","distanceMode","distanceUnit"]);
    if (target.distanceMode === "unknown" && incoming.distanceMode) target.distanceMode = incoming.distanceMode;
    const added = setList(incoming);
    const prior = target.sets;
    let overlap = Math.min(prior.length, added.length);
    while (overlap && !added.slice(0, overlap).every((set,i) => sameSet(prior[prior.length - overlap + i], set))) overlap--;
    for (let i = 0; i < added.length; i++) {
      const current = added[i], label = setLabel(current);
      const match = (label && prior.find(set => setLabel(set) === label)) || (i < overlap && prior[prior.length - overlap + i]);
      if (match) fill(match, current, ["label","t","w","u","r","min","dist","hr","rpe","interval"]);
      else prior.push({...current});
    }
    const count = Number(incoming.completedSetCount);
    if (Number.isInteger(count) && count > 0 && count <= 150) target.completedSetCount = Math.max(target.completedSetCount || 0,count);
  }

  function mergeWorkout(target, incoming) {
    fill(target, incoming, ["date","dateLabel","time","name","durationSeconds","workoutNote"]);
    for (const exercise of exerciseList(incoming)) {
      const key = normalized(exercise.name);
      const existing = target.exercises.find(e => normalized(e.name) === key);
      if (existing) mergeExercise(existing, exercise);
      else {
        const entry = {...exercise, sets:[], completedSetCount:0};
        mergeExercise(entry, exercise);
        target.exercises.push(entry);
      }
    }
  }

  function joinsBoundary(a, b) {
    if (a.time && b.time && a.time !== b.time) return false;
    if (a.date && b.date && a.date !== b.date) return false;
    if ((!a.date || !b.date) && a.dateLabel && b.dateLabel && normalized(a.dateLabel) !== normalized(b.dateLabel)) return false;
    const an = normalized(a.name), bn = normalized(b.name);
    if (an && bn && an !== bn) return false;
    if (b.continuesPrevious === true) return true;
    if (dateKey(a) !== dateKey(b) || !dateKey(a) || !an || an !== bn) return false;
    if (a.time && b.time) return true;
    // An identical heading can appear twice in the overlapping pixels. Match its visible evidence too.
    return a.durationSeconds > 0 && Number(a.durationSeconds) === Number(b.durationSeconds) ||
      exerciseList(b).some(e => a.exercises.some(prior => normalized(prior.name) === normalized(e.name) &&
        setList(e).some(z => prior.sets.some(old => sameSet(old,z)))));
  }

  function combineSections(sections) {
    const workouts = [];
    for (const section of sections) {
      const entries = Array.isArray(section.workouts) ? section.workouts : [];
      const previous = workouts.at(-1);
      for (const incoming of entries) {
        if (!incoming || typeof incoming !== "object" || !(incoming.name || incoming.date || incoming.dateLabel || exerciseList(incoming).length)) continue;
        // Multiple prior sessions may be repeated in the overlap between two images.
        const same = workouts.find(w => w._section !== section.section && w.date && w.time && incoming.date && incoming.time &&
          w.date === incoming.date && w.time === incoming.time && normalized(w.name) === normalized(incoming.name));
        const target = same || (previous && workouts.at(-1) === previous && joinsBoundary(previous,incoming) ? previous : null);
        if (target) mergeWorkout(target,incoming);
        else {
          const workout = {_section:section.section, exercises:[]};
          mergeWorkout(workout,incoming);
          workouts.push(workout);
        }
      }
    }
    return workouts.map(({_section, ...workout}) => ({...workout, name:workout.name || "Imported workout",
      exercises:workout.exercises.map(exercise => ({...exercise, sets:[
        ...exercise.sets, ...Array.from({length:Math.max(0,(exercise.completedSetCount || 0) - exercise.sets.length)}, () => ({}))
      ]}))}));
  }

  async function extract(tiles, request, progress = () => {}) {
    const complete = [];
    const unreadable = [];
    let prior = null, lastError;
    const read = async batch => {
      progress(`Reading screenshot section${batch.length === 1 ? "" : "s"} ${batch[0].section}${batch.length === 1 ? "" : "–" + batch.at(-1).section} of ${tiles.length}…`);
      try {
        const response = await request(batch, prior);
        return Array.isArray(response?.sections) ? response.sections : [];
      } catch (error) {
        if (error.status && error.status !== 502 && error.status !== 504) throw error;
        lastError = error;
        return [];
      }
    };
    for (let i = 0; i < tiles.length; i += batchSize) {
      const batch = tiles.slice(i,i + batchSize);
      const sections = await read(batch);
      for (const tile of batch) {
        let section = sections.find(part => part?.section === tile.section && Array.isArray(part.workouts));
        if (!section || section.unreadable === true || !section.workouts.length) {
          const retry = (await read([tile])).find(part => part?.section === tile.section && Array.isArray(part.workouts));
          // An empty retry cannot erase visible partial results or clear their unreadable warning.
          if (retry && (!section || (retry.workouts.length > 0 &&
              (retry.unreadable !== true || retry.workouts.length > section.workouts.length)))) section = retry;
        }
        if (!section || section.unreadable === true) unreadable.push(tile.section);
        if (!section) continue;
        complete.push(section);
        const records = combineSections(complete);
        const last = records.at(-1);
        if (last) prior = {name:last.name,date:last.date,dateLabel:last.dateLabel,time:last.time,lastExercise:last.exercises.at(-1)?.name};
      }
    }
    if (!complete.length && lastError) throw lastError;
    return {workouts:combineSections(complete), unreadable, total:tiles.length};
  }

  // Import only a small, explicitly labeled subset of user-checked OCR text.
  // A recognizable number or heading alone is never enough to create a workout.
  function parseCheckedLocalText(text) {
    if (typeof text !== "string" || !text.trim() || text.length > 12000) throw Error("Use up to 12,000 characters of checked workout text.");
    const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    const workouts=[];
    let workout=null,exercise=null,lastByType=null;
    const required=()=>{if (!workout?.date || !exercise?.sets.length) throw Error("Each workout needs its actual date and at least one exercise with a checked set.");};
    for (const [i,line] of lines.entries()) {
      const title=/^Workout:\s*(.{1,120})$/i.exec(line);
      const date=/^Date:\s*(\d{4}-\d{2}-\d{2})(?:\s+((?:[01]\d|2[0-3]):[0-5]\d))?$/i.exec(line);
      const movement=/^Exercise:\s*(.{1,120})$/i.exec(line);
      const set=/^(Set|Warm[ -]up)\s+(\d{1,2}):\s*(\d{1,4}(?:\.\d{1,2})?)\s*(lb|lbs|pounds?|kg|kilograms?)\s*[x×]\s*(\d{1,2})\s*(?:reps?)?$/i.exec(line);
      if (title && title[1].trim()) {
        if(workout)required();
        if(workouts.length>=4)throw Error("Review at most four workouts at a time.");
        workout={name:title[1].trim(),date:"",exercises:[]};workouts.push(workout);exercise=null;lastByType=null;
      } else if (workout && !exercise && !workout.date && date) {
        const iso=new Date(date[1]+"T00:00:00Z");
        if(!Number.isFinite(+iso)||iso.toISOString().slice(0,10)!==date[1]||!/^20\d\d-/.test(date[1]))throw Error("Check the date on line "+(i+1)+". Use YYYY-MM-DD.");
        workout.date=date[1];if(date[2])workout.time=date[2];
      } else if (workout?.date && movement && /[a-z]/i.test(movement[1])) {
        if(exercise&&!exercise.sets.length)throw Error("Check the exercise before line "+(i+1)+": no complete sets were found.");
        if(workout.exercises.length>=24)throw Error("Review at most 24 exercises per workout.");
        exercise={name:movement[1].trim(),kind:"strength",sets:[]};workout.exercises.push(exercise);lastByType={n:0,w:0};
      } else if (exercise && set) {
        const t=/^warm/i.test(set[1])?"w":"n",n=+set[2],w=+set[3],r=+set[5];
        if(n<=lastByType[t]||w>2000||r<1||exercise.sets.length>=32)
          throw Error("Check the set numbers, weight and reps on line "+(i+1)+".");
        exercise.sets.push({t,w,u:/^k/i.test(set[4])?"kg":"lb",r});
        lastByType[t]=n;
      } else {
        throw Error("Line "+(i+1)+" is unclear. Check the picture and use Workout:, Date:, Exercise: and explicit Set lines with weight units.");
      }
    }
    required();
    return workouts;
  }

  const api = {regions,crops,fingerprint,visualFingerprint,looksSimilar,sharesWorkoutDetails,combineSections,extract,parseCheckedLocalText};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.RWWorkoutScreenshot = api;
})();
