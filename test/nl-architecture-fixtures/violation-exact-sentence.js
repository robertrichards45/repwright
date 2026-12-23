// Prohibited: exact sentence comparison as intent routing.
function route(text) {
  if (text.trim().toLowerCase() === "add another ten minutes of cycling") return "add-cardio";
  if (text.toLowerCase().startsWith("i want to train monday")) return "training-days";
  return null;
}
