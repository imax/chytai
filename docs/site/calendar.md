# «Книжкові події», /calendar (`web/calendar.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Max's design A + D from a design canvas (2026-11-15): «Мої автори» (authors on one's shelf), «Події» on the
  author's page, one «Подія:» line on the book's page. No block on one's own shelf (Max). An event links to the
  organizer's page; we sell no tickets, and the pages don't say so (Max 2026-11-15). Every row has one shape (Max 2026-11-15, the list zigzagged): a cover or a day
  tile (`calLeft`), a green «Чт 19, 18:30» (`calWhen`), the title, kind · where; no day or time columns.
- At ~120 events (clubs 4 in 5) the list by days was a dump (Max): design B «За типом» from a second canvas
  (UwNH4YbYAYe9trVsSrwRGi). Kind chips with counts (`?kind=`, also in /calendar.ics), the city as one menu, a search.
  No kind, words or «Мої автори» = an overview (`calOverview` in pages.js): author meetings as cards, festivals with
  their days, clubs as a shelf of the books they discuss (one cover a book; it opens `?kind=club&q=<book>`), lectures,
  children's and unsorted as five lines each. Otherwise (and `?all=1`) the list (`calList`): one line an event (day,
  time, title, kind · where, a small cover), the rest behind «докладніше»; today and two weeks open, later months
  folded when the list is long.
- Every event has its own page (Max 2026-11-15, design canvas EzYcx7zJcqfYf5Bi6XgDrX): `/calendar/<short slug>-<key>`
  (`calendar.eventPath`: the name in quotes or the title without words every event has, ≤4 words / 32 letters; key = 8 hex
  of the id's sha1, the key alone finds it, so a corrected title or an older long address redirects; `calendar.byKey`), `.ics` after
  it = that event alone. `eventPage` in pages.js, the route in server.js (books with «Хочу прочитати», a tour's stops,
  4 more events: same book/author, then same kind and city). Every title, row cover, the clubs shelf (one meeting),
  the book page's «Подія:», the author's «Події» and `/calendar/go/<id>` (letters) lead there. The organizer's button
  is named by its link (`calendar.linkKind`: form / social / site / ye). Never a link to a Telegram post, on a page or
  in the .ics (Max 2026-11-15: it tells we read channels): `calendar.sourceUrl` gives Max's own link first
  (`cal_events.link`, set on /admin/events, tab «Події»: «Нові за 3 дні» (`calendar.recent`, all sources, hidden too, by Kyiv day), events without a page, «лише афіша «Є»», sources;
  `calendar.setLink` gives it to every event of the same post; no collector writes it), then an event at «Є» its city's
  afisha (`YE_CITY`, book-ye.com.ua/calendar/<city>/), the rest «Канал у Telegram»: the channel, never the post
  (`tgChannel`; Max: «хай шукають»). Є's site is behind Cloudflare's human
  check (our server, the container and Max's Chrome alike), and web search doesn't know a new event's page yet.
- Max's feedback (2026-11-15): an event by an author on one's shelf names that reader's own books by them
  (`shelfBooksFor`); one event in several cities or days (same title without its city, same link or post) is one row
  with a line per stop (`calendar.tours`), but under a city chip each stop is its own row; `?q=` searches title, words,
  place, authors' names and books; «Звідки події» only on the whole list.
- «Підписатися» by e-mail (Max 2026-11-15, like a publisher's): the button keeps the page's choice (kind, city,
  «Мої автори», words; `calendar.subKey`) in table `cal_subs` (10 a reader; `POST /calendar/subscribe`; a guest signs in
  and lands back already subscribed by `GET /do/calendar-subscribe?<choice>`, no /welcome) and switches the Friday letter on. No letter of its own (no extra mail): the digest's «Книжкові події»
  section (`calForLetter` in server.js) has what the subscriptions pick (`calPick`, the same filter as the page and
  the .ics) starting within 9 days, plus later ones added since the last letter, 3 rows (Max: «не більше трьох»), a tour one row. Links go
  through `/calendar/go/<id>` (letters link only to our domain); «Відписатися від подій» =
  `/calendar/unsubscribe/<reader>/<digest token>`; /settings/mail lists them. Try: `/digest/preview` as the owner.
- «Стежити за подіями автора» (Max 2026-11-16, design B of canvas T9FRf5g4DdjqqhvjUsnKM1; authors only, never a book:
  «стежити за книжкою це тупо»): a /calendar search with no events shows `calWatch` (pages.js): the authors the site
  search finds, or the author of the book it finds (`watchCandidates` in server.js on `searchAll`, so a typo works
  through `near`/`nearAuthors`), photo, a few covers, the button (`watchBtn`), then the next author meetings; no kind
  chips and no «Підписатися» there. Table `cal_watch` (reader, kind `author`, ref = slug; 30 a reader), `POST /calendar/watch`, a guest by `GET /do/calendar-watch?kind&ref&back`. The letter
  «Подія: …» (`calendarWatchMail`, hourly job `calendar-watch`, 10–21 Kyiv, all new events in one letter, `mailLog.room`,
  kind `calwatch`; `cal_watch_sent` marks; «Не стежити» = `/calendar/unwatch/<reader>/<digest token>`, all off). The
  author page's «Події» block: upcoming, past as one line (`calendar.pastForAuthor`), «Стежити за подіями»; no events
  ever = no block.
- «Хочу піти» on an event's page (Max 2026-11-16, in place of «Додати в календар»): `POST /calendar/<id>/going`
  (table `cal_going`, a guest signs in and lands back marked by `GET /do/calendar-going?id=`); once pressed the page
  shows «✓ Іду», the calendar links and «Нагадаємо листом за день»; others' count under it. A letter the day before
  (`calendarReminders` in server.js, hourly job `calendar-remind`, from 10:00 Kyiv, one letter a reader, `reminded`
  marks it; «Не нагадувати» = `/calendar/remind-off/<reader>/<digest token>`, meta `calremind:off:<id>`, back on with
  a button on the event page). /admin/events «Хочуть піти» lists the counts.
- In a phone's calendar (a line at the page's foot): `/calendar.ics` is the list as an iCalendar feed with the same
  `?kind=` / `?city=` / `?q=`; «Мої автори» by `?mine=<reader>.<key>` (`calKey`, HMAC with the reader secret; a
  calendar app has no cookie). Links: webcal:// (Apple), Google Calendar's `?cid=`, and the plain address.
- Only the next half a year (Max 2026-11-21): `upcoming()` stops at `AHEAD_DAYS` (183); an event's own page still opens. Today's event with an hour leaves `upcoming()` two hours after it starts (Max 2026-11-22, №42).
- Only Ukraine and online (Max 2026-11-15): the collectors' Haiku answers `abroad` and those are dropped;
  `calendar.abroad(city)` (list `ABROAD`) hides a foreign city at upsert and at start, and /calendar/add refuses it.
- Book presentations (Max 2026-11-20, «спам презентацій»: 80 of ~300, libraries' local books and one author's
  30-city tour): `calendar.presentation(e)` (title says «презентація», not a festival) keeps them out of /calendar's
  overview and list, the homepage, subscriptions, the .ics and an event page's «Ще події»; they stay in a search, under
  «Мої автори», by one's own authors, on author and book pages, in author-watch letters, and in their own list
  `/calendar?pres=1` (a line under the list). Still collected (the author pages need them).
  The ones worth it for readers anywhere come back (Max 2026-11-22, variant C, «зустріч з Артуром Дронем»):
  `cal_events.wide` (NULL = not rated = hidden, 1 = shown, 0 = not), Haiku rates upcoming unrated ones 25 to a call
  each tg run (`tgFeed.rateWide`, prompt `WIDE`: known authors and publishers, translations, big bookshops and venues
  yes; a library's local author, amateur poetry, one district's history, religious, self-help, romance no). Max's
  choices from 2026-11-22–24 (`wide_by = 'max'`, Haiku never overwrites them) stay as the prompt's examples (meta
  `calendar:wide-max`); his «Презентації» block on /admin/events and its button were taken out on 2026-11-24 (Max).
  `calendar.isPresentation(e)` = any presentation, `presentation(e)` = one still hidden. A presentation tour is one
  row by its first book (`tours`), whoever posted its stops (Дронь: two channels, 30 stops).
- Places (Max 2026-11-23, variant A of canvas KSNVhHFPtyPEwJmvveTAde): `calendar.venue(e)` turns the free-text `place`
  into a key, name + the street's first 5 letters («сенс|хреща»: «Сенс на Хрещатику» = «книгарня «Сенс» (вулиця
  Хрещатик, 34)»); `venues(events)` → places with 2+ events by city and `keyOf` (an event with no street joins its
  name's one street, never for a chain: `CHAINS`). The row's place is a link (`placeOf` in server.js, a minute's cache)
  to `/calendar?city=…&place=<key>`: the chip «Назва, вулиця ✕» in place of the search, presentations shown, and
  `place` in subscriptions (`subKey`), `calPick` and the .ics. No place chips row (Max chose A: few places have 5+ events).
- Duplicates: `findSimilar` reads ’ ʼ ' as one apostrophe (cities are kept with ’) and takes `time`: same day, city and
  hour plus one word of the «» title in common = one event. The ones that came in before were hidden once on 2026-11-20
  (meta `calendar:dedupe` lists them).
- Table `cal_events` (id `{source}:{key}`, starts/ends `YYYY-MM-DD` Kyiv, time `HH:MM`, city as shown, «Онлайн»
  for online; books/authors JSON found by name, no AI: `linkText`, a name's two words side by side, «Олександрою … книгарні» ≠ Олександр Книга; never a Russian edition, `findBook`). Gone 30 days after it ends (`cleanup`); one with an author or book linked stays a year (`KEEP_LINKED_DAYS`, for the author page's past events).
- Sources: `web/seed/calendar.json` (kept in step at every start: festivals by a thread or Max; an entry with `fix`
  = a collected event's id corrects only the fields it names: place, sub, time, city, starts, ends; `"hide": true` hides
  one that is not about books, Max's bug report №31); readers via
  /calendar/add (signed in: shown at once, 5 a day, mails + Telegram Max; Max or the reader hides one with «сховати»;
  guests too (Max 2026-11-16): hidden with `review = 1` until Max presses «Показати» on /admin/events («Від гостей»,
  «Прибрати» deletes), `by = guest:<hash of the address>`, 3 a day, an optional e-mail in `contact` (only that block
  and Max's note show it), a field `site` only robots fill; «Заповнити з посилання» = `POST /api/calendar/peek`,
  public addresses only, 10 a day for a guest); collectors call `calendar.upsert({ source, key, …,
  hidden: true })` and `findSimilar()` against duplicates (the Telegram thread uses source `tg`).
- Книгарня «Є» (`yeRun`, source `ye`): reads book-ye.com.ua/calendar/ daily in the jobs process, only once meta
  `calendar:ye` is `on`. Dry run: `curl -s https://chytai.org.ua/agent/calendar-ye -H "$H"` (ask again for the
  answer, `?again=1` reruns); switch: `POST /agent/calendar-ye {"on":true}`, only with Max's OK in the thread.
  Off: Є answers 403 to Fly's server too (dry run 2026-11-15), and the container is refused as well. We don't dress up
  as a browser; Є's events come through its Telegram channel (`knyharnia_ye`, the `tg` collector) or by asking Є.
- Telegram channels (`web/tgfeed.js`, source `tg`; Max 2026-11-15 chose our own account over scraping): the jobs process
  reads the channels in `web/seed/tgchannels.json` every hour and keeps their posts 90 days (table `tg_posts`, for more
  than events later). Through our own Telegram account (Fly secrets `TG_API_ID`, `TG_API_HASH`, `TG_SESSION`; Max makes
  them on his computer with `npm ci --prefix web && node web/scripts/tg-login.js`, a QR code the phone scans; `--code` = by a code): it joins channels in the seed's order (Max's own first; the account has Premium) as fast as Telegram lets it: a job every 10 min (`tg-join`, `joinMore`) joins until FLOOD_WAIT, whose end goes into meta `tg:flood` (`/agent/tg` → `flood`), mutes each (Max uses that number himself, 2026-11-15), and reads what is new; channels joined by hand on the account (`last.own`) are read and muted too, add them to the seed to keep them. A
  channel's @name by its title: `curl -s "https://chytai.org.ua/agent/tg-find?q=<words>" -H "$H"` (the account's search). No
  session, or Telegram refuses it: the public pages `t.me/s/<channel>`. A bot can't do this (it sees a channel only
  when the channel's admin adds it). Status: `curl -s https://chytai.org.ua/agent/tg -H "$H"`; run now:
  `POST /agent/tg {"run":true}`. A new channel: a line in the seed file (`group: "club"` = read every 3 h from its page,
  `city` = the club's city for Haiku, `account: true` = no public page, waits for the account; a channel the account
  can't join is skipped for a week, meta `tg:nojoin`). Book clubs: 72 channels from the MEGOGO BOOKS club hub (Max
  2026-11-15, list in project files `chytai-calendar/megogo-clubs-telegram.tsv`).
- Channels only, never groups (Max 2026-11-15: «в групи не додавайся… тільки канали»): `joinSome` resolves a name first
  and doesn't join a group; a seed name the account is in as a group is left (`dropGroups`, each run), its posts
  deleted, and it goes into meta `tg:group` (`/agent/tg` → `groups`), out of the list; a join request to a group is
  withdrawn once (`tg:groups-checked`). Groups not in the seed (Max's own chats) are never touched.
- A channel left by hand is never joined again (Max 2026-11-15): meta `tg:joined` = every channel the account was in;
  one it no longer is in goes into `tg:left` with `hand: true` (not read any more; the tech report names it). Back:
  `POST /agent/tg {"keep":"<name>"}`.
- Pruning (Max 2026-11-15: don't spend tokens on spam; the posts also feed «Знайти цікаве для читачів»), `prune()` each
  tg run over 30 days: 10+ Haiku calls and no event → `tg:quiet` (posts still kept, Haiku not asked, a month); a seed
  channel, not a club, with no event, 20+ posts and under 15% book words (`BOOKISH`) → `tg:left` (the account leaves it, no more reads).
  Never: `"keep": true` in the seed (Max's own), hand-joined ones. Undo: `POST /agent/tg {"keep":"<name>"}`. The
  technical report names the day's ones («Telegram: …», `tgLine`).
- New channels (Max 2026-11-16: «чи ми робимо діскавері нових книжкових каналів?», then «Сам, до 10 на день»):
  `tgFeed.discover()` asks Telegram's «Similar Channels» (`channels.getChannelRecommendations`) for every channel the
  account is in and keeps those 2+ of ours point to (top 80), then reads each one's last posts: Ukrainian, 30%+ about
  books, a post in 30 days, a channel, not left or a group. Weekly (job `tg-discover`, daily: a search when the last is
  7+ days old, meta `tg:discover-run`); those that pass wait in meta `tg:found`, `promote()` gives 10 a Kyiv day
  `added` and they join `live()`: joined, muted, read and pruned like the seed's; a hand-left one is never rejoined.
  The tech report names the day's («нові канали зі «Схожих»»). Dry list: `curl -s https://chytai.org.ua/agent/tg-discover
  -H "$H"` (ask again; `?again=1`); search now: `POST /agent/tg-discover {"run":true}`.
- Leads (Max: «звертай увагу, звідки воно… щоб можна підписатись на нього напряму»): `/agent/tg` → `leads`: the sites
  event posts link to (forms, social networks and payments left out) and t.me channels they link to that we don't read.
  A site with many: read it directly (like `yeRun`) or add its channel.
- Events from those posts: an event word and a date not past, or a day without a date in a post of the last week
  («цієї суботи», «у четвер», «завтра»: `SOON_WORDS`, Max 2026-11-16), or an event word and a picture in a post of the
  last week (`maybeEvent`, ~1 post in 10). A post's pictures go to Haiku too (Max 2026-11-17: a poster had a tour's 22
  dates and the book): `tg_posts.photo`, `pictures()` reads at most 2 from the post's public embed page
  (`t.me/<channel>/<id>?embed=1`), nothing kept; a tour on a poster = one event a stop. The letter groups a tour's
  stops into one item (`calendar.tours`) → Haiku 5.5 answers the
  events as fields (300 calls a day at most, Max 2026-11-15), `findSimilar` drops the same event from another channel (same day and city, and an author, half the title's words or the same «» book in another case), `upsert` with
  the post's event link (`eventUrl`: its one sign-up form first, then Haiku's pick, then one post of another channel)
  or the post itself (a payment or call link, `NOT_A_PAGE`, gives the post), shown at once (Max hides a bad one with «сховати»). On since 2026-11-15
  (Max's OK after a trial: 25 calls, $0.005, 20 events); switch: meta `tg:events`, `POST /agent/tg-events {"on":false}`.
  Dry run over the last 30 days (≤200 calls, only with Max's OK): `GET /agent/tg-events` (ask again, `?again=1`).

- Cancelled or moved (Max 2026-11-15: «якщо напишуть що скасовується івент треба їх ловити»): a post with
  `CANCEL_WORDS` and an event word goes to Haiku even without a date; Haiku answers `cancelled` / `was` (the old day)
  per event, `findSimilar` on that day finds ours, `calendar.cancel` hides it (`cal_events.cancelled` = JSON
  {how, post, at}); a moved one comes back as a new event on the new day. /admin/events «Скасовані й перенесені»
  lists them with the post and «Повернути» (`uncancel`). Chytomo and Eventmate drop cancelled ones (`extract`).
- Kinds (Max 2026-11-15 chose 5 chips): `cal_events.kind` is one of `calendar.KINDS` (club, author, lecture, festival,
  kids; '' = not known). The collectors' Haiku answers it with each event; `tgFeed.classify()` (every tg run) sorts
  the rest 25 to a call, within the same daily cap; «other» isn't asked again (meta `tg:other`). «author» only when the
  book's author takes part (Max 2026-11-18: «якщо автора немає на зустрічі то це книжковий клуб»): a presentation or
  discussion without the author (a translated or late author's book) is «club»; a Ukrainian author's presentation stays
  «author» unless the text shows the author is absent (`KIND_HELP` and SYSTEM).
  The events already in were sorted again once (2026-11-18, changes in meta `tg:author-recheck-log`).

- Chytomo (chytomo.com/kalendar/, Max 2026-11-15): `calendar.chytomoRun` once a day in the jobs process, its cards
  «зустрічі та враження» and «освітні» only, each new article (meta `chytomo:seen`) through the Telegram collector's
  Haiku (`tgFeed.extract`, ≤10 a day), source `chytomo`, `findSimilar` against the same event elsewhere. Its link is
  the article's one sign-up form (`articleForm`), else the article, shown as «Анонс на Читомо» (`linkKind` `news`),
  never as the organizer's site (Max 2026-11-16, «ПалімФест»). Dry run:
  `curl -s https://chytai.org.ua/agent/calendar-chytomo -H "$H"` (ask again; `?again=1`); run now: `POST {"run":true}`.
- Eventmate (eventmate.app, Max 2026-11-15: more sources): `calendar.eventmateRun` once a day in the jobs process, its
  event sitemaps' Ukrainian pages with a bookish name (`EM_BOOKISH`) not seen yet (meta `eventmate:seen`, half a year),
  the date from the page, upcoming ones through `tgFeed.extract` (≤20 a run), source `eventmate`, the event's page as
  its link. Dry run: `curl -s https://chytai.org.ua/agent/calendar-eventmate -H "$H"` (ask again); run: `POST {"run":true}`.
- podii.io (Max 2026-11-16) was read daily until 2026-11-20 (Max: «можна вимикати», 1 event in 3 days against YouScan's
  34): collector taken out, its events (source `podii`) stay. `findSimilar` leaves out words every meeting has
  (`EVENT_WORDS`: клуб, читацький, обговорення…): two clubs on one day are not one event.
- YouScan (Max's trial 2026-11-17; `web/youscan.js`, source `ys`): a topic's webhook (topic Settings → Integrations →
  Webhook, sent by its Rules; the API is a paid add-on, not used) posts mentions to `POST /api/youscan/<key>`; the
  address with its key: `curl -s https://chytai.org.ua/agent/youscan -H "$H"` (`hook`, plus what came in, `by` state,
  topics, the last 10). Kept 30 days (table `ys_mentions`, 3,000 a day). Every 15 min the jobs process skips non-Ukrainian
  ones and channels the tg collector reads, sends those `maybeEvent` passes with the post's picture to `tgFeed.extract`
  (300 calls a day, Max 2026-11-18) with the links in its text; the link is the post's one sign-up form, else the post. Dry run (spends ≤20 calls, Max's OK): `GET /agent/youscan?dry=1` (ask again);
  run now: `POST {"run":true}`. Topic «Книжкові події» (app.youscan.io/themes/544216: 26 quoted phrases, Ukrainian, ~200 a
  day) with rule «Усе на Chytai» (future mentions → the webhook), set up 2026-11-17 in Max's Chrome at his request.
  Sources by keyword: Threads, Telegram, YouTube, TikTok, X, news, some Facebook; Instagram/Facebook pages only as
  channels added one by one (the trial has no social account page). Title and text come with `<b>` round matched
  words (`plain`). Haiku leaves out reports of a meeting that already took place (SYSTEM in tgfeed.js).
- Organizers' calendars (Max 2026-11-15): /admin/events «Календарі організаторів» takes a Google Calendar link of
  any shape or an .ics (`calendar.icsAddress`), reads it at once (one that fails isn't kept) and every 6 h
  (`calendar-feeds` job, `feedsRun`): table `cal_feeds`, the next 120 days in as source `ics` (`parseIcs`, no AI;
  the feed's kind and city win), a meeting gone from the calendar goes here too; «Прибрати» takes its events off.
  A repeating event gives only its first meeting. Closed sites: letters to «Є» and Readeat asking to let our robot
  through are in project files `chytai-calendar/letters-closed-sites.md` (Max sends them).
  Looked at and not usable (2026-11-15): Karabas, concert.ua, readeat.com, Goethe (403 to robots), Є (Cloudflare),
  cityofliterature.lviv.ua (a casino now), ui.org.ua and dou.ua (no book events); publishers and shops come as channels.
- Books an event names that the catalog lacks (Max 2026-11-15): Haiku answers each event's `books` (`named`), and a
  title in quotes («», "", “”; `quotes()`) goes too when the words before it call it a book («книги», «роман», «за
  книгою»; not right after «клуб», «книгарня»: `NOT_BOOK`) or the text names one author we know; with no author we know,
  only book.ua's Ukrainian edition of that very title is taken (Max 2026-11-16, «Північ, якої не існує»). `findBook`:
  the catalog's exact title, else the search's best book a letter or two apart by the author named («Адді Ларю» →
  «Лярю»), or the same title with none; missing ones wait in `cal_events.want`.
  Never genre romance (Max 2026-11-17, «Це якийсь ромком? Давай таке не додавати»): Haiku marks each named book
  `romance`, and an event whose words are about romance (`ROMANCE_EVENT`) marks its quoted titles; such a book is linked
  when the catalog has it, never added.
  `calendar.fillBooks` every hour: book.ua's Ukrainian edition, else Google Books / Open Library, source `calendar`,
  30 a day (meta `calbooks:count`), never Russian; Max hears of them (mail + Telegram). One not found stays in `want`
  with `tried` and is asked again the next day, until the event is over (a fresh translation reaches book.ua later). Dry run:
  `curl -s https://chytai.org.ua/agent/calendar-books -H "$H"`.
