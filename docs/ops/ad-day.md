# Before an ad or a mailing: rehearsal and checklist

Two ads found the site's weak places on live people (21.12 and 29.12.2026), so on 30.12 a copy of the site was loaded with
five times the visitors of 29.12 (guests, sign-ups, Goodreads imports, search, robots; no internet, stand-ins for mail,
Claude, Google Books and shops). Numbers are Fly's cores after a correction: one Fly core is ~1.6 times slower than the
test container's, so take them as a rough guide.

What it showed:
- The page process ran out of memory (heap limit 420 MB) after ~5 minutes and died, again and again. The same was
  happening live: 32 deaths between 29.12 14:00 and 30.12 02:00 Kyiv. Now 560 MB (`docs/ops/production.md`): no deaths at ×5.
- After each reload of the catalog the first pages waited 2–5 s: main.js `reload` now opens `WARM_PAGES` on the private port
  before the new process takes over.
- Search as you type compared every author's name anew (17% of the process): names are kept (`wordsOf`, server.js), the
  well rated books are counted once a minute (`social.liked`).
- Fly's processor allowance (`fly_instance_cpu_balance`: 2,000 core-seconds, earns 0.25 a second) fell from 2,000 to 215 on
  29.12 at ×1. Empty = the whole machine gets a quarter of a core. A longer or bigger surge needs the jobs paused.

The day before:
1. Claude: enough left of the month's spend limit (Console → Limits; it ran out on 29.12 at 11:04). Only Max sees it.
2. Google Books: the day's quota (Google Cloud → Books API → Quotas; it resets at midnight Pacific, 10:00 Kyiv).
3. `/agent/health`: `storage.heap` under 75% of `heapLimit`, no errors, disk; no `kind = 'web'` rows in `deploys` for a day.
4. The allowance is full (~200,000 in `fly_instance_cpu_balance`).
The day itself:
5. No deploys from an hour before the post to the evening.
6. Half an hour before: `POST /agent/jobs-pause {"hours": 8}` (the heavy schedules wait, letters go on; 0 = go on now). New
   books' checks wait too and are done after.
7. Watch the first two hours: `/agent/health`, the allowance. Under 60,000 and falling: ask Max to run
   `fly scale vm shared-cpu-8x --memory 4096 -a chytai-web` (~20 s without the site).
