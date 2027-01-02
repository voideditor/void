-- A PR bot's warning (Mathew's call, Dec 31): a review that passes, but finds something that deserves a person's look before it's
-- merged. Its status stays 'passed', so the apps from before warnings, and the site's comment (which posts what passed or failed), have a
-- pass, which blocks nothing; this says it warned. The site's check reads it (neutral, its title starting "Warning: "), and the apps read
-- it, asking again without it where a database doesn't have it yet (apps/desktop/src/main/teamPrBots.ts, apps/site's pr-bot-comment.ts).
-- Apply it before the site that reads it is deployed.
alter table public.pr_bot_reviews add column warned boolean not null default false;

-- Only a pass warns.
alter table public.pr_bot_reviews add constraint pr_bot_reviews_warned_check check (not warned or status = 'passed');

-- Its reviewer writes it with how the review came out, as the status.
grant update (warned) on public.pr_bot_reviews to authenticated;
