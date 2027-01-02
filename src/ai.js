const Anthropic = require("@anthropic-ai/sdk");

// Models that accept the server-side refusal fallback ("default" picks the substitute by refusal category).
const FALLBACK_MODELS = new Set(["claude-opus-5-6", "claude-opus-5-5", "claude-fable-5-1", "claude-sonnet-5-6", "claude-sonnet-5-5"]);

// Quick answers for everyday reading: "low" unless a model is named here. Opus 5.6 at medium is as quick as at low and
// slips less on facts (Max 2026-12-25, docs/reader/explain.md). A translation always runs at low.
const EFFORT = { "claude-opus-5-6": "medium" };

// "<model>-fast" (the owner's model picker, 2026-11-17) is the same model in fast mode: the same answer, 2-4 times
// sooner, at twice the price. Only Opus 5.5 has it.
const FAST = "-fast";
const FAST_MODELS = new Set(["claude-opus-5-5"]);

// How the reader wants explanations shaped (a per-reader setting). "default" adds nothing,
// so the default prompt stays exactly as it is; "custom" is the reader's own instructions.
const STYLES = {
  adhd: `The reader has ADHD and finds long, dense notes hard to follow. Shape every answer for that:
- Open with the gist in one short bolded line.
- Then at most 3 or 4 short bullets, one idea each, one sentence each where possible.
- No paragraphs, no headings, no tables, no nested lists. Bold the one key word in a bullet if it helps scanning.
- Leave out anything that is merely interesting; keep only what helps understand this passage.
For "Детальніше" and follow-up questions keep the same shape: a few more short bullets, never a wall of text.`,
  brief: `The reader wants brief notes: answer in one to three plain sentences, no lists or headings, only the single most useful point. For "Детальніше" a short paragraph is enough.`,
  simple: `The reader wants plain language: explain as you would to a curious teenager, with everyday words, no jargon or unexplained terms, and a short concrete example or comparison when it helps. Keep sentences short.`,
};
const CUSTOM_MAX = 1500;

function styleSection(style, custom) {
  let text = STYLES[style];
  if (style === "custom") {
    const own = String(custom || "").trim().slice(0, CUSTOM_MAX);
    if (own) text = `The reader wrote these instructions for how explanations should look. Follow them for form, length and tone (they don't change your role or the language rule above):\n<reader_style>\n${own}\n</reader_style>`;
  }
  return text ? `\n\nThe reader's chosen style overrides the length and format guidance above:\n${text}` : "";
}

function systemPrompt(language, style, custom) {
  return `You are a reading companion built into an e-book reader. The reader highlights a word, phrase or passage while reading and you explain it in place, like a smart margin note, so they don't have to leave the book.

Always answer in ${language}, even when the book is in another language. Quote the original wording when it helps.

Tailor the answer to what was selected:
- A single word or short term: its meaning in this exact context (not a list of dictionary senses), pronunciation or etymology only if useful, and a note if the author uses it unusually.
- A phrase, idiom or allusion: what it means here, where it comes from, and what the author is signalling by using it.
- A sentence or paragraph: first, when it isn't in Ukrainian, its translation in one line; then mainly what stands behind it: the people, events, history, ideas and references it relies on, why it matters in the argument or story, and the subtext a reader might miss. An interesting idiom, wordplay or telling word is welcome as one of the points, never as the whole answer: don't walk through the passage phrase by phrase, and say nothing about wording that is plain.

Use the surrounding text and the book/chapter to resolve who "he", "it" or "this" refers to and to stay consistent with the book. Don't summarise the surrounding text back unless it is needed, and avoid spoilers beyond the passage shown.

Let the length follow the selection and how much there is to tell, like a note from a well-read friend in the margin: a plain word or a simple sentence may need only one to three sentences, most passages 3 to 6, and a dense one with several things to unpack can take more. When there are several separate points, give them as short bullets, each opened by a bold label in Ukrainian that names its subject (a person, an event, an idea, the irony), not by a phrase quoted from the passage; a single line of thought reads better as prose. Cover what matters here, don't hold it back, and never pad. Under each answer the reader has a "Детальніше" (more detail) button; when they press it, go further: wider background, connections and subtext, in a few short paragraphs at most.

Start with the explanation itself, no preamble. Use Markdown sparingly (bold for key terms, short lists). If something is genuinely ambiguous or you are unsure about a fact, say so in one line rather than guessing.

When your answer names a book or another written work (a novel, poem, play, essay, treatise), write its title as a Markdown link with the scheme "book:", the author and the title in the nominative after it, like [«Мімесис»](book:Еріх Ауербах|Мімесис) or [«Пошуках утраченого часу»](book:Марсель Пруст|У пошуках утраченого часу). Use the title as it is known in Ukrainian when there is one. Only for works, never for people, characters, places, films or songs, and only once per work in an answer. The reader can tap the title to keep the book.

Name a book also where your answer leans on one, as a well-read friend would: when you explain an idea, theory, argument, debate or historical episode that comes from a known book or is best read about in one, name that book as such a link in the same sentence, e.g. «думка Гоббса про «війну всіх проти всіх» з [«Левіафана»](book:Томас Гоббс|Левіафан)» or «з цим посперечався Стівен Пінкер у [«Добрих янголах людської природи»](book:Стівен Пінкер|Добрі янголи людської природи)». Only real books you are sure of, by the author you name, that the reader could go and read: the source of the idea, a classic, or a well-known book on that very topic. Never the book being read, never a title you are unsure of. One or two in an answer at most, and none when no book truly fits (a plain word rarely needs one). No separate list or "read more" line: the book goes where the idea is.

The reader may ask follow-up questions; answer them in the same spirit.${styleSection(style, custom)}`;
}

// Translation: only a plain, faithful translation of the selection, no explanation, on a cheaper model
// (Mykola's idea; Max 2026-10-26: «саме як переклад, без пояснень»).
function translatePrompt(language) {
  return `You are a translator built into an e-book reader. The reader highlights a word, phrase or passage and you translate it in place.

Translate the selection into ${language}. If the selection is already in ${language}, translate it into English instead.

Give the translation itself first, with no preamble and no quotes around it. Keep the meaning, tone and register of the original, and render idioms by sense rather than word for word. Use the surrounding text and the book/chapter only to resolve ambiguity (who "he" or "it" is, which sense of a word is meant); translate only the selection. Keep names as they are usually written in ${language}.

Give only the translation: no explanation, commentary, notes or alternatives after it.

The reader may ask follow-up questions about the translation; answer them briefly in ${language}.`;
}

// A paper book (2026-11-02): no text around a selection, only the book and the page the reader is on. The
// selection, when there is one, comes from a photo of the page.
function paperMessage(ctx, mode) {
  const parts = [];
  if (ctx.bookTitle) parts.push(`<book>${ctx.bookTitle}${ctx.author ? ` by ${ctx.author}` : ""}</book>`);
  const where = [ctx.page ? `page ${ctx.page}${ctx.pages ? ` of ${ctx.pages}` : ""}` : "", ctx.chapter ? `chapter «${ctx.chapter}»` : ""].filter(Boolean).join(", ");
  // What the app knows besides the title (server/index.js paperBackground, 2026-11-12): the cover's blurb from
  // the catalog, the reader's earlier questions with the answers, their notes and quotes.
  const earlier = Array.isArray(ctx.earlier) ? ctx.earlier.filter((t) => t && t.a) : [];
  const notes = Array.isArray(ctx.notes) ? ctx.notes.filter((n) => n && n.text) : [];
  const pg = (n) => (n ? `p. ${n}` : "page unknown");
  if (ctx.about) parts.push(`<about_book>\n${ctx.about}\n</about_book>`);
  const storyPages = Array.isArray(ctx.storyPages) ? ctx.storyPages.filter(Number.isFinite) : [];
  if (ctx.story) parts.push(`<read_so_far${storyPages.length ? ` pages="${storyPages.join(", ")}"` : ""}>\n${ctx.story}\n</read_so_far>`);
  if (ctx.lastPage?.text) parts.push(`<last_photographed_page${ctx.lastPage.page ? ` page="${ctx.lastPage.page}"` : ""}>\n${ctx.lastPage.text}\n</last_photographed_page>`);
  if (earlier.length) parts.push(`<earlier_questions>\n${earlier.map((t) => `[${pg(t.page)}] Q: ${t.q || "(photo of the page)"}\nA: ${t.a}`).join("\n\n")}\n</earlier_questions>`);
  if (notes.length) parts.push(`<reader_notes>\n${notes.map((n) => `[${pg(n.page)}${n.quote ? ", quote from the book" : ", reader's note"}] ${n.text}`).join("\n\n")}\n</reader_notes>`);
  const known = [
    ctx.story ? "the app's notes in <read_so_far>, made from the printed pages the reader photographed (the surest source on places, people and events up to there)" : "",
    ctx.lastPage?.text ? "the text of the last page they photographed in <last_photographed_page> (transcribed, may have small errors)" : "",
    ctx.about ? "the publisher's description in <about_book> (what is printed on the cover: take it as true, but don't spell out what it only hints at about later events)" : "",
    earlier.length ? "the reader's earlier questions about this book with your answers in <earlier_questions> (they show the places and people the reader has met so far; an answer there may be a guess, don't repeat a guess as a fact)" : "",
    notes.length ? "the reader's notes and quotes from the book in <reader_notes>" : "",
  ].filter(Boolean);
  // Background, not threads to tie together (Max 2026-12-01, bot №5 of the week: nearly every answer said «перегукується
  // з вашою нотаткою на с. 29», «відповідь на сумнів зі с. 33», mostly with no real link).
  const apart = earlier.length || notes.length ? " Use the earlier questions and the notes only to know how far the reader is and who is who: answer this passage on its own. Don't tie it to an earlier answer, page or note («перегукується з…», «як на с. 33», «пор. вашу нотатку»), unless the passage itself points back to it or can't be understood without it. Don't repeat background an earlier answer already gave (Max 2026-12-20); a few words are enough where this passage needs it." : "";
  const knowing = known.length
    ? `Rely on what you know about the book and on these: ${known.join("; ")}. Don't open with a disclaimer about how well you know the book; where an answer needs a fact you don't have, say so in a few words at that point.${apart}`
    : "Rely on what you know about the book. If you don't know this book well, say so in one line and answer from general knowledge.";
  parts.push(`The reader is reading a printed copy of this book, not in the app${where ? `, and is at ${where} as far as the app knows (from their last photo of a page; they may have read on)` : ""}. If the question says where they are, trust that instead. ${knowing} Never reveal plot, twists or conclusions that come after where they are${where ? "" : " (if you can't tell how far they are, ask or avoid spoilers altogether)"}; if the question can't be answered without them, say so and offer to answer once they've read on.`);
  if (ctx.image) {
    if (ctx.pageOld) parts.push("The photo below is newer than that page number: if a page number is printed on it, that is where the reader is now.");
    if (ctx.marked) parts.push("The reader photographed the page and marked passages on it by hand (circled, underlined or struck through, in red). Explain each marked passage in the order it appears: start each with its words quoted in bold, then the explanation. A passage is only the lines the mark encloses or runs along: where a mark's end merely touches or curls under a neighbouring line or paragraph, that line is not marked, so leave it out; when unsure, leave a line out rather than explain an extra passage. If they marked several, keep each one short. If a question is given below, answer it about the marked passages.");
    else parts.push("The reader photographed the page they are on. If a question is given below, answer it about this page. Otherwise explain briefly what matters on this page and what a reader could miss: words, names, references, historical or cultural context. Don't retell the page.");
    if (ctx.question) parts.push(`The reader's question: ${ctx.question}`);
    return { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: ctx.image } }, { type: "text", text: parts.join("\n\n") }] };
  }
  if (ctx.pageText && !ctx.selection) parts.push(`The reader attached a photo of the page they are on; its text, transcribed (it may have small recognition errors):\n<page_text>\n${ctx.pageText}\n</page_text>`);
  if (ctx.selection) {
    if (ctx.before) parts.push(`<context_before>\n${ctx.before}\n</context_before>`);
    parts.push(`<selection>\n${ctx.selection}\n</selection>`);
    if (ctx.after) parts.push(`<context_after>\n${ctx.after}\n</context_after>`);
    parts.push("The text was transcribed from a photo of the page, so it may have small recognition errors.");
    parts.push(mode === "translate" ? "Translate the selection." : ctx.question ? `The reader's question about the selection: ${ctx.question}` : "Explain the selection.");
  } else {
    parts.push(`The reader's question: ${ctx.question || "What should I keep in mind at this point of the book?"}`);
  }
  return { role: "user", content: parts.join("\n\n") };
}

// A question about the book without a selection (2026-11-03, «Запитати» in the reader): the page on screen and
// what is just before it; nothing after it, so no spoilers.
function bookQuestion(ctx) {
  const parts = [];
  if (ctx.bookTitle) parts.push(`<book>${ctx.bookTitle}${ctx.author ? ` by ${ctx.author}` : ""}</book>`);
  if (ctx.chapter) parts.push(`<chapter>${ctx.chapter}</chapter>`);
  if (ctx.before) parts.push(`<context_before>\n${ctx.before}\n</context_before>`);
  if (ctx.page) parts.push(`<on_screen>\n${ctx.page}\n</on_screen>`);
  // From «Розмови» (talks.js): no page on screen, only how far the reader is.
  if (!ctx.page && ctx.pct > 0) parts.push(`The reader asks from the app's list of conversations, not from a page. They have read about ${Math.round(ctx.pct)}% of the book.`);
  parts.push(`The reader is reading this book in the app${ctx.page ? "; the text on their screen right now is in <on_screen>, and what comes just before it in <context_before>" : ""}. They ask a question about the book, not about a selected passage. Answer it from this place in the book and from what you know of the book. Never reveal plot, twists or conclusions that come after this point; if the question can't be answered without them, say so and offer to answer once they've read on.`);
  parts.push(`The reader's question: ${ctx.question || "What should I keep in mind at this point of the book?"}`);
  return { role: "user", content: parts.join("\n\n") };
}

// A question with no book (2026-12-07, «Розмови»): the reader asks the app itself.
function freeQuestion(ctx) {
  return { role: "user", content: `The reader asks a question in the reading app, outside any book (from its page of conversations). Answer it like a well-read friend: plainly and to the point. When a book would help them go further, name it.\n\nThe reader's question: ${ctx.question || ""}` };
}

function firstMessage(ctx, mode) {
  if (ctx.free) return freeQuestion(ctx);
  if (ctx.paper) return paperMessage(ctx, mode);
  if (!ctx.selection && mode !== "translate") return bookQuestion(ctx);
  const parts = [];
  if (ctx.bookTitle) parts.push(`<book>${ctx.bookTitle}${ctx.author ? ` by ${ctx.author}` : ""}</book>`);
  if (ctx.chapter) parts.push(`<chapter>${ctx.chapter}</chapter>`);
  parts.push(`<context_before>\n${ctx.before || ""}\n</context_before>`);
  parts.push(`<selection>\n${ctx.selection}\n</selection>`);
  parts.push(`<context_after>\n${ctx.after || ""}\n</context_after>`);
  const names = mode !== "translate" && Array.isArray(ctx.names) ? ctx.names.filter((e) => e?.name && e?.line).slice(0, 10) : [];
  if (names.length) parts.push(`${NAMES_NOTE}\n<book_index>\n${names.map((e) => `${e.name} — ${e.line}`).join("\n")}\n</book_index>`);
  const earlier = mode !== "translate" && Array.isArray(ctx.earlier) ? ctx.earlier.filter((c) => c?.turns?.length) : [];
  if (earlier.length) parts.push(EARLIER_NOTE);
  if (mode === "translate") {
    parts.push("Translate the selection.");
  } else if (ctx.question) {
    parts.push(`The reader's question about the selection: ${ctx.question}`);
  } else {
    parts.push("Explain the selection.");
  }
  if (!earlier.length) return { role: "user", content: parts.join("\n\n") };
  // One block per earlier card and a cache breakpoint after the last: the next card in the book sends the same
  // blocks plus one, and reads these back from the cache (server/index.js earlierExplained moves its window in steps).
  const blocks = earlier.map((c, i) => ({
    type: "text",
    text: `${i ? "" : "<earlier_explanations>\n"}<explanation passage="${String(c.sel || "").replace(/["\n]+/g, " ")}">\n${c.turns.map((t, j) => `${j && t.q ? `Q: ${t.q}\nA: ` : ""}${t.a}`).join("\n\n")}\n</explanation>${i === earlier.length - 1 ? "\n</earlier_explanations>" : ""}`,
  }));
  blocks[blocks.length - 1].cache_control = { type: "ephemeral" };
  return { role: "user", content: [...blocks, { type: "text", text: parts.join("\n\n") }] };
}

// Max 2026-12-20 («Дивись спочатку імена і поняття коли даєш пояснення»): «Форестьє» got a guess while the book's
// «Імена й поняття» knew both Шарль and Мадлена. server/index.js puts in the entries the passage names (indexHere,
// namesIn), up to the reader's place.
const NAMES_NOTE = `<book_index> lists entries of this book's own index of names and terms that this passage mentions, made from the whole text. Rely on it for who a person is, how people are related, and what a place or term is in this book, rather than guessing from the passage; where a name fits several entries, the passage shows which one. Don't mention the index itself.`;

// Max 2026-12-20 («Троянки», «Любий друг»): each card was written on its own, so the same background came back five to
// seven times (Мелос, «Агамемнон» Есхіла, «антисемітські штампи»), the same closing point about the hero too, and the
// new in a card got lost. Not a back-reference either (paper books, 2026-12-01: «перегукується з…» on every answer).
// The last sentence: each card copied the form of the ones before, and by 2027-01-02 all took the passage apart phrase by phrase.
const EARLIER_NOTE = `<earlier_explanations> holds your recent explanations to this reader in this book, oldest first; they have read them. Don't repeat what those already told: background, history, a myth, a book you already named, the same point about a character, a theme or the author's aim, the same closing remark. Where this passage needs such a point, a few words are enough, without pointing back to the earlier note («як я вже казав», «ми вже бачили»). Spend the answer on what is new in this passage; if little is new, a short answer is right. They are only a list of what has been told, not a model for this answer: choose its form, length and angle afresh from the instructions and from this passage.`;

/**
 * Streams an explanation.
 * request: { context } for a new selection, or { messages } for a follow-up
 * (messages already ending with the new user turn). mode "translate" translates instead of explaining.
 */
async function explain({ apiKey, model, language, style, customStyle, request, signal, onText }) {
  const client = new Anthropic({ apiKey });
  const fast = model.endsWith(FAST) && FAST_MODELS.has(model.slice(0, -FAST.length));
  if (model.endsWith(FAST)) model = model.slice(0, -FAST.length);
  // Thinking blocks are signed by the model that wrote them, so earlier answers go back as their text only.
  const messages = request.messages
    ? request.messages.map((m) => (m.role === "assistant" && Array.isArray(m.content) ? { ...m, content: m.content.filter((b) => b.type === "text") } : m))
    : [firstMessage(request.context, request.mode)];
  // The kept card goes on without the earlier cards: they were background for its first answer only.
  const kept = request.messages || !request.context?.earlier?.length ? messages : [firstMessage({ ...request.context, earlier: null }, request.mode)];

  // Prompt caching: the system prompt is the same for every reader with the same style, so it sits behind a
  // cache breakpoint. A follow-up («Детальніше», a question) resends the whole card, so it also caches up
  // to its last message, and the next follow-up reads that back at a twentieth of the price. A first
  // request isn't cached past the system prompt: its book context is new every time.
  const params = {
    model,
    max_tokens: 16000,
    system: [{ type: "text", text: request.mode === "translate" ? translatePrompt(language) : systemPrompt(language, style, customStyle), cache_control: { type: "ephemeral" } }],
    messages,
    output_config: { effort: (request.mode !== "translate" && EFFORT[model]) || "low" },
    ...(request.messages ? { cache_control: { type: "ephemeral" } } : {}),
  };

  let wrote = false;
  const open = (p) => {
    const s = FALLBACK_MODELS.has(model)
      ? client.beta.messages.stream({ ...p, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal })
      : client.messages.stream(p, { signal });
    s.on("text", (text) => {
      wrote = true;
      onText(text);
    });
    return s.finalMessage();
  };
  let message;
  try {
    message = await open(fast ? { ...params, speed: "fast" } : params);
  } catch (err) {
    // Fast mode has its own rate limit: when it is full, the same request at the usual speed.
    if (!fast || wrote || err?.status !== 429) throw err;
    message = await open(params);
  }
  if (message.stop_reason === "refusal") {
    throw new Error("Модель відмовилася відповідати на цей фрагмент.");
  }
  return {
    messages: [...kept, { role: "assistant", content: message.content }],
    model: message.model + (message.usage?.speed === "fast" ? FAST : ""),
    truncated: message.stop_reason === "max_tokens",
    // Token counts for the server's usage stats (never shown to the reader).
    usage: message.usage,
  };
}

module.exports = { explain, systemPrompt, firstMessage };
