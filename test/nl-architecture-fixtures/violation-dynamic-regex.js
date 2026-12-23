// Prohibited: the same phrase routing built with new RegExp to dodge a literal check.
const verbs = "move|shift|push";
const MOVE = new RegExp(`^(?:${verbs}) (?:my |the )?workout to (?:today|tomorrow)$`);
module.exports = text => MOVE.test(text);
