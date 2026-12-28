# Site analytics: what is kept, and the queries that answer Max

Files: `web/public/app.js` (top: `PARTS`, `look`; bottom: taps), `web/admin.js` (`opened`, `blocksSeen`, `tap`, `click`),
`web/db.js`. Max (2026-12-28) doesn't go to the admin for this: he asks Claude («топ-3 фічі», «які блоки не працюють»)
and Claude answers from these tables through `/agent/sql`. The reader app has its own numbers (`docs/ops/production.md`, «Функції»).

| Table | One row | Kept |
|---|---|---|
| `page_views` | a page opened: visit, reader ('' = guest), path, seconds, depth %, phone, `blocks` really seen (`,acts,where,`) | 30 days |
| `clicks` (from 2026-12-28) | a tap: visit + pid (= its `page_views` row), path, block, target, `dest` (where it led, no query; `host/path` outside; `#id` / `.class` for a script's button), place in a row | 90 days |
| `block_views` (from 2026-12-28) | day, kind of page, block, guest: on how many opened pages it was seen | for good |
| `taps` (from 2026-10-29) | the same taps, counted per day by kind of page, block, target | for good |
| `reader_log` | a signed-in reader's views, searches, what they changed (posts) | 60 days |
| `search_log`, `arrivals`, `events` | searches, where visits come from, sign-in steps and 404 | for good |

- Everything counts by itself: a new page, link or button needs nothing. A block's name is its `data-block`, else a name
  from `PARTS`, else `~class` of what holds the tap. Only the first two are also counted as seen, so a new block worth
  judging gets a `data-block` (and a Ukrainian name in `BLOCK_NAMES`, admin.js).
- Seen = the scrolling stopped (0.4 s) with half the block, or a third of the screen of a long one, in view; once a page.
  It travels with the page's seconds (`/api/seen`), so no request more. A share of these beacons is lost when a page closes:
  «seen» is a bit low, compare blocks with each other rather than trust one number to the percent.
- Max's own pages and taps are not counted; nor are robots (a click needs its row in `page_views`). A flag only Max has on
  (`flags.js`) therefore shows zero: say so, don't call the block dead.
- No names in an answer unless Max asks about a person: count visits and readers.
- Always filter by `day` (indexed) and keep to a month; a heavy question goes to the test copy (`scripts/fetch-test-db.sh`).
- Few visits (under ~100 times seen) prove nothing: say «замало даних».

## Queries (put the dates in)

Blocks that don't work: seen often, tapped rarely.

```sql
with s as (select page, block, sum(n) seen from block_views where day >= '2027-01-04' group by 1, 2),
     c as (select page, block, count(distinct visit || pid) pages from clicks where day >= '2027-01-04' group by 1, 2)
select s.page, s.block, seen, coalesce(pages, 0) tapped, round(100.0 * coalesce(pages, 0) / seen, 1) pct
from s left join c using (page, block) where seen >= 100 order by pct
```

Top features by people, not taps (a guest = a visit, a reader = an account; 30 days at most, the readers come from `page_views`):

```sql
select c.block, c.target, count(distinct case when v.reader != '' then v.reader end) readers,
       count(distinct case when c.guest = 1 then c.visit end) guests, count(*) taps
from clicks c join page_views v on v.visit = c.visit and v.pid = c.pid
where c.day >= '2027-01-04' and c.block not in ('header', 'footer') group by 1, 2 order by readers + guests desc limit 30
```

Pages: `select path, count(*) opened, count(distinct visit) visits, round(avg(sec)) sec, round(avg(depth)) depth from page_views where day >= … group by 1 order by 2 desc limit 30`

Where they leave to: `select dest, path, count(*) n from clicks where day >= … and target like 'out:%' group by 1, 2 order by 3 desc limit 30`

What readers did, not only tapped: `select what, count(*) n, count(distinct reader) readers from reader_log where at >= … and kind = 'do' group by 1 order by 3 desc limit 30`
(kinds: `select kind, count(*) from reader_log where at >= … group by 1`).
