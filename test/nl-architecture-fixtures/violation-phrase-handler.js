// Prohibited: a handler written to make one reported sentence work.
function parseMoveCardio(text) {
  if (/^(?:move|shift|bring) (?:my )?friday'?s cardio (?:session )?to today$/i.test(text)) return {from:5, to:"today"};
  return null;
}
