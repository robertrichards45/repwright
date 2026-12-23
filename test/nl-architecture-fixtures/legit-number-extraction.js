// Permitted: number, unit, date and time extraction.
const minutes = s => { const m = /(\d{1,3})\s*(?:min|mins|minutes?)\b/i.exec(s); return m ? Number(m[1]) : null; };
const weight = s => /^(\d{1,4}(?:\.\d{1,2})?)\s*(lb|lbs|kg)?$/i.exec(String(s).trim());
const weekday = s => /\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\b/i.exec(s);
const clock = s => /^(\d+):([0-5]\d)$/.exec(s);
module.exports = {minutes, weight, weekday, clock};
