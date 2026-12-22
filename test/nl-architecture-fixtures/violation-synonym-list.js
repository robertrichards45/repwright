// Prohibited: a list of recognized utterances standing in for understanding.
const START_PHRASES = ["start my workout", "let's go", "begin the session", "kick it off"];
function wantsStart(text) { return START_PHRASES.some(p => text.toLowerCase().includes(p)); }
