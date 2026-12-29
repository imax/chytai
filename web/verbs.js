// The verbs of what a reader did, in the form the reader chose themselves in /settings («Стать», Max 2026-12-29):
// "f" «прочитала», "m" «прочитав». Empty (the default) = the neutral wording as before. Never guessed from a name
// (Max 2026-11-05: hidden tracking is creepy), and shown nowhere on its own, only in the verbs.
const FORMS = ["f", "m"];
const form = (v) => (FORMS.includes(v) ? v : "");
// past(reader, "прочита", "прочитано") → «прочитала» / «прочитав» / «прочитано».
const past = (reader, stem, neutral) => ({ f: `${stem}ла`, m: `${stem}в` })[reader?.verbForm] || neutral;
module.exports = { form, past };
