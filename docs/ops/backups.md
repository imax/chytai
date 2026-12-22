# Backups (`backup.yml`, `web/backups.js`)

Moved out of CLAUDE.md on 2026-12-19. Keep it current: a change to this feature updates this file in the same commit.

- Nightly, set for 00:17 Kyiv, but GitHub starts this repo's schedules hours late or never (2026-12-01 and 12-02: no run
  by 10:00). So every try (crons 00:17, 02:47, 05:17 Kyiv and every finished «Deploy web» / «Deploy», `workflow_run`)
  takes only the copies with no good report today (`/agent/health` → `backups`); a try after a good copy is a short check. Both apps' `/data` without the big parts, encrypted with age, 90-day artifacts; the site's
  job also makes the `test-db` release. The site's own covers (`web/covers`, no `t/` cache) go apart on Sunday
  (`chytai-web-covers`, 35 days; `test-db` asset `chytai-web-covers.tar.gz.age`, fetched once by `fetch-test-db.sh`).
  A new big folder on a volume: leave it out of the nightly copy, or give it its own weekly copy. The covers' copy must hold
  pictures only: a generated non-picture folder under web/covers (og-fonts, 2026-11-29) goes into its `exclude`. Each job restores its copy on trial (`scripts/backup-restore-check.sh`: decrypt with the repo
  secret `CHYTAI_BACKUP_KEY`, compare, start the app on it) and reports to `POST /agent/backup`
  (the domain, else chytai-web.fly.dev; neither = the run fails: 2026-12-20 a DNS gap lost the covers' report).
- A failure goes to Max's Telegram at once. See it in `/agent/health` → `backups`, on /admin «Performance», in the
  technical report.
- Runners get age from its GitHub release (`scripts/install-age.sh`; Ubuntu's mirror failed the deploy twice on
  2026-11-11). Without age the site's smoke test runs on an empty database.
- A change to the workflow or these scripts runs it once on push. The MCP token cannot start or rerun it (403):
  ask Max for «Run workflow» on Actions → Backup.
