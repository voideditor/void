
# Welcome to Void.

<div align="center">
	<img
		src="./brand/void-logo/master/png/void-mark-shadow-2048.png"
	 	alt="Void Welcome"
		width="300"
	 	height="300"
	/>
</div>

Void is the open source AI IDE. Work with swarms, review bots, and manager agents. 

Void lets you sync your team's chats and memories in realtime, and bring any model or host locally.

This repo contains Void's full sourcecode. If you're new, welcome!

- 🧭 [Website](https://voideditor.com)

- 🚀 [Download](https://voideditor.com)

- 💬 [Discord](https://discord.gg/RSNjgaugJs)

## Team project memories and skills

Open **Project settings → Memories → View memories** to see a folder for each teammate.
Each Markdown file contains a memory, its author, the source session and the last update.
Everyone on the team can read these memories. Each account controls its own contributions.
The same repository on a different team has a separate collection.

Use **Project settings → Skills** to add, edit or delete instructions shared with all agents on a
team project. Agents get a list of skills and can use `read_skill` to read one. If a teammate saves a
newer version while you’re editing, Void shows their version and prevents you from overwriting it.

Void refreshes both folders from Supabase and overwrites local edits. The folders live under the app's
data directory in `memories/<account>/<team>/<project>/` and `skills/<account>/<team>/<project>/<name>/SKILL.md`.

### Setting up Supabase

Apply the [project skills migration](supabase/migrations/20261220010000_project_skills.sql) before deploying
skill support. It adds the skills table, access policies and Realtime updates. If you applied earlier migrations
manually, run just this file in the SQL editor or with `psql` to avoid replaying them.

The [skills checks](supabase/tests/project_skills.sql) and [memory checks](supabase/tests/project_memories.sql)
run in transactions that roll back their test rows. The matching desktop tests run in GitHub Actions on every pull
request; to run just them on a pushed branch, use
`gh workflow run e2e.yml --ref <branch> -f checks="skills skills-cloud memory-cloud memory-tools memory-extraction memory-dialog"`.

## Old Void

Void was previously built on VS Code. You can see that past version on [this commit](https://github.com/voideditor/void/tree/legacy), or backed up [here](https://github.com/voideditor/void-legacy). 

The past version also has a few community continuations - see [Void Forks](http://github.com/voideditor/void-forks/).

