# Void's design

One set of pieces for the whole desktop app. Every screen is built from the tokens and components below; a screen that
needs something they don't have adds it here first, then uses it. The tokens are in `apps/desktop/src/renderer/tokens.css`,
the components in `apps/desktop/src/renderer/ui.css` (and, where they share markup, `apps/desktop/src/renderer/ui/`).

## Principles

- **Quiet.** Text and alignment carry the layout, not boxes. A border or a fill marks something you can act on, something
  floating over the page (a menu, a dialog), or a block of content (code, a tool call). Nothing else gets one.
- **One way to do each thing.** A pane's actions are in its bar, at the right. Nothing to show is said the same way in
  every pane. A choice from a list looks like a menu's choices, wherever the list is.
- **On the grid.** Sizes and spaces are multiples of 4 (2 for a nudge). Icons sit on the middle of their words' lowercase
  letters, and everything sits on whole pixels.
- **Few words.** No labels that repeat what's visible, no descriptions nobody needs. Tooltips name icon buttons.
- **A name as dark as what it names.** A heading over rows (a section's, a group's, a table's head) is never lighter than
  what's in them: rows in `--text`, their name in `--text`.
- **No focus rings.**
- **Nothing under a fade.** A scrolling area fades out at an edge with more past it (over its first 24 scrolled); what's
  scrolled to (a section chosen, a row reached by the keyboard) stops clear of it, 24 from the edge (its
  `scroll-padding-block`), never under it. Checks measure it. A chat's messages don't fade: they run sharp to its edges
  (the user's call, Dec 16).
- **Nothing waits to show.** What's made (a chat, a task, an agent, a side chat, a project) shows at once, as it will be:
  its row, its tab, its page. A chat (a task sent, an agent or a side chat added, a task put in the backlog) is whole from
  its first frame, as it'll be saved (`renderer/making.ts`): its title, its tabs and +, its message, its reply started, its input box, while
  its worktree's made; a project, its page with its name, quiet (`.page-loading`) until it's made. A task started moves
  on the Kanban at once. Nothing on a page comes in after it, a frame late or once something's read: checks compare every
  frame. Never a spinner in the sidebar, a busy input box, or a screen that waits.

## Tokens

### Color

Each color is a role, light and dark. Use the role, never a value. Agents' visuals get the same names (`Widget.tsx`), so
they're kept. The app's dark until a theme's picked (Settings: System, Light or Dark).

The grays are cool and neutral, and the accent is the text's own color (black on light, white on dark), so the only
colors on a screen are the ones that mean something: green and red for added and removed, orange for waiting, blue for
new, and GitHub's for pull requests.

| Role | For |
| --- | --- |
| `--bg` | The page: the chat, panes, dialogs |
| `--sidebar` | The sidebar |
| `--input` | What floats over the page (menus, popovers) and fields |
| `--raised` | Something raised on a card (the ship diagram's boxes): on a light page `--input`'s white, on a dark one a step lighter (dark surfaces lift by getting lighter) |
| `--bubble` | Fills in the page: the user's messages, counts, a request's buttons' strip |
| `--hover` | A control or row pointed at |
| `--selected` | The row or tab shown; a menu's highlighted item; a pressed toggle; a button pointed at in a row that is |
| `--border` | Every line and outline |
| `--text` | Text |
| `--muted` | Secondary text: details, descriptions, inactive tabs, icons in rows, empty states |
| `--faint` | Hints: placeholders, keys, timestamps, section labels |
| `--accent`, `--on-accent` | The one primary action on a screen; links; what's checked or on; the outline of a field being typed in |
| `--danger`, `--on-danger` | Deleting; errors |
| `--added`, `--removed` | Lines added and removed; reviews passed and failed |
| `--busy` | Waiting on the user, or a reply going |

Pull requests (`--pr-*`, `--banner-*`), files' icons (`--seti-*`) and code (`--tok-*`) keep their own colors: GitHub's,
VS Code's and GitHub's. PR Reviewers (`--bot-red`, `--bot-orange`, `--bot-yellow`, `--bot-green`, `--bot-teal`, `--bot-blue`,
`--bot-purple`, `--bot-pink`) have the color their makers pick, one bot to a color in a project: on their badges and the
tag their comments start with (their robot's `--muted`, as every icon's: Bot icon).

### Type

The system font, `--ui-font`; code in `--font-mono`. Seven sizes, each with its line for text that wraps. One line of text
in a row is centered by the row on the page's 1.45, which, with words beside icons lifted 1px, puts its lowercase letters
on the icons' middle; a board's group's heading (Needs you, Working: capitals the eye goes by) isn't lifted, its
capitals on its caret's and icon's middle, its count on its name's baseline.

| Size | Px / line | For |
| --- | --- | --- |
| `--text-xs` | 11 / 16 | Counts, lines added and removed (never a heading or label) |
| `--text-sm` | 12 / 16 | Secondary lines: paths, details, tooltips, keys, code in the UI |
| `--text-md` | 13 / 20 | Everything else: rows, menus, buttons, fields, settings |
| `--text-lg` | 14 / 22 | Reading: messages and the input box |
| `--text-xl` | 15 / 22 | Titles: a dialog's, Settings', a pull request's; a message's second heading |
| `--text-2xl` | 18 / 26 | A message's first heading; the Welcome screen's words |
| `--text-display` | 56 / 60 | The Welcome screen's title, tracked in (`--tracking-display`) |

Weights: 400 (a section label's too, at its words' own size: never a smaller, heavier label); `--weight-medium` (500)
for a bar's title, a primary or danger button; `--weight-bold`
(600) for titles and headings; `--weight-light` (340) for the Welcome screen's title.

### Corners

| Radius | Px | For |
| --- | --- | --- |
| `--radius-xs` | 4 | Inside something rounded: a menu's items, a tab's ×, a button in a row, inline code |
| `--radius-sm` | 6 | Controls and rows: buttons, fields, pills, list items, tooltips |
| `--radius-md` | 8 | Blocks and what floats: menus, tool calls, code, notes |
| `--radius-lg` | 12 | Dialogs, the input box, the user's messages |
| `--radius-full` | round | Counts, dots, a pull request's state |

### Heights

| Height | Px | For |
| --- | --- | --- |
| `--bar` | 32 (and its 1px line) | The bars across the top of the chat and each pane |
| `--tab-bar` | 28 (and its 1px line) | Tabs inside a pane: a pull request's, Changes' history, open files |
| `--control-lg` | 32 | A dialog's buttons, Send, the New tab's choices, Settings' list items |
| `--control-md` | 28 | Buttons, fields, pills, icon buttons, list items, menu items |
| `--control-sm` | 24 | Small buttons and icon buttons: in a row, in a note, a pane's actions beside a list |
| `--control-xs` | 20 | A tag: the Auto modes' tab on the input box |

Icons are lucide's, their lines 1.75 wide (`LucideProvider`, in `main.tsx`): 16 in bars and icon buttons, 14 in rows,
menus and buttons with words, 12 for a × or a chevron. A setting's row is 36.

### Space

Content in a pane is inset `--inset` (16); a row's words are `--inset-row` (8) in from its edge, so a list's words line
up with a bar's title. A chat's messages and input box are 32 in from its pane's sides; a side chat's, in the column beside
it, `--inset`, as any pane's content. Between buttons with words, 8; icon buttons, 2 to 4; groups of rows, 12; rows in a list, 2.

### Elevation

`--shadow-sm` for something dragged, `--shadow-md` for menus (but the model menu and its effort submenu, outlined only) and
error popups, `--shadow-lg` for dialogs. Anything raised has a 1px `--border` too. A tooltip has none: it sits 6 from what it's on, and a shadow would fall on it and darken it.

## Components

### Button — `.button`

28 tall, `--radius-sm`, 12 in, its icon (14) 6 before its words.

- `.button`: outlined in `--border`; `--hover` when pointed at. The default. A filled one (primary, danger, a pill in
  its own color, the update button), pointed at, has a film of its words' color over it (12%): lighter on a dark fill,
  darker on a light one, so it shows on any.
- `.button.primary`: `--accent`. One on a screen, for what it's for.
- `.button.danger`: `--danger`. Only to confirm deleting.
- `.button.ghost`: no outline, words in `--muted`, pointed at or not (nothing darkens on hover). Actions in a bar, or over a list.
- `.small` (24 tall, 8 in) beside a list or in an error popup; `.large` (32, 14 in) in a dialog or alone under a chat.

Disabled: 40%. One whose tooltip says why is `aria-disabled` instead, so it can
still be pointed at.

### Icon button — `.icon-button`

28 square (`.small`: 24), `--radius-sm`, its icon in `--muted`; `--hover` behind it when pointed at, its icon's color as
it was (pointing at a thing, or its tooltip showing, never darkens it: not a row's ⋯, nor a tab's or a chip's ×). Every ×
shows what's behind it when pointed at: an icon button's, `--hover`; a tab's or a chip's, `--selected`, over the tab's own;
`--selected` while pressed (`.on`) or its menu's open, its icon as it was (clicking never darkens a thing); off (disabled, or aria-disabled when its
tooltip says why), its icon `--faint`, nothing behind it. Named by a tooltip (`Tip`) only where its icon doesn't say what it does: × and a bin don't need one, nor the browser's Back, Forward and Reload, nor a + by tabs. A tooltip in the bar under the title bar (Back's, New agent's, the side panel's) opens under its button, never over the title bar's words.

### Field — `.input`

28 tall, `--radius-sm`, outlined in `--border` on `--input`, 8 in, `--text-md`; its placeholder `--faint`; its outline
`--accent` while it's typed in. Growing to more lines, its padding keeps one line 28 tall. `.large` (32 tall, 10 in) beside
a large button. A list's search (`SearchField`, `.command-search` around a `.command-input`: a provider's and the
plugins', in Settings; a model picker's) is one field everywhere: its outline stays `--border` while it's typed in (it's
what's typed in, on its list), and its × is inside it at its right (a small icon button, 12), as far in from its end as from
its top and bottom (2), what's typed stopping short of it: Cancel where the search closes its list (a provider's), Clear
while something's typed (the plugins'), no tooltip (an × says it). Never the browser's own search ×; no Cancel button
besides.

### Copy field — `CopyField`, `.copy-field`

A value to copy (a team's invite link), as shadcn's input group with a copy button has it: a read-only Field, cut short at
its end, Copy inside it at its right (a small icon button, 14, "Copy" its tooltip), as far in from its end as from its top
and bottom (2), what's shown stopping short of it; over the field, the text cursor. A click on the field or on Copy copies it, nothing picked out (no highlight), Copy a check
then "Copied" (`--text-sm`, 4 apart, 6 in) in `--added` for 1.5s, over the field's end. No Copy button besides.

### Invite people — `InviteDialog`

Invite people… (the team switcher's) opens a dialog, as an alert is (560 wide, centered, on the dimmed app): "Invite people
to" the team's name, "Anyone with the invite link can join.", then the team's settings, every one Settings › Team has
for it (its name, typed over in place by its owners, else Leave; its invite link, a Copy field, and Reset link (`RotateCcw`) for its
owners; its members, Remove by each for its owners), and Done (the focus on it as it opens, so no field has a ring till
it's clicked; Enter, Escape or a click outside closes it). At the buttons' left, on their line, a link (`.link`,
`.alert-aside`): New team, which closes it and shows Settings › Team as far down as its New team.

### Labeled field — `.field`

A field asked for in a dialog, where its name needs saying: its name (500) over it, a word on what it's for under that
(`.field-about`, `--text-sm` in `--muted`), the field (`.input`) last, 4 apart; "(optional)" after the name in `--faint`
(`.field-optional`) where it can be left empty. A key is typed into a password field.

### Code — `.code`

A command or a value shown as it is, to be read before it's run: `--font-mono` `--text-sm` on `--bubble`, `--radius-sm`, 6 by
8 in, wrapped anywhere, its words selectable.

### Logo — `.logo`

A picture in an icon's place, as a plugin's own logo is in its row: 16 square, `--radius-xs`, 8 before its words; where
there's none, lucide's `Blocks` (14, `--muted`) in its square, so every row's words start in one place. A curated plugin's
logo is bundled (Simple Icons', `plugins/logos.ts`): its mark 14 in its square, in its brand's color, or in `--text` where
that's near black (`.logo-mono`; it would vanish on dark).

Every logo (a plugin's, a provider's, an agent's) is on dark as its brand shows it there: most, its mark in the text's
color; where that would read as its negative or fade, its brand's own version for dark (`.logo-dark`, in the dark theme in
its light one's place, `.logo-light`: `ui/logo.ts`'s `themed`), from its kit or site (`assets/logos/`) or drawn as its brand
draws it, never the light one inverted or recolored: Hermes's girl on a disc, as Nous Research's seal for dark; Hugging
Face's monochrome logo; Notion's block, Postman's astronaut, Zapier's wordmark and Datadog's Bits, white; Atlassian's blue
for dark; Exa's logomark, white. Its ink on a paper of its own (Hermes's disc, Notion's block) is the page's color
(`.logo-ink`). A server's icon from the registry: its own for dark, where its icons have one.

### Option — `.option`

A choice with a checkbox before its words (bringing other apps' servers over): its name, and under it a detail
(`.option-detail`, `--text-sm` in `--muted`, wrapped), 4 by 8 in, the checkbox on the name's middle; `--hover` when
pointed at, and clicking anywhere on it toggles it.

### Switch — `.switch`

Something on or off, changed where it is (Share analytics): Radix's Switch, 32 by 18, `--radius-full`, in `--selected`,
its thumb a white circle 14 across, 2 in from its left; on, `--accent`, its thumb `--on-accent` at its right, sliding there
in 0.15s. In a setting's row it's at the row's right (`.setting-switch`, the whole row its label).

### Segmented — `Segmented`, `.segmented`

One of a few, each an icon, picked where it is (New worktree mode: Void CoW, `Rocket`, and Git default, `GitBranch`),
one always picked (the one picked, clicked, stays so): Radix's ToggleGroup, as tall as a pill, each 24 square,
`--radius-xs`, in `--muted`, `--hover` pointed at; the one picked on `--selected`, in `--text`; each one's tooltip its name.
One that can't be picked yet is disabled (40%), its tooltip saying so ("Coming soon"). With its words (`words`: the ship
menu's kinds), each its icon and then its name, as wide as they are, 8 in on each side, 6 between, and no tooltip.

### Schedule — `ScheduleFields`, `SchedulePill`, `.schedule`

When a recurring task's asked again, as a calendar's repeat is (RFC 5545's RRULE, which Google's, Apple's and Outlook's
calendars all use: how often, every how many, then when in it), in a menu (a task's Repeats) or the task box's pill for it
(its words, `scheduleText`: "Every 15 minutes", "Every hour at 15 minutes past" (on the hour: "on the hour"; never ":15",
which reads as a time with its hour cut off), "Every 2 hours at 15 minutes past", "Every day at 9:15 AM", "Every 3 days at
9:15 AM", "Weekdays at 9:15 AM", "Mon, Wed at 9:15 AM", "Every Monday at 9:15 AM", "Every 2 weeks on Mon, Wed at 9:15 AM",
"Every month on the 1st at 9:15 AM"), 376 wide, its kinds as tabs down its left as Settings has them: Never (in Repeats
only), Minutes, Hourly, Daily, Weekly, Monthly, each a row 96 wide (`--control-md` tall, its words at its left, `--text`;
pointed at `--hover`, picked `--selected`), its key at its right as a menu entry's (`--faint`, Keys: Never 0, then 1 to 5),
which picks it, pressed anywhere in it but a field, or in the menu it's in with its entry focused. 4 past them (as far as
the menu's edge is before them), a line, then the picked one's fields, a line each, its word in
a column of its own so the fields line up: Every [2] hours (a number's field 40 wide: typed, or ↑ ↓ one on, held at its
ends; minutes 1 to 59, 15 at first; hours to 23; days to 31; weeks to 52; months to 12; 1 at first, a kind picked again
starting there, as every 2 hours isn't every 2 days); hourly, At [23] minutes past (↑ ↓ round the hour); weekly, On and the
week's days, round (28 across, each its letter, its name its label, the week starting where this computer's does; one at
least on); monthly, On day [15] (a shorter month: its last day); daily, weekly and monthly, At a time of day (the system's
field, its clock button gone: typed, or ↑ ↓ on its hour, minute and AM/PM). Each field's kept as another kind's picked and
back: hourly to daily keeps the minute, daily to weekly the time, weekly to daily and back the days. Under them, on a
task's, "Next: Today at 3:15 PM" (Tomorrow, the day's short name within a week, else its date, "Jan 15"), `--muted`. As
tall as its tabs whatever's picked, so nothing moves. Every so many minutes counts from the minute it was set; the rest
from the first of its times after it was set (every 2 weeks on Monday and Friday: this week's Friday, then the Monday and
Friday two weeks on). In Repeats, what's picked is held till Save (`ScheduleDraft`: at the fields' bottom right, a small
primary button, a menu entry, so it closes the menu; there only once something's changed), so its row moves only once the menu's
gone (Moved rows); Escape leaves it as it was. A task that doesn't repeat opens on Daily picked, as if it had just been clicked
(its fields at now's time, when it's next asked, and Save), never an empty panel. In the task box's pill each change is made at once (nothing moves). What's
typed or picked in it stays in it (its menu takes no keys from it but Escape). It's this computer's clock (a change of
the clocks too); a time that's passed today is tomorrow's.

### Moved rows — `watchMove`, `--flash`

A task's row moved by what was picked in its menu (Status, Priority, Repeats' Save) is shown where it went: the view
goes to it at once if it's out of view (no smooth scroll), and a film of `--flash` (a little darker than `--selected`)
over it holds a moment and fades away over 1.4 s, ease-out, as Apple's lists show a moved item. One that stays put
doesn't flash; one moved again as its change is saved flashes again where it went.

### Ship button — `ShipButton`, `ShipMenu`, `ShipDiagram`, `.ship-button`

What's done with a task's work, centered over its input box, floating 8 over the top
of all that's over it (its pinned plan, what's running, messages waiting), never on them, as Resume is (Resume, while it's
there, floats over it, 8 over its tag: the turn isn't over, so it stays on the box); never over the board's box, a worktree
picked in it or not: round (`--radius-full`),
`--control-md` tall, on `--banner-create` in `--on-banner`, 500, a shadow under it.
In a chat, while its agents work (any of them replying, with a subagent going, or stopped mid-turn on your approval), or
with nothing next, it doesn't float: its turn over (a reply ended, stopped, or ended asking you something: a question or a
spec item waiting on you ends a turn too) and its next step yours to click, it pops up, the green button over the box again
(`shared/kanban.ts` atWork, the same wait the steps taken by themselves have). The button sits on what's
under it (the input box, or what's over the box) as its tab, quiet, a tag rather than a button (20 high, `--control-xs`;
its words `--text-sm` in `--muted`, its icon and arrow 12, its arrow 24 wide), in the box's own color (`--input`), as an
editor's tab sits on its page: dropped the 8 onto its top edge and 1 over its line, its bottom corners square, flaring out
into the edge on both sides (a concave quarter circle each, 7 across, in its color), with the box's own outline (1 of
`--border`) round its top and sides and on round each flare into the box's top line, so box and tag are one shape with
nothing between them, and no shadow of its own; its stars kept inside its outline. Between a
mode you click and one of these, once (never as it's first shown; none with reduced motion), it moves like jelly: it falls
onto the box and squashes flat as it lands, the flares spilling out past their size and settling (0.62s); or it stretches
up, the flares drawn back in, and springs off to float (0.58s), its size, words, corners, colors and shadow easing between
button and tag (0.3s), its outline too. Only those repaint as it moves; the rest is the compositor's. Auto-push or Auto-merge picked, once,
three shooting stars cross its tag behind its words (each a thin line with a small head, `--auto-meteor`, the words'
color: black on a light page, white on a dark one; each its own size, a head 1.5 to 2 across, at most 80% strong), a third
of a second apart at their own heights and slants, each across it all, quickening as a real one does (0.8s), as seven still
stars (small round points no two alike, 1 to 2.25 across, each as bright as its own, 50 to 80%, in the same color, a faint
glow round each, clear of its words' middle) each fade in and out once at its own moment (0.8 to 1s); then they're all
gone, nothing left running. Else nothing moves, all
CSS (no canvas, no timer): its icon and words, then
its arrow (`ChevronDown`, 14, stroke 2.5, 30 wide) after a line of its words' color at 55%, so the arrow reads as a
button of its own; each half a film of its words' color over it pointed at, or its menu open. Its words' half is as wide
as its words: another mode picked, it grows or shrinks to fit them, and its menu, open, stays where it opened (its arrow
moving under it). Till
its menu's first opened (ever: kept in `ship.json`), a dot at the arrow's top right (`--dot`, `--unread`, ringed 2 in
`--bg`). Its icon: a push (`ArrowUp`, a plain up arrow) for Push's, a pull request (`GitPullRequestArrow`) for one's, the merge
(`GitMerge`) on Merge PR. It's never gone from a task's chat in a repository, on every tab: with nothing to ship (no lines
not committed, no commits of its own, no pull request open), on a tab with no work of its own (a reviewer's, an agent's
whose worktree isn't made yet: `ShipTag`), or on a task not started (Backlog's), it's the mode's tag on the box, its icon the
kind's, its tooltip what the mode does ("Pushes if reviews pass"), its menu there all the same. As it's first shown, its
work still being read, its tag too; read, it's drawn as it is, not moved to (it doesn't spring off as the app opens). Under
another agent's chat (no input box to sit on), its tag floats, in the box's colors, outlined.

Its modes, one picked, kept (this Mac's, `ship.json`): before one's picked, the pull request's Manual for someone whose
GitHub account has ever opened a pull request (GitHub asked once a run of the app, through the GitHub CLI), else Push's
Manual, that too where it can't be told. Each kind's first is called Manual: by your click, but the pull request's reviews,
which run by themselves once its PR is open (a PR open is reviewed, always).

| Mode | Its menu says | Steps | Yours |
| --- | --- | --- | --- |
| Manual (push) | Reviews and pushes when you click | Build, Review, Push | Review, then Push |
| Auto-review | Reviews by itself and pushes when you click | Build, Review, Push | Push |
| Auto-push | Pushes if reviews pass | Build, Review, Push | none |
| Manual (pull request) | Opens a PR and merges when you click | Build, PR, Review, Merge | PR, then Merge |
| Auto-PR | Opens a PR by itself and merges when you click | Build, PR, Review, Merge | Merge |
| Auto-merge | Opens a PR and merges it if reviews pass | Build, PR, Review, Merge | none |

Its words: popped up, its next step's, which it takes clicked (Review, its `Search` icon, Skip beside it; Push; Create PR;
Merge PR); on the box, the mode's name, never clicked (no pointing hand, a click does nothing), its tooltip what its agents
are doing at a step asked ("Reviewing" while a round of its reviewers goes, "Reviews when agents finish" for a Review
clicked as they work, "Pushing", "Opening a PR", "Merging"), else what the mode does ("Reviews and pushes when you
click", "Pushes if reviews pass"…), as every tooltip, with no comma, colon or apostrophe. Its next step, from its work (shared/ship.ts `nextStep`): pushing, Review, then Push,
with lines not committed or commits not pushed (in Push's modes a branch's changes count from its last push, on origin:
its tab's lines, its Changes and what its reviewers are given, so a push leaves none); a pull request, Create PR with none open, then Review, then Merge PR once
it's open; Review where it's not been done (a round over) or skipped for its work as it is (its commit and its lines not
committed), and where there's someone to ask (its project's reviewers that review here, or its own reviewer agents; those of
its pull request once it's open): else straight on. The steps a mode leaves to you are yours to click (Push's Manual:
all of them; the pull request's, PR and Merge); the rest it takes by itself once its agents' turn is over (and as it's shown idle with them, once for that
work, mode and settings: a mode or a setting changed asks again). Review is a round of all its reviewers (Shipping, below),
clicked or by itself; Push, Create PR and Merge are asked of its Swarm Manager as your click would. A step asked at a commit,
by itself or by your click, and not taken (its swarm didn't) is yours then: it pops up, and nothing's asked again at that
commit. So too a step that goes no further by itself: Review once its mode has had its rounds (it pops up, Review; clicked,
one more round), and Push or Merge where its reviews failed and the mode waits for them to pass (Push anyway, Merge anyway
off): it pops up, its tooltip who failed it (one or two by name, "Code quality and Reviewer 2 failed"; more, "3 reviewers
failed"), as a popped Push or Merge's is
wherever the last round failed the work as it is. Skip, beside Review: Review skipped for the work as it is (its next step,
the one after, taken by itself where the mode takes it: new work has its Review again), and the Swarm Manager told so.
On an agent's tab, the step by hand for its branch, the agent's name after
its words ("Push (Agent 1)", "Create PR (Agent 1)"); its tag, the mode's name alone, as on every tab. Clicked, it asks the tab's agent in its chat, as you'd ask it: Push
this branch (the Push skill attached; no GitHub needed: its remote may be anywhere), Create a PR into main (Create PR's;
the branch its project's Merge into says), Merge PR #7
(Merge PR's), the Swarm Manager's with agents' branches merging them into its own first ("Merge all the changes from the
agents' branches into this branch, then push it"); GitHub connected first for a pull request's (Connect GitHub).

Its arrow opens its menu over the button, 6 up, its left edge the arrow's (moved left only as far as it must, to fit), so
the eye stays where the button is (the user's call: left aligned with its arrow, not its right edge): two boxes, each a menu's, 6 apart, their tops level: the list as tall as the card's
diagram part (its foot on the card's Settings line, its toggle level with the diagram's first box, the card's room over its
diagram the list's own 4), Settings below it (open, the card reaches down further, over the button, as far as its rows,
its top staying where it is). At the list's top, a toggle
(Segmented, with its words): Push (`ArrowUp`) or Pull Request (`GitPullRequestArrow`), its first icon over the rows', on
the picked mode's kind as it opens (← and → too); under it that kind's three modes, no heading over them, each from by
your click to all by itself (Manual, Auto-review, Auto-push; Manual, Auto-PR, Auto-merge), each its icon, its name and
under it what it does on one line, in `--muted`, its key at its right (1 to 3, Keys),
right under the toggle (13 under it, so the list's foot meets Settings' line), one under another with nothing between them;
the one
picked with a check (`Check`, `--muted`) in its key's place (none, the other kind shown), a key and a check the same room.
The list is one width for both kinds (380, as wide as the longest of their six, Auto-PR's), nothing unseen holding it
open: switching kinds moves nothing, not the list, not the card beside it. The card, out of the menu, shows the picked mode's, or with the other kind shown, the
mode at its place there (Auto-push's is Auto-merge). One
background in the list, on the mode the card shows (pointed at, or else the one picked), kept as the pointer goes on to the
card. Clicked, or its key pressed (the card's
switch focused too), it's picked and the menu shuts. Beside them, the card of
the one pointed at (the last one, as the pointer crosses to it; out of the menu, the one picked's): its diagram, and under it
Settings. The diagram (216 by 190, every mode's the same size): square boxes (96 by 28, `--radius-xs`, outlined in a line
darker than `--border`, raised on the card: `--raised`, its own white on a light page, a step lighter than the card on a dark
one, as dark surfaces lift by getting lighter) with only a step's name in them, down a column, an arrow from each to the next (`--faint`), every arrow
as long as the rest in every mode, 26 between boxes (as little as lets the loop fork from the arrow out of Review, 6 under it,
with its words under that, 2 clear of the loop and the box under them): four steps fill it, three sit in its middle. In
`--text-sm`: "you click", in `--added` (500), its words alone as "pass" and "fail" are, at the
right of each box that waits for your click, level with it, so it's the same to every box; halfway down the arrow out of
Review, at its right, loop or not (the loop turns off to the left, clear of it), "pass", or "still fails" (Push anyway,
Merge anyway on), before a last step taken by itself (Auto-PR's "pass" comes and goes with its loop). With Fix
failures on (off at first), a small loop, its corners rounded: out of the middle of Review's bottom, the point the arrow on
to the last step leaves from (the two fork there), round to the left, up the column's left and back into Build (past PR,
where there's one: what fails is built again), "fail" at its left. No dashed lines. Another mode
pointed at, or a setting changed, it changes in place, in 0.3s: a box two modes share slides, one only one has fades, an
arrow bends where it now goes. Under it, past a line the card's width, at the card's bottom, its words level with the last
mode's description beside them (the same size and shade), Settings (`--muted`, after the app's gear, `Settings` 14, as
the sidebar's Settings has it; a row as a menu's item, `--hover` pointed at, `ChevronDown` at its right in `--muted` as
its words and every chevron are, turned up while open): open each time the menu opens, its switches under it, the card reaching down past the list's foot (over the button,
the list sat 6 over it as if there were no Settings) as far as the mode's rows; clicked, shut (or open again) at once, the
menu's top, the list and the diagram staying where they are, only how far the card reaches changing, and it stays open or shut for every mode till it's clicked again. No words touch an arrow. Only the diagram
eases: the switches, Settings and all else in the menu change at once. Its switches, each a row as a menu's item (the
whole row its label, `--hover` pointed at): on the four that go by themselves, Fix failures (off at first), the loop;
right under it, there only while Fix failures is on (the loop it counts), Max loops (how many rounds of fixes at most, 3 at
first, 1 to 9: its number between a small − and +, `Minus`, `Plus`, the pointing hand over them, its row lit pointed at as
a switch's is; kept while it's away; never off: at either end a click leaves it there); then, on the two that take their
last step themselves, Push anyway (Merge anyway), the last arrow's words. A mode you click (each kind's Manual) has none: a fix loop is for a run that goes on by
itself. Settings is there on every mode and opens and shuts on every one (nothing in it is ever off, dimmed or shown a
not-allowed cursor); a row a mode can never use isn't there (Push's
and the pull request's Manual's, all; Auto-PR's Merge anyway), so Settings open is as tall as its rows. Each switch has one part of the
diagram, and changes nothing else: pointed at, nothing in the diagram changes; clicked, it's kept at once and its part
changes there (Fix failures, the loop and its "fail" coming or going; Push anyway, the words the other way, "still fails" or
"pass"). A row whose setting isn't as it first was has its own reset, there only then: a small icon button as every one is
(`RotateCcw` 12, `--hover` and the pointing hand pointed at, its tooltip "Reset to default") just before the row's control,
so the control never moves as it comes and goes; clicked, that setting's as it first was, and it goes.

### Pill — `.pill`


A picker's button where there's no room for a field (the model, the effort, a worktree, a chat's mode): 28 tall, `--radius-sm`, its
icon and words in `--muted`, pointed at, open or not (clicking never darkens them), its chevron in its middle as its icon is
(never sat on its words' baseline); `--hover` when pointed at or open. Its
list is a select's (`Picker`), or, where one of its entries leads to more (the project picker's New project), a menu's
(`PillMenu`): the same, 6 under it, at least as wide, the one picked by its background, the focus back on it once one's picked
(a key typed then picks nothing: it goes to the chat's input box, as one typed on any button does). One
only to read (`.static`: the task box's You, Just me, a task's maker) is pointed at the same, with no text cursor and
nothing to select. A × in one (Just me's), as anywhere (a file chip's, a pending comment's, an error's, a search's, a
setting's, a dialog's), shows only while what it removes or closes is pointed at, as a tab's does, its room kept.

### Bar — `.bar`

32 tall over its 1px `--border`. A page's top bar is its title bar: its crumbs (Project › title), where it has a project,
then its title (`.bar-title`, 500) and a detail (`.bar-detail`, `--muted`) at the left; nothing else to click, and it
moves the window. What's clicked goes in a bar under it, the same: the page's tabs at the left, its actions (`.bar-actions`: icon buttons and ghost buttons, 4
apart) at the right; over a chat, the column beside it has its tabs in that row too, under the title bar, which spans
both. A page with nothing to click has its title bar alone (the Kanban, Plugins). Where nothing's in a bar, it moves the
window.

### Project › title — `.crumb`

A page has no Back button (tried Dec 16, the user's call: its crumbs go back instead; tag checkpoint-before-crumbs is the
last version with it). A page opened from All projects (All projects the last board shown) has its title bar start with
All projects (`.crumb`, to All projects as it was left) and a chevron; only then, never on a page opened from its own
board. Then its project's name (`.crumb`) just as its board's title bar has it, in the same
place, the same size and color (as Linear has a project's name over an issue), a rounded `--hover` behind it when pointed
at, as it's clicked; then a chevron (`ChevronRight`, 14, `--faint`), then its title, cut short with an ellipsis before
the project's name is. At the title bar's right, a task's facts, as its row on the board has them (`TaskFacts`): its
priority (a pill, its icon and name; with none, "No priority" and its icon, as every priority's: its menu changes it, as its row's does) and who made it (a pill
only to read: their Avatar and name), each pointed at as any pill is. No status there: it can't be changed. Over its input box, centered, the tab shown's Ship button (Ship button),
always: nothing in its header for it (Submit review is its PR tab's, Merge branches its row's ⋯). A spec stopped with work
left has Resume there, over it (the button on the box as its tag the while), as has a reply that ran out of steps, in chat mode too (500 of them: a guard against one looping, not
a limit to work within; Claude Code's and Codex's turns have none), which goes on with it from where it stopped; at that
reply's end, a quiet line as a call's says so (`CirclePause`, "Ran out of steps"). ⌘← (wherever the keys aren't a field's: nothing focused, a button, a row, a chat's box with nothing in it; ⌘W too, on a
tab with no ×) goes back to where the page was
opened from: one a link on another page opened (a bot's run, its task's page), that page, on the tab it had, and from it
on back as that page goes (tabs picked meanwhile change nothing; one gone since is passed over); one a board opened, the
board: All projects if it was opened there, else its own. A board shown starts the way back again. The project's name, or its row in the sidebar,
goes to its own board. ⌘← and ⌘→ in a field with words in it are the field's (to the line's start or end), and a menu's, a
dialog's or a list's are their own (`backKeys.ts`). ⌘← keeps the page it left: ⌘→, wherever ⌘← goes back, goes forward
to it again, till another page or board is shown (as a browser's forward). The tab bar under it starts with the page's tabs, 2 in from its left (as far
as from its top and bottom), then +, each 2 apart.

A page opened from a list in a pane (one of the Background tab's) has a bar of its own atop it (`.sub-bar`), a pane's (32):
Back at its very left (`.bar-back`, "Back to Running"), then the list's name as a crumb (`.crumb`, as a project's is: to the
list), the chevron, and its title, as a page's are.

### Just me — `.task-share`

Every task in a project on GitHub (its folder's origin there: the only ones sync sends) is shared with the team, unless
it's made in Just me (not "incognito" or "private": nothing's deleted or kept from anything, it's only not shared):
every board's ⋯ has Just me (a project's, No project's, All projects'; picked out while it's on), its own, for the next
task sent from it: sending it turns Just me off again. While its board shows in Just me, the whole window is violet
(`.app.incognito`: the page, the sidebar a shade deeper, the lines, the input box, hover and picked rows all of that hue,
nothing plain white or black) and the task box says it (its Just me pill); nothing at the board's top does. Each task's
row says who sees it, quietly, after its title (`.task-share`, 14 wide, `--faint`): the team (`Users`, "Shared with
team"), or just them (`User`, "Just me"). A task that's never shared, in a project not on GitHub (No project's too), says
nothing, and its board's filters count it as only yours.

### Tabs — `.tab`, `.tab-bar`

Words in `--text` (an icon by them `--muted`), as a row's are, shown or not, pointed at or not: nothing darkens or gets
bolder. As rows have it, `--hover` behind one pointed at and `--selected` behind the one shown (`--radius-sm`, 28 tall in
a bar, 24 in a pane's `.tab-bar`), no line under it; dragged, on `--bg`. Tabs are 2 apart, the first 2 in from the
bar's left (a side column's, 4); more than fit scroll sideways in their bar (the page never scrolls for them), out to
its edges: scrolled, they run right to the bar's edge (or to the buttons after them), never cut off short of it over a
strip of the bar, the insets inside what scrolls. Their scrollbar VS Code's (the list's own hidden): a thumb 3 high,
`--scrollbar`, floating over the bar's bottom edge, taking no room, fading in quickly as they're pointed at or scrolled,
and out as soon as the pointer leaves them (scrolled while not pointed at, a moment after); a wheel turned up or down scrolls them sideways. The tab shown is kept in sight, whole (its × and its lines too),
with a generous 64 of what's before it and 32 of what's after (the + after the last) in sight with it: picked, or as the
bar narrows (the column beside the chat opening as it's clicked), it's scrolled no further than that needs, at once, only
its bar scrolling. The tabs' bar is as wide as its tabs and their +, no wider (narrowing, as more than fit, to scroll). Its ×
shows only while it's pointed at or has the focus, its room kept meanwhile so nothing moves, little room round it (4 from
the tab's words, 4 from its edge), a tab's lines in that room: a tab's never wider or narrower for them. Each tab (and its ×) shows the pointing hand; the bar behind
them, the arrow. A tab that closes has its × (18 square) at its right, 4 in from its edge, nothing behind it, pointed at or
not (a main tab with lines, over them, in their slot). A count after a tab's words is a `.count`. A header tab's words are as wide as they are rounded up to a
whole pixel, so whatever follows the tabs (a task's +) sits on whole pixels, whatever the tabs say.

### List item — `.list-item`

Every list's rows are these, as the sidebar's (`.row`) and a menu's are: 28 tall (`.large` 32),
`--radius-sm`, its words 8 in, an icon (14, `--muted`) 8 before them, a detail after them (`.list-detail`, `--text-sm`
in `--muted`), when at its right end (`.list-time`, `--text-sm` in `--faint`), buttons at its right (`.icon-button.small`). `--hover` when pointed at, unless it's disabled (it has
nothing to open); `--selected` when it's the one shown. Rows in a list are 2 apart. The sidebar's rows touch instead: each
6 taller (34), its background 3 in from its top and bottom, so they seem 6 apart with no space between them that's no row's.

### Card — `.list-item.card`

A list item standing on its own (the Background tab's): outlined (1px `--border`), `--radius-md`, 36 tall, its words 8 in, as a
list item's are; cards 6 apart; `--hover` when pointed at. Its small buttons at its right, as far in as from its top and bottom
(5, its line's 1 and 4).

### Hover buttons — `.row-buttons`, `.row-button`

A row's ⋯ (and the other small buttons at its end: a changed file's Edit file, a plugin's Retry, Projects' +): 24 square, shown on
hover (and while its menu is open), their space kept while hidden. The last one is as far in from the row's end as from
the top and bottom of the row's background: (its height − 24) / 2, so 4 in a sidebar row's (32: Projects' + too), 5 in a
Kanban task's (34), 2 in a changed file's header (28) and 4 in a plugin's (32). An icon alone at a row's end (the team
switcher's chevron) is placed by the same rule, its middle on the ⋯' column. Each shows the pointing hand (a project's
arrow too), as every button on a row that's clicked itself does: its click is its own, not the row's.

### Avatar — `Avatar`, `.avatar`

A person, where it says who (a board task's maker, its name its tooltip; a face in a facepile): their initials, one or two (`--text-2xs`
600, in white), on a circle 20 across in a soft color picked by their name (`hsl(hue 45% 55%)`), so the same name always
has the same one. Everyone, where a person could be picked and none is (the board's who-made-them filter): E on
`--added`, green, never anyone's color.

### Provider icon — `ProviderIcon`, `.provider-icon`

A model's provider (the model menu's filter): its logo (Lobe Icons; GitLab's, Simple Icons'), 14 square, in the color of
what it's in, by its ID (models.dev's providers', the coding agents', Hermes's NousResearch) or the start of it, its
`<title>` taken off, its brand's own for dark where it has one (Hermes's, Hugging Face's: Logo); one with none known (Pi's is
another Pi's), its name's first letter (`--text-xs` 500) on a square of `--bubble`, `--radius-xs`.

### Bot icon — `BotIcon`, `.bot-icon`

A PR reviewer (a bot), wherever its name is: lucide's `Bot` (14; 13 on a tab, as its icons are) before it, in `--muted`,
as every icon beside words is (never its own color: nothing tells it from the icons around it), as far before its words as
an icon in that place is: its row on the board (where a task's status is), its
page's title (after the crumb's chevron, 6 before its name), a run's row (after its verdict), its card and page in the
Background tab, its project's Reviewers. Only a bot has the robot (and the board's
Bots heading): an agent, a chat's or a background one, has `Sparkles` (in `--muted`), and a plugin's tool (or any the app
doesn't know) `Blocks`, as a plugin with no logo has.

### Task row — `.task-row`

A task on its project's board, as Linear has one and Claude's list: a row 36 tall at least (`--text-md`), as wide as its
group's heading, every row's columns the same, 10 apart, each cell in its own column on the one line. First its dot, under
its heading's icon (a box as wide as a row button, its center where the heading's icon's is), only while there's something
to see (`ActivityDot`, `--dot`, 8 across, Claude's): its agents at work, gray, the void's static; asking you, `--busy` (it
wins over at work); done since you last looked, `--unread`; none once you've seen it. Never its group's icon: that's its
heading's alone. Pointed at (or its menu open), its ⋯ is at the row's right end, over its time (its time hidden the
while), its menu from its right edge (Hover buttons): no room
of its own. Then its title, where its heading's name is, taking the room, and the room of every cell after it with nothing in it
(no history, no lines, no priority…), up to the first that shows something: only what shows cuts it short, never an empty
cell. A task not started (Backlog, Todo) has Run right after its title while it's pointed at (`Play`, 14; its tooltip
"Run"; no room kept for it else), which starts it: it goes to In progress (one started before and moved back, to In
progress again, as it was). Nothing else after its title (no tags: no pull request's number, no "Every day"), but on
every project's board its project's name, plain (`--text-sm`, `--faint`), at its title column's right end so every row's
line up there (such a title keeps to its own column). Then, as far right as the rest lets them, its history (92, from its left edge), once it has
one: See history, a row button with its words (`--text-sm`, `--muted`, pointed at or not: nothing darkens), its newest's
icon (after a push, lucide's `History`, a clock's, not the green button's `ArrowUp`, which would read as a button that
pushes; a pull request's in its color, `PullRequestIcon`: open `--pr-open`, merged `--pr-merged`, closed `--pr-closed`, draft
`--muted`). It opens a menu, lined up with its right edge, of every pull request of its branches and, while they have
none, every push of theirs from this computer (their remote branch's log: "Pushed", `ArrowUp` before it, opening its Changes beside
its chat; once it has a pull request, open or merged, those alone: its pushes say no more); its pull requests (its branch's, its earlier branches' once it went on past a merged one, its agents': `#N` and its title, each once,
when it was merged, else opened; picked, it opens beside the task's chat, its page opened, its PR tab beside, named "PR 12":
no #, as no other tab's name has one), newest first, how long ago at their right; a teammate's task's pull request opens on
GitHub. Then its lines, each
worktree's as its tab counts them (its branch's since it left its base, committed or not; merged, what's not committed
since): the Swarm Manager's, or its agents' branches' added up, whichever's more (what an agent's merged into the task's
branch is the Swarm Manager's too, so never counted twice) (56, at its right end: +N −M, `--text-sm`, as every +N −M in the app, `--added`
and `--removed`, its digits tabular; no tooltip, they say what they are). Its priority (24) once it has one (a button, its icon, Priority
icon; clicked, its menu: No priority, Urgent, High, Medium, Low, Linear's keys by them, 0 and 1 to 4, the one it has picked
out); with none, or someone else's task's, nothing there (its right-click menu's Priority sets one). Then who sees it (14:
the team, `Users`, or just them, `User`), right before who made it (20, their Avatar alone, their name its tooltip), and when
it last changed (32, at its right, 12 in from the row's end, `--text-sm` in `--faint`: "now", "5m", "3h", "2d", counted
again every 20 s as time goes, so it never stays "now" with nothing else changing: `useNow`): its chats' last change, its
reviewer agents' only once they've reviewed (one made, or saved to the project, changes nothing of it). Its buttons (Run,
See history, its priority, its ⋯) show the pointing hand and the row the arrow, so a click on one reads apart from a click on
the row, which opens the task. A bot's row (Bots)
has the same columns, empty where it has nothing. Every row is a task of its own: none is ever under another's, nor has a
branch to it. Its background (`--hover`, `--radius-md`) is 1 in from its top and
bottom, the rows touching. In its group, in the order the team dragged them into (each task's rank; a shared one's in the
cloud, the same for everyone), those not dragged yet first, newest first by when each was made (one from the Backlog, when
it was started); a row keeps its place as its task changes (a reply, a question, its status: only its dot, its pull
requests, its +N −M and its time tell), and a priority doesn't move it either. Dragged by its
row (5 along first, so a click still opens it), a copy of its row, as the row is there (in its board, over its scroll: a side
column's fewer columns too), goes along its group with the pointer, lifted over the
rows it passes (lifted, as Material, Atlassian and NN/g draw a dragged item: its own surface, `--input`, white in light,
as a menu's; `--shadow-md` for its lift; no outline and no gray, a hover's at rest), while where it'll land its room's kept
with nothing in it, so only what's dragged shows; nothing under the pointer's pointed at meanwhile (no row's or heading's
background, no row's Start, the held one's neither); let go, it stays there. ⌘-click picks a task (or takes it back), ⇧-click every one from the last picked, in one
group, `--selected` behind them; dragging one of them takes them all, as one: the others picked fold into it, out of the
list till it's let go (so only the rest make way, none of them for each other), and land with it, in their order; its
copy is its row alone, with how many go (a Count where its title's in from). Esc, or a click elsewhere on the board, lets
them go. A click with neither opens the task; right-clicking it, or its ⋯, gives its menu: Priority (its menu, as the
icon's), Status (any to any, as Linear's, its keys 0 to 4: Backlog, Todo, In progress, Done, Archived; no Archived on
one that can't be archived, a chat on its project's own folder, rather than one there and dimmed), Repeats (its schedule,
Schedule), Mark as unread (U; one with something finished to read: its agents' last finish new to you again, its blue dot
back, every chat of its as if never shown; while it's unread, Mark as read; none on one with nothing finished yet), Merge
branches (while its agents' branches have work it hasn't), Open in (the editors installed, then Finder; never the
system's default app), Copy worktree name, then Rename (its name typed in place), then Archive, Delete…; a chat's with no
worktree: Priority, Status, Repeats, Mark as unread, Rename, Delete…. Start makes a backlog task a task of its own, in a new worktree
(in a repository), and its agent starts on it; it's never put in another task's swarm.

A task goes on as long as it's written to. Written to once it's Done, it's not Done any more (back in In progress).
Its pull request merged (its swarm's turn over, as its green button's Merge ends; or written to after one merged by hand),
it goes on at once on a branch of its own off the default branch's newest as origin has it now (0 changes, the repository
as it is) (its name and
the next number: `billing-page-2`), its agents' branches (those with nothing left out of it) off that, so its next pull
request has only what's new (GitHub takes no more commits on a merged one); its earlier branches are kept as its own
(`Worktree.past`), so their pull requests are still its, in See history.

### State icon — `StateIcon`, `.state-icon`

The board's states, each one icon, in one place (stateIcons.tsx), drawn the same wherever it's shown: on its group's
heading, on each row under it, and by its name in a Status menu; 14, in its color. Done's `CircleCheck` (`--added`); In
progress's ring (`Circle`, `--muted`) with a dot in it; Todo's `Circle` (`--muted`); Backlog's `CircleDashed` (`--faint`);
Recurring's cycle (`RotateCw`, `--muted`) with a dot in it; Archived's `Archive` (`--faint`); Bots' robot, our own (one
soft rounded head, a short antenna with a dot on it, two upright eyes, round caps and joins, lucide's weight, drawn as
Claude's icons are), `--muted`. The dot (`--dot`, 6, round, inside its ring) says what a task's agents are doing: at work,
the void's static (faint specks flickering in place on `--faint`, breathing; still when less motion's asked for); one of
them asking you (a question, an approval, a plan), `--busy`; done since you last looked at the task (any of its chats
shown), `--unread`; else `--muted`, as its heading's. A teammate's task has the first two, never the blue: what you've
seen is this computer's.

### Priority icon — `PriorityIcon`, `.priority-icon`

A task's priority as Linear draws it, 14 square, `--muted`: none, three short dashes (only a priority menu's No priority:
a task with none shows nothing); Low, Medium, High, one, two or three
of three rising bars lit (the rest at 0.4); Urgent, a filled rounded square with "!" cut out, in `--busy`.

### Facepile — `.facepile`

People as up to three faces (Avatar), the first on top, each tucked 5 under the one before it with a 2px ring of `--bg`,
then "+N" (`--text-sm`) for the rest: a button, `--hover` when pointed at or open, its menu everyone (Everyone, then each
one, scrolling past 420), the one picked by its background; while none's picked, Everyone's Avatar (E) alone, so it's never
taken for your own face; while one's picked, their face first, the others faded (0.35).

### Past Reviews — `PastReviews`

A task's PR reviewers' runs (its Past Reviews tab), in its chat's place, in a column as its chat's (720 at most, in the
middle, scrolled as it is): newest first, each a list item: its verdict, as a reviewer's tab has it (a magnifier,
`Search`, 14; a check, `SearchCheck`, in `--added` once it passed the commit; a cross, `SearchX`, in `--removed` once it
failed it; turning while it reviews; slashed, `SearchSlash`, once it was canceled for a newer commit), its bot's robot (Bot icon) and name, the commit (its short hash and subject,
`.list-detail`), and when it ran (`.list-time`, as Changes' commits say it: "just now", "5m ago"); rows 2 apart. One clicked
opens its page in the side column's Background tab, as a background agent's does (A run): Background › its bot's robot and name; the
list stays, the row of the run open there picked out (`--selected`); another clicked, its page there instead. No page of its own. Its chat is
read as its row's pointed at, so it shows whole as it's clicked; one not read yet by then is quiet (Page loading) till it
is. A bot's Runs are these rows too, its task's title where its bot is (A bot).

### Page loading — `.page-loading`

A page whose content is on its way, quietly: in its middle, `LoaderCircle` (14, spinning) in `--faint`, shown only once it's
taken 0.4s (most don't), fading in over 0.3s; no words, and nothing else on the page or its tab says it's loading.

### Caret — `Caret`

What folds has a caret (`ui/Caret.tsx`): a chevron 12 wide in `--muted` (every chevron's gray, a folder's icon's and a
tool's too), pointing right while it's folded and down while it's open, turned at once, after its name. In a chat, what
opens (a run of tool calls, a compaction, an agent's report, what a command the user ran from a reply printed; a command's
line, to what it printed, its exit code after it where that isn't 0; task_output's, to its output or report) has the same
chevron before its words, turning down as it opens (a background agent's or background command's line has an arrow there
instead, `ArrowUpRight`, and opens its page in the side column's Background tab: A run; turning while it works; a command's
says Running command, Ran command once it's ended, then a short preview of it in `--font-mono`, cut short), `--hover`
behind its line pointed at (out past its words, which stay where they are), as has a group's heading on the board, at its left. A compaction
whose summary is still being written has none: Compacting, a line as a running tool's is (`LoaderCircle` spinning in its
icon's place), in place of the reply's bare spinner; it becomes Compacted in its place, opening to the summary (an agent's
that gives none, Codex's, the line alone). Claude Code's and Codex's own compactions show the same, as they say them. A reply
at work near its window writes its summary ahead, as it goes on, so it shows nothing until it goes on from it: Compacted, then,
where that summary ends (what's after it was sent as it was), and Compacting only while one not yet done is awaited. One that
ends near it (answered without its tools, say) leaves its summary being written for the next reply, whose Compacted, the same
way, is at its start. A reply stopped shows no Compacting. A spec's
item has its chevron at its very right, pointing down, turning up as it opens; opening shows all its words and its followups (no line of their own), its height growing to
theirs in 0.15s, and closing shrinks it back the same way. Mark as done closes it as it's pressed, its followups with it
(though the agent had marked it done already), as does its turning done.

### Section label — `.section-label`

Over a group of rows, naming it: in the words' own size and weight (`--text-md`, regular), in `--text`, as dark as they
are, 8 in. Never smaller or heavier than what's around it: no 11px 500 label anywhere in the app.

### Divider — `.divider`

A page's part's name, over it (Settings' sections, and only those: a group within one, as the Plugins section's Added,
is named by a section label): a row 36 tall, its words at the left,
`--text-sm` 500 in `--text` (as dark as the rows it names), then 12 after them a line, 1px `--border`, through the row's
middle on to the right. `.divider.middle`, a word between two ways to do something (the Welcome screen's "or"): its word in
`--muted`, in the middle, and from either side to 12 short of it a line.

### Count — `.count`

A number after words (a tab's, a menu choice's tag): 18 tall, `--radius-full`, `--text-xs` in `--muted` on `--bubble`.

### Link — `.link`

Words in `--accent`, underlined in `--faint` 3px under them, the line in their color when pointed at: a reply's links,
the files it names, a search's results. On a button, one that acts in place, without a button's box: the Welcome
screen's Forgot password?, Sign up and Log in. A chat a reply links (`.chat-link`: `[its title](void-desktop://chat/<id>)`, as
a Swarm Manager links its agents), no icon: one of a task's agents named as its tab is, whatever its words (Agent 1,
Reviewer 2…: `tabNameOf`, the names the tabs have, so the two always match, an agent closed too), any other chat by its
words; clicking opens the chat, as its row does. A preview a reply links (A preview: `[its title](void-desktop://chat/<its
agent's chat>/preview/<id>)`) is one link too, a crumb: its agent, named as its tab is (else its chat's title), › (`ChevronRight`,
12, in its words' color, 4 from each) the preview (`AppWindow`, its words), one line under all of it (`.link`'s, where its sits, under the
icon and the chevron too), "Agent 1 › Settings page"; in that agent's chat itself, the preview alone. Clicked, the preview opens
at once in the column of the chat the link's in, where the user stays (no switching to the agent), its tab in front, which loads
its page there (while its server starts again: its address, Reload turning, nothing in it yet); one this computer doesn't have
says so (Error popup, "Couldn’t open the preview").

### Menu — `.menu`

Radix's menus, selects and context menus, and cmdk's lists: on `--input`, outlined, `--radius-md`, `--shadow-md`, 4 in
(the model menu and its Effort levels: no shadow, their outline only). Its items (`.menu-item`) are list items with
`--radius-xs` corners, a key that picks one at the right in `--faint` (in a submenu too), as Keys draws it. Every menu, select and list
alike: the item pointed at (or come to by the keys) on `--hover`; the one picked, or on, on `--selected`, darker, never
a check; and as wide as what's in it, never narrowed to what opened it; taller than the room there is (Radix's available
height), it scrolls inside its border, never past the window's edge. A submenu opens the moment its entry's pointed at, and the entry pointed at is the one lit, always: moving on, the next lights at once (only a pointer heading for an open submenu, its line of travel meeting the submenu's near edge, as Amazon's menus judge it, leaves the entries it crosses dark, 300ms at most, so it gets there; one moving down or up the menu never is, however near the submenu it passes; stopped on an entry, 150ms without a move, it lights it). One from a button lines up with the button's edge
on the side of what it's in the button is at: at its right (a sidebar row's ⋯, a task row's priority and See history,
Projects' +, the board's ⋯ and filter, a task's title bar's priority, the task box's model, permissions, schedule and what
it makes, a task row's ⋯), the button's right edge, the menu opening leftward; at its left (the team
picker, the box's worktree, project and Priority, a setting's picker, a reviewer's When), its left edge. A menu or tooltip comes as near the window's edge as a bar's last button does (6), so
one from that button lines up with it too. Groups are split by `.menu-separator`, and
named, if they need it, by a `.menu-label` (in the items' own size and weight, `--faint`; a menu's
`heading` entry), as the project picker's Suggested is. An item whose name doesn't say what it does has a tooltip
while it's pointed at, all of the item pointed at for it (Picker's `tip`, `.menu-item-tip`), as Makes' do: beside the
menu, 6 from its edge, at its right where there's room, else at its left, level with the item; Escape shuts the menu
with one showing as without. An item can lead to more in the menu's own place (its entries
change, it stays open), as Existing GitHub Repo does, or beside it (a submenu, a `ChevronRight` at its right), as New
project does in a menu of other things. A submenu opens at its menu's right, where there's room in the window, else at
its left. On a chat's page with the browser beside it (a view drawn over the page, which would hide them), a menu and a
tooltip stay in the chat's pane instead. One that removes or deletes (Remove…, Delete…) is in `--danger`. A list
searched (the models) fades only at its end, so nothing under its search looks like a shadow.

The model menu (`ModelPicker`), in `--text-sm`, its rows and search 24 tall (`.compact`'s), one size, 180 wide (as narrow as Effort, its longest level beside it, leaves room for) and 280
tall (or as tall as there's room for), whatever's picked: its models, scrolled if need be, fill what's over Effort and
Fast, no provider's name over its models (its icon beside the menu says whose they are; a screen reader still hears it),
a separator between one provider's and the next's. Always (one provider too, so its + is there), their icons (Provider
icon) in a card of their own floating at its left, 4 apart (on `--input`, outlined, `--radius-md`, 4 in), from its first model (just under
its search) down only as far as its icons go, never past its bottom (scrolled then): All providers (`LayoutGrid`) first,
then each provider's, and last + (`Plus`, named Add provider): clicked, it says what it's for, a menu of one at its left,
level with it (centered on it), Add provider (`Plug`), which shuts the model menu and opens Settings on Providers to add one;
each an `.icon-button.small` named by its tooltip (at its left); one clicked, its models alone (its button `.on`;
clicked again, still: only All providers shows every one's); it opens on the one clicked last (All providers too: kept,
this Mac's, in every chat's box), till one is (or once it's gone) the picked model's provider's; All providers, every one's. Its search
searches the models shown, the provider picked's (every one's on All providers): typing never changes which is picked,
and another clicked, its models are searched for the same. A model's name cut short, pointed at, is said whole in a tooltip (`Tip`'s `cut`). After a
separator, what the one picked can be told, always there, disabled (40%) where it can't be: Effort, its level beside it
(`.menu-value`; Default where none's known, an agent's own), a small menu (`.effort-menu`, 112 wide) of the model's
levels, opening upward, its last level with Effort, the one picked by its background; then Fast, a checkbox item with a
lightning bolt (`Zap`, 12) at its right end (`.menu-icon`, `--muted`), filled while it's on. Both are kept for the
model, and its pill says them after its name: its effort, where it has levels (picked, else its default), then the bolt,
filled, while Fast's on: "Claude Opus 5.5 High ⚡". It lines up with its pill's right edge, as every menu from a button at
the right of what it's in, its Effort levels at its right where there's room, else at its left, outside it, as every
submenu. A model, a level or Fast picked, the menu stays open: it closes only when clicked off (or on Escape).

### Keys — `Keys`, `.keys`

A shortcut, where a menu's item or a tooltip shows one: its keys in a row, centered on the words beside them; ⌘, ⇧, ⌥
and ↩ drawn (lucide's `Command`, `ArrowBigUp`, `Option`, `CornerDownLeft`, 12), as a font's glyphs for them sit off the
line's middle (↩ high, ⌘ low) and aren't every font's; any other key as typed. A drawn key's character is still its words,
unseen (a screen reader's, the page's text).

### Tooltip — `.tooltip`

`--text-sm` on `--tooltip`, 4 by 8 in, `--radius-sm`, no shadow (Elevation), 280 wide at most (longer words wrap; a path,
anywhere it must: never a long line across the window); a shortcut after its words at 60% (Keys). Only
where a thing doesn't say what it does by itself (a word button, a link: none). Its words are few and plain:
no apostrophes, colons or commas ("Expand ⇧↩", "Just me", "Filter by person"). It shows while its thing is pointed at,
or focused from the keyboard; never when a menu its thing opened closes and gives it focus back. Every tooltip is one of
these (`Tip`), never a native one: no `title` attribute (an iframe's, for screen readers, is none), no SVG with its own
`<title>` (a logo's taken off). `Tip`'s `cut`: only while what it's on is cut short (an ellipsis), saying it whole (a
model menu's long name). Over its thing's middle; on a row as wide as the sidebar (Projects, whose words don't say it
shows every project's tasks), `align` end: its right edge at the row's.

### Dialog — `.alert`, `.modal`

Radix's. Centered on whole pixels, on `--bg`, outlined, `--radius-lg`, `--shadow-lg`, over a dimmed page. An alert is
400 wide, 20 in: its title (`--text-xl`, 600), what it's asking (`--muted`), then its buttons at the right, 32 tall,
Cancel first. Its title and words can be selected and copied, as a message's can. A delete asks by the name you clicked
("Delete Agent 1?", "Delete Reviewer 1?", a task's "Delete “its title”?"), what goes with it under it, starting with
what it does, its branch by name ("Deletes branch fix-totals, its 2 chats and its agent’s branch. Can’t be undone.").
What can't be undone and takes others' work with it (a team's Delete) asks for its name typed first, as GitHub does:
"Type “Acme” to confirm" over a field, its red button off till it's typed exactly (Enter then goes ahead).
A task's Swarm Manager's × replaces it, asked the same way: "Close Swarm Manager?". With agents, "Deletes its chat. The
agent you pick takes over.", its red Replace (a chevron after it) a menu of them (Agent 1, Agent 2…, no reviewers),
opening as it's pointed at or clicked: the one picked takes over, its conversation the Swarm Manager's (its model and mode
too), its own chat and tab gone, its branch kept with any work on it. With none, "Deletes its chat and starts a new one.
Can’t be undone.", Start new (no menu): the Swarm Manager's chat emptied. The task stays as it was (its own chat's ID,
title, place, status, who sees it).
One that asks for something has it between (`.alert-body`): a command to read (Code), labeled fields, 16 under its words
and 12 apart.

### Connect GitHub — `ConnectGitHub`

GitHub, one thing to connect, asked for only where it's used, never in getting started nor when a task's sent: Create PR,
Merge PR and a run that makes a pull request (before the agent's asked: the GitHub CLI alone, signed in here, never the Void
account's link; Push never: it goes by git's own sign-in, its remote anywhere), New GitHub Repo (named), a PR reviewer turned on for every pull request (with
Void's servers there to save it), a chat whose agent's push failed for want of it (Notice), the PR pane (its Empty:
"Connect GitHub to see this task’s pull requests", with Connect GitHub, in its place, never an error popup), and
Settings › Account's Connect. Commits never ask. Connected already, nothing shows: what asked goes on at once. Else an
alert, "Connect GitHub" its title: where something else was clicked, first why it's asked ("We’ll make a new private
shop-api repository on your GitHub."; "We need access so the agent can open this task’s pull request."), Cancel and Connect
GitHub (primary, GitHub's mark before it); then each step not done, in its place, its words numbered where both are
("1 of 2 · …"): the GitHub CLI's code to enter on GitHub (a Device code, then a Waiting line, "Waiting for you to approve
it"), Cancel and Copy code and open GitHub, which copies it and opens GitHub's page; then "Authorize Void on GitHub so
we can listen to PRs.", GitHub's account picker opened in the browser, the CLI's account suggested on it (Waiting, "Waiting
for GitHub"), Cancel and Open GitHub, which opens it again. The account picked isn't the CLI's: "Your pull requests open
as @work, but Void has @personal, so reviewers won’t see them.", Keep @personal and Use @work (primary: GitHub's page
again). Not installed, the GitHub CLI: "brew install gh" (Code) and Try again. Done, it closes and what asked goes on;
Cancel or Escape, nothing does.

### Device code — `.device-code`

A one-time code to type on another site's page (GitHub's): `--font-mono` `--text-2xl` 600, spaced 0.1em, selectable; a
line tall before it comes, so nothing moves as it does.

### Waiting — `.waiting`

Waiting on something done elsewhere (GitHub's page, Google's, in the browser): `LoaderCircle` (14, spinning), 6 before
what's waited on, in `--muted`.

### Notice — `.notice`

In a chat, under the reply it's about, something only the user can do (GitHub isn't connected, its push failed for want
of it): an outlined block (`--border`, `--radius-md`), 12 by 16 in, its icon (GitHub's mark, 16), then its title (500)
and under it a detail in `--muted`, and its one button at its right (primary). Done, it's gone, and the agent's told
("GitHub’s connected now. Try that again."). Set up (`SetUp`, a team's project not on this computer) is one in its
board's box's place, its bottom where the box's is: "Not on this computer", "Clone it from GitHub, or choose the folder
it’s in.", then two buttons, Choose folder… (the system's folder picker: a checkout of its repository, else "Couldn’t use
that folder") and Clone (primary: into the folder new projects go in, by the GitHub CLI, "Cloning…" while it is). Set up,
its board has its box again.

### Page — `.page`

The whole window, in place of the app (Settings), nothing dimmed: Radix's Dialog, so Escape closes it as Back does, once
there's no step back to take in it first (a provider being connected: from its form to the list, then out of it). At
the left, where the sidebar is, as wide and on `--sidebar`, a column of what's in it as list items: Back (its arrow, 14,
in `--muted`) at the top, 12 over the rest. Beside it, what's chosen. Both start under the title bar's
height, and only that moves the window.

### Braille cube — `VoidBraille`, `.void-braille`

The brand's Braille cube (`brand/void-logo/ascii`): the Void cube in Braille dots, turning as on a turntable (held as the
icon a moment, then a full turn about the vertical, its top staying on top, never bowing toward you or rolling, which made
it look to dive, and settling back, 3.2s a loop), drawn as round dots, each cell as bright as its gray, in the color
around it, as far as its dots reach; still, as the icon, for reduced motion. Large, on the opening screen (Loading,
below): six cells tall, its dots 3 apart, 72 by 78 (`assets/void-braille.json`). Small (`<VoidBraille small />`), where an
agent's at work: two and a half, its dots 1.5 apart, 15 by 18 (`assets/void-braille-small.json`). Both made by
`make-spinner.mjs` there (`--size 2.5`, the small one). Lucide's `LoaderCircle` spins everywhere else.

### Working — `Working`

Under a spec while its agent works. The plan it keeps for this reply, if it has one: its steps in a box, as a checklist's
are, not opened or closed. Under it a line: the Braille cube, small, under the plan's icons; what the agent's doing, in
`--muted` (the tool it's running as its line says it, "Editing cart.ts"; "Waiting on you" while a request holds it;
"Compacting" while its chat's summary is written; else "Thinking"); and how long the reply's been going, in `--faint` ("11m 14s"). No reply going, nothing. What else the chat has
running (its background agents and commands) is over its input box (Running), in either mode.

### Running — `Running`, `RunningTab`

What a chat has running beside its reply, over its input box as its plan is (in its column, 6 over the box), in Chat view
and Spec view alike: one line (a call's, `LoaderCircle` turning, `ArrowUpRight` after it) saying how many of each, "2
background agents and 1 command running", which opens the side column's Background tab on its list. Nothing running, no line.

The Background tab (`Layers`; named Background, not Running: it lists what's run as well as what runs; one to a column, from the New tab or that line): what's run beside the column's chat, its own
and its side chats' background agents and commands, and (the task's own chat's column) its task's reviews, in a column as a
chat's: Running now, then Past, 16 apart, each folding under its heading (its name, as a section label is, then its Count
and its Caret; pointed at, `--hover` behind it); Past folded at first, each as it was left while the tab stays in front (a
page opened and Back again). Under each, 4 down, a card each (Card), 6 apart: its state's icon (turning while it goes; then
`CircleCheck` in `--added` or `CircleX` in `--removed`; a review's verdict, as Past Reviews has it), its kind's icon, named by
its tooltip (Background agent, `Sparkles`; Background command, `SquareTerminal`; Reviewer, its bot's robot: Bot icon), its
words (what a background agent's for; Running command, Ran command, then a short preview of the command in `--font-mono`,
`--text-sm`, cut short; a bot's name, then the commit), how it ended (Stopped, Exited with 1; `.list-detail`), and how long
it's been at it (a stopwatch, "14s") or when it ended ("5m ago"), at its right, then Stop (`Square`, 12, a small icon button
named by its tooltip) while a background agent or command goes, here only (none on its page): stopped so, its agent's told
nothing (it's the user's), and a branch's agent waiting only on it reports to its Swarm Manager as its turn's end would. Running now newest first, with
none, "Nothing running" (Empty) in its first card's place; Past the latest to end first, and none, none of it. Nothing run at
all, "Nothing has run yet" in its middle (Empty). A card clicked opens its page in the tab's place (A run), under a bar of
its own: Back (`ArrowLeft`, "Back to Background") and Background › its name (Project › title). A task's agents (Agent 1…) aren't
here: each is a session of its own, in its tab; nor is a background agent its reply waited on: it's a call in the chat,
whose line opens its page.

### Empty — `EmptyState`, `.empty`

Nothing to show in a pane: `<EmptyState>` (`ui/EmptyState.tsx`): one line in `--muted` in the pane's middle, and under
it, 12 down, the one button that would fill it, if there is one. Nothing in a list inside a page (Settings' closed chats,
the board's tasks, plugins found): `.empty`, the line alone in its first row's place, as that row is: one of the list's own
rows (its class, so as tall and as far in), its words where that row's words are (past a heading's caret and icon, a
plugin's logo, a pull request's icon), in `--muted`, nothing about it pointed at; what's over the list (its header, its
filters) stays. A setting's (no provider, no team) is a setting's row.

### Error popup — `ErrorPopups`, `showError`, `useErrorPopup` (`ui/ErrorPopups.tsx`)

What went wrong, wherever it did: a small popup at the window's top right, 16 in from its right and 8 under its two bars
(clear of their buttons and of the input box's Send), over everything (a dialog too); never a box in the page, nor a dialog. A menu's card (`--input`, a `--border` line, `--radius-md`,
`--shadow-md`), 320 wide: ⚠ (`CircleAlert`, 14, `--danger`), then what failed (`--text-md` 500, "Couldn’t …"), and why
under it (`--text-sm` in `--muted`; past 8 lines it scrolls; it can be selected); Retry (a small button, 8 under them)
where trying again can help; × (a small icon button) at its top right. It slides in from the right (0.15s); swiped right,
it goes. It stays till it's closed, retried, or what failed is gone (its view closed, the error cleared); closed, it's back
only when it fails again (what's polled stops polling while it fails); the same error again doesn't stack; past three, the oldest go; the newest on top, 8 apart. `showError(title, error)` for something
just done that failed; `useErrorPopup(error, title, retry)` for one that stands (a load, a send).

### Block — `.block`

Content set apart in the page (a tool call, a todo list, a pull request's comment, what a PR review found): outlined,
`--radius-md`; a head 28 tall with its icon (14) and words in `--muted` (`.block-head`, on `--bubble`, `--text-sm`, a line
under it where a body follows), then its body (`.block-body`, 8 by 10 in).

### Document — `MarkdownDoc`, `.doc`

Markdown read and written in place, as a document (TipTap, its Markdown extension): it shows as a message's markdown does
(`.markdown`: its headings, lists, code and quotes at their reading sizes), and what's typed becomes what it shows (`# ` a
heading, `- ` a list, `**bold**`, `` `code` ``, `> ` a quote; a line break kept). On `--bubble`, a block in the page, so it
shows it's to write in (its inline code on `--input`, to show on it), `--radius-lg`, 16 by 20 in, at least 240 tall (a
click under its last line writing after it); no ring; the text cursor over it. Saved as markdown a moment (400ms) after its
last change, as it's left, and as it closes; no Save button.

## Layouts

- **The window**: the sidebar at the left; the chat, with its bar; the panes beside and under it, each with its bar. The
  bars line up across the window.
- **The sidebar**: at its top, the team picked (its letter on a square in `--text`, then its name; its menu: the teams,
  Invite people…) and New task (⌘N, shown on hover at its right: the board of the project shown, else the first, else,
  with no projects yet, every project's (All projects, as the app opens then too), its box ready to type in). Then
  Projects, a heading that's a row of its own, as tall as a project's (its word in a row's words, their size and weight,
  `--text`, as dark as the rows, where the projects' names start; the whole row a button but its +, no tooltip (it says
  what it does): clicked, every project's tasks on one board, "All projects", each row with its project's name (plain,
  `--text-sm` in `--faint`, at its title's column's right end, every row's lined up there), and the task box as every board has it, with a project picker
  right of its worktree's (a pill, as that is, `Folder` and its name; its list the projects, each
  with `Folder` (No project one of them), then New project, `+`, whose menu, Projects' +'s, opens beside it, what's chosen there
  done as from the +; then, under Suggested, the repositories suggested, `Folder` their icons, one picked a project at
  once and picked, what's typed going with it): at first the
  project a message was last sent in (else the first), what's sent there going in the one picked; picking one keeps the
  board, and the worktree picker lists its worktrees (No project's board has the same picker, No project picked at first:
  another picked, the board stays No project's, what's sent going in that one); the row's `--hover` behind it pointed at,
  `--selected` while that board shows (its words as they were: clicking darkens nothing), as a project's row) with + at its right, shown only while the heading's pointed at or its menu's open, as a row's ⋯ (New
  project's menu: Existing GitHub Repo, New GitHub Repo, Existing folder, New folder), and under it a row per project of the team picked's (a
  team's projects are one list its members share, `main/teamProjects.ts`: one on GitHub on the team's list in the cloud,
  followed live, by its repository, so a teammate's added project is everyone's; one not on GitHub in the teams it's been put
  in on this computer alone; No project on every team's; one added, made or set up while a team's picked, in that team; the
  projects from before each was a team's, in the teams their tasks are in, else the team picked): its name alone (its name
  on the team's list; no letter, where the heading's words start), nothing under it (its tasks are on its board); clicked, its
  board; picked out while its board shows, or one of its tasks (or chats) does; double-clicked, its
  name typed in place (as every name is: no box or background, its text where it was, all of it picked out to type
  over, as Claude renames); dragged, it moves among the others (each team's in its own order: the projects here in the order they were
  added, whichever team showed first, a teammate's not here after them). Its menu, right-clicked or from
  its ⋯: New swarm (N: its board, its box's input focused, as New task's for the project shown), then Rename (on GitHub, its name on the team's list, for everyone in it: another team's name for it stays); Settings…
  (the project's own settings, in a modal); Remove… (asked first; on GitHub, off the team's list, for everyone in it: "Removes it for everyone in Acme. Nothing on disk is deleted."; in no team then, out of the app,
  nothing on disk gone). One on the team's list that isn't on this computer is a row as any other: its board has the team's
  tasks in it, and Set up in its box's place (Notice). No project is a project as any other
  (`NO_PROJECT`, made the first time the app runs, `main/projects.ts` ensureNoProject): its own repository in the app's
  folder, so its tasks get worktrees, agents, files and a terminal as any project's; chats saved in none are its (from
  before it was a project). Its Remove… is off while it has tasks (the app refuses it then too); empty, it's removed as
  any project is, and a task sent with no project picked brings it back. Right after a project's name, its arrow
  (`ChevronRight` 14 in --muted, 5 from the name's words, a row button's box and hover; pointing down while it's open),
  which opens it out: its tasks under it, one flat list, all of In progress first, then the rest by their group as the
  board orders them, Done (folded there) last; no archived ones (its board has them); each a sidebar row, its title, before it in a row icon's
  place (20 with its room, so every title starts at one edge) its dot while it's In progress (Board, a row's dot: none,
  nothing) or else its group's icon; its ⋯ while it's pointed at (on a right-click too), short: first Edit in project
  board (`ArrowUpRight` before it, E): its board, the task's row there scrolled to and flashing, as a moved row does (its
  group opened if it was folded, let through the board's filter); then Mark as unread (as on its board), Rename, Archive
  (wherever it can be archived) and Delete…; a teammate's, none; nothing that only its board shows (Priority, Status,
  Repeats). Clicked, its task's page. Ten at a time, See more (in --muted, where a title starts) for ten more; open with none,
  No tasks there. The task shown is marked (--selected) in its project's list while that's open, the project's row then
  not (it is while it's closed, and while the task shown is an archived one, not listed), and the list goes as far as it and is scrolled to show it, as it's shown from anywhere.
  Which projects are open is kept as they're left. At the bottom, Settings. Plugins is in Settings.
- **A pane**: its bar, then its content inset 16, or a list inset 6 so its words line up with the bar's title.
- **Nothing in a pane**: `EmptyState`, in its middle.
- **The board** (`Kanban`): a project's home in the main area, which its row in the sidebar opens, as Linear's is. Its
  title bar as a task's (`.page-title`, 40 over its line, its words level with the window's buttons, 13 down): its name
  (All projects': "All projects", `--text-md` 500) where a task's title bar has its project's, as big; double-clicked, typed in
  place; while Just me's on, the window violet (the task box says it; nothing up here does); nothing at its right; that
  bar moves the window. Under it, its header, every board's, with tasks or none: at the top right of its column (as far
  in as its tasks), kept there as they scroll, the same on every board and as tall on each, so nothing moves between them
  and every board's tasks start as high: its filter, quiet, then ⋯ (Settings…: its project's, else the app's; Just me,
  picked out while it's on, every board's own). Its filter: Filter by creator (Facepile, Everyone's E at least; its menu,
  Everyone and each one who made a task there); none of who sees them. With none, "Send a task to get started" in its middle
  (Empty); with none left by its filter, "No tasks match" in its first heading's place, its words where that heading's
  name would be (`.empty`). Under it,
  scrolled, a column at most 1100 wide in the middle (28 in at least), its tasks (Task row) from the top, in groups, each
  its heading over them, a row as they are (36 tall, as wide, always on `--hover`, as Linear's headings are, its
  background 1 in from its top and bottom; 4 under the group before it and 4 over its rows, as much room over it as under it, as Linear's, the rows themselves touching; folded, nothing under it, so folded headings are 4 apart, not 8), a button that folds or opens it, nothing of it out in the
  column's margin: 8 in, its caret (Caret: right while it's folded, down while open), its icon (14, its color), its name
  (500) and its count (`--faint`); its rows' titles start where its name does; each group's icon its State icon, the
  same on its rows. Its groups, Linear's, top to bottom as a task goes up them, the latest in its life first: Done, those
  marked done (its Status; In progress takes one back, and so does writing to it); In progress, every started task, its
  icon's dot saying what its agents are doing, its history a button (See history: its pushes and pull requests); Todo, those moved there;
  Backlog, those not started, and those moved back there. A row's Status (a submenu under its Priority) is the same on
  every task's menu, archived and recurring ones' too, as Linear's, its keys by them: 0 Backlog, 1 Todo, 2 In progress,
  3 Done, 4 Archived, each with its group's icon, the one it's in picked out (a recurring one in Recurring, In progress).
  Any task goes to any of them: one started, moved to Backlog or Todo, is shelved there (`shelved`: its worktree, chats
  and work kept as they are; Run there, In progress, or writing to it, and it's in progress as it was); one not started,
  moved to In progress, starts as Run starts it; one archived is brought back first (its worktree, or its own chat);
  Archived archives it as its Archive does (its worktree, the app's; or its own chat closed, one in no worktree or in no
  repository; one in a worktree the app didn't make can't be, so it's off there). Then those out of that line:
  Recurring, the tasks asked again on a schedule (in progress: one moved to Done, Backlog or Todo shows there till it's
  next asked, and comes back); Archived, the archived tasks (their worktrees archived, or their chats closed): one clicked opens, only
  to read, a bar in its input box's place (its icon, Archived, and Restore, its task's worktree back, or its own
  chat), its menu its Status, Restore and Delete…; then Bots. Done and Archived are folded at first. A task moves on its own only from Backlog (or Todo) to In progress, as
  it's started; Done is only ever yours to mark. Its state as it's worked out and shared with the team (`TaskStatus`:
  working, needs you, ready, in PR, backlog, done) stays the same; Todo, Done and shelved are this computer's. A recurring task is a task as any other (its row a task's: its
  priority, dragged into order, opened, its whole menu), asked its words again in its chat on its schedule, in
  Recurring; its menu's Repeats, after its Status, is its schedule (Schedule: Never, Hourly, Daily, Weekly, then its
  days and time, and when it's next asked, then Save; changed, next as the new one has it, from now); Never (as its × in the
  project's settings) makes it a task as any, out of Recurring into its own group; deleted, it's gone, not made again.
  Every task's menu has Repeats (Never, till it repeats; opened, Daily is picked as if just clicked, and Save makes it so):
  Hourly, Daily or Weekly picked, it repeats from then on,
  at now's minute, time and day till they're changed, in Recurring, asked its words (its first message) again at the
  schedule's next time, not now (it's run); so one taken out of Recurring is put back the same way. Then Bots, its project's PR reviewers (every
  project's, on All projects, each with its project's name), shown with none too: its heading a group's (Bots' robot, State icon; one's
  made in the box, its Makes a PR reviewer); each bot a row as a task's is, nothing in its state's place (the robot is its heading's), in its columns (Task row), its name where a title is,
  then shared (every bot's the team's: `Users`, "Shared with team") and who made it (their Avatar), where a task's are (it
  runs on this computer, so nothing says where); clicked, its page (A bot). No column names, no
  tabs; the column
  beside it doesn't show. Under the column, kept at the bottom, the task box, as wide as it and as far in (each at least 28 from
  the board's sides, `--kanban-inset`; `--text-md`): one line at first, "↩ to run, ⌘↩ adds to backlog" while Start's picked ("Enter", "Ctrl+Enter" off a Mac; Backlog or Recurring picked, "⌘↩ adds to backlog" alone; a PR reviewer's, "Check each PR for…"). What's typed is each board's own (its project and worktree), kept till it's sent, after a
  restart too; another board shows its own as it is, at once, never easing open. It's opened out, everything shown, while what's typed is more than a line (⇧↩ adds
  one; folded with nothing typed, ⇧↩ opens it putting no line in; opened out, it's a new line, as anywhere; opened out
  and fully empty, no name either, ⌫ folds it) or once its arrows open it (`Maximize2`, two at an angle, at the bottom left under it, in `--text` as the pills beside them are; its tooltip "Expand ⇧↩"; clicked, the cursor stays in the description); nothing else opens or folds it. Opening, it grows up into place, nothing in it jumping (one grid either
  way: the title grows in atop, the description to a few lines and the box's whole width, as wide as the title, its
  scrollbar at the box's right; the choices in along its bottom; Send stays at its bottom right); opening or folding it (its arrows, a second line typed, ⌫ in it emptied, sent) eases, a fifth of a second (`ease`): the description from the height it had, the title and choices growing in from nothing or shrinking away; nothing else does (another board's shown open, coming back to one; typed in; or narrowed by Just me, it's as
  it'll be at once): a title atop (`--text-lg` 600; its placeholder "Title": left blank, the task's named by the default
  model (two to six words, a coding agent's in a turn with no tools), its first line till then, the model's typing itself in
  where it shows (its row, its page's title: left to right, 25ms a letter, 0.8s at most; none where motion's turned down);
  one typed is kept, as is one renamed since), the description a few lines at least, and along
  its bottom: its Priority (a pill, "No priority" and its icon till one's picked, as every priority's; then its icon and name) and who's making it (You, your Avatar; only
  to read), then at its right end, right by Send, what it makes (Makes: Start, `Play`, at first; Backlog,
  `CircleDashed`; PR reviewer, Bots' robot (`BotIcon`, as its group's): a bot of its project's that reviews every commit in its tasks, the title
  its name (blank, its first line), the description what it checks, in its board's Bots once it's made; Recurring,
  `RotateCw` (as its group's), with its schedule before it (a pill saying it, "Every day at 3:42 PM", at first every day
  at now's time; its menu its fields, Schedule): a task as any, made and opened as a run task is, then asked again; its menu shows the keys by them (Keys): ↩ by the one picked, ⌘↩ by Backlog; and each, pointed at, says what it
  makes in its tooltip (Menu): "Adds to In progress", "Queue for later", "Reviews new PRs", "Runs on a schedule"); a PR reviewer or a recurring task runs on this computer, nothing
  to pick (the cloud's out of the app for now). Just me isn't a choice here: only while it's on (the board's ⋯
  turns it on, a little hidden, as it's not for most tasks) the box says so, a pill (`User`, "Just me"; no tooltip, it says what it is; an × that turns it off), right by Send one line, left of what it makes (and its schedule) opened out. Their menus, as every menu: the one picked by its background, no check (its Priority's keys
  Linear's: 0 none, 1 urgent to 4 low). Once out it stays out as it's typed in (a second line taken back too): its arrows, turned in
  (`Minimize2`), fold it, but not while it's more than a line (they're off then), as ⌫ does in it fully empty (no name
  either); sending folds it, its title, priority and what it makes cleared. Under the box: its arrows, its Worktree picker (in a repository; its project's on All projects), then the model and permissions; nothing says what
  it makes (Start, till it's opened out). Every board has the same box, every choice in it (where one can't be made, sending says why:
  a PR reviewer or a recurring task is a project's). Enter makes it as picked: Start starts a task and opens it; Backlog adds it
  to the board's Backlog (⌘Enter does, whatever's picked); a PR reviewer opens its page once it's made (A bot); a
  recurring task opens its task, as Start does. A recurring
  task is made now, as a task started, then again on its schedule while the app's open (one missed while it was
  closed, once, within a minute of it opening). ⌘W on a task's page closes the tab in front as its × does (an agent's, a
  reviewer's: asking first, its dialog as the ×'s); on one with no × (the Swarm Manager's), it goes back, as ⌘← does.
- **A project's settings** (`ProjectSettingsModal`, Settings… from its board's ⋯ or its sidebar row's): a modal, its name
  over its rows, each a label (104) and what it is: Name, Folder, Merge into (a git project's: the branch its pull
  requests go into, so where its tasks' work is merged, and what its tasks' lines are counted from; a pill with its name
  and `GitBranch`, its menu the repository's branches here and on origin, read as the settings open (so it opens whole,
never "Loading…"; read again as it opens, a branch made since joining in place), its default first, "Default"
  at its right, none of its worktrees' own; picked, every Create PR, merge, Merge branches and status after goes by it;
  the default picked, it follows the repository's again; a branch that's gone, the default till it's back), Env variables (while its agents have asked for some),
  Reviewers (its PR reviewers: a magnifier, its name, ×; none, "No reviewers"), Recurring (each: its title, its
  schedule in words, "Every day at 9:15 AM", ×; none, "No recurring tasks"). Nothing that's to come is listed (no "Coming soon" rows).
- **PR reviewers** (`main/repoReviewers.ts`, `main/prReviews.ts`): a project's own reviewers (its settings' Reviewers), each
  a name and what it checks, its instructions. Every new project starts with three, however it's made (new, an added
  folder, No project): Code quality, UI quality and Flash, each's instructions "Ensure tests exist (and relevant ones were
  run) to …". They review a task's commits only when asked, never by themselves: in its Review's round (Shipping), and by
  its swarm (run_reviewers); then each of its commits due (not an archived task's), once, a pull request or not, those made
  before the reviewer was too, and the round (or run_reviewers) waits for their verdicts on its newest (as it is: its
  branch gone on past it, it stops waiting; a round waits 30 minutes at most). A task's commits are its chats' (a side chat's are its chat's: it works
  in its worktree): those on a chat's worktree's branch that the branch it came from hasn't (an agent's, its task's; the
  task's own, the default branch), nor the default branch here or on origin, merges aside. One reviewer never reviews a
  commit twice, wherever else it gets to (an agent's branch merged into its task's), its task deleted since too. A review:
  in a worktree of its own checked out at that commit (the copy-on-write tool's, in the app's folder, never shown as one of
  the project's), a review chat there, its reviewer's instructions its system prompt; its message names the commit and
  lists the files it changed (as `git show --stat` does), never its diff: the chat reads that itself (commit_diff, all of
  it or a few files', "Read the commit's changes"), and the worktree (it can't write or run anything), and ends with
  finish_review; its verdict and feedback are a run of that reviewer on that task (Past Reviews; an agent's commit, its
  task's), and its worktree goes once it's done. They take turns, the app's in one queue: newest commits first (a chat
  with many old ones holds up no new one), two at once. With Cancel stale PR reviewers on (Settings › Configurations; on
  at first), a branch's newest commit alone is reviewed, those under it never; a review going whose branch gets a newer
  commit (one on top of its own, or its own amended or rebased) is stopped within a look (5s), canceled (its run's
  verdict; what its chat read kept, its worktree gone), and the newer one is reviewed instead. Off, every commit is,
  those it passed over too.
  Reviewing in the cloud (on every pull request, the team's bot) is out of the app for now: nothing makes, shows or runs
  one (those made before are kept, out of sight), and nothing asks for void-swarm's access.
- **Shipping** (`main/ship.ts`, `main/reviewLoop.ts`; Ship button): all on this computer, no bot. Review is the app's, a
  round of all a task's reviewers that review here: its reviewer agents are each given its work, committed or not ("Round
  N", the diff since its base branch; those of its pull request once it's open), and its project's reviewers its newest
  commit (PR reviewers); once every one's given its verdict, what failed goes to its Swarm Manager in one message
  ("Reviewers found problems (round N)", each one's summary and what it found): to fix and commit, where the mode took it by
  itself with Fix failures on and rounds left (then, its turn over, another round of the work as it is now: a hard loop,
  till they pass or it's had its rounds, one and Max loops more, failed in a row: a round passed, Review skipped, or the
  user's next message in the task, starts the count again),
  else to say, not fix unless the user asks (a round you clicked, Fix failures off, its last round). A round passed says
  nothing: the button goes on. It's taken as the mode says: by itself in the four that go by themselves, as soon as the
  task's turn is over (none of its chats replying, with a subagent going, or stopped on your approval: told as the last
  reply ends), and in the pull request's Manual once its PR is open; by your click in Push's Manual (now, or once the turn's
  over). The rest is the swarm's, each step asked of its
  Swarm Manager in its chat in the words your click on the button says (Push this branch, the Push skill attached; Create a
  PR into its Merge into, the Create PR skill; Merge PR #7, the Merge PR skill), taken as it takes anything asked: git and
  the GitHub CLI, as the user; Push or Merge by itself only once its reviews passed (or anyway). Kept (ship.json): the step
  last asked and the commit it was asked at (whether its turn's over), its last round (its number, the work it reviewed,
  going, who failed it), and the work its Review was done or skipped for. The Swarm Manager's told the mode as it replies:
  its steps, which are taken by themselves and which the user clicks, its settings, its last round, a Review skipped; in a
  Manual mode, that reviews are the user's click (it runs its reviewers itself, run_reviewers, only when asked); and while
  the last round failed its work as it is, not to push or merge unless the user says so anyway. Asked out of turn (push
  now), it does as asked, and the button follows what's done. Never on the default branch; with no origin, its Review
  alone goes by itself: a step that would (Push, Create PR, Merge) is kept as asked and left to you, the button popping
  up for your click, never a tag stuck on the box with something to do. What
  changes a task's marks is taken one at a time, in the order it came (a mode picked, a step clicked, a task shown idle, a
  turn over), so nothing's asked twice at one commit; each tells the page, which reads its task's status again.
- **A task**: what a task's row opens, in the board's place, the sidebar as it was. Its title bar (`.page-title`, 40 tall
  over its line, 8 taller than the tab bar under it): its project › its title (`--text-md`, 500), and at its right its
  priority and who made it (Project › title). Under its input box, at its left, its mode (`ModeSwitch`), a pill as the
  task box's Makes is, the one it's in, its icon and name: Chat view (`MessageSquare`), a conversation, or Spec view
  (`ListChecks`), the chat as a spec, its items. Its list has both, the one it's in picked; the other picked, shown at once,
  then saved (a side chat has none: it's a conversation). In a narrow
  chat it keeps its room: the model's pill beside it is cut short first, never over it.
  Under it, its tab bar: its tabs: its chat's, one, Swarm Manager
  whichever its mode (its name the same; nothing on it right-clicked), then Agent 1, Agent 2…,
  oldest first, each with its × (an agent on a branch, its branch too), which deletes it after asking; then its reviewers';
  then Past Reviews, once its PR reviewers have reviewed any of its commits (Past Reviews);
  then + at the very right, on every task (its tooltip "New agent ⌘T"; ⌘T too): a new agent, a plain chat on a branch of
  its own, as the Swarm Manager's start_branch makes one (a worktree of the task's as it is then, its uncommitted changes
  too, a copy, cloned by the copy-on-write tool, `Worktree.task` the task's: no two agents share a worktree; agents made one at a time); in a repository with no
  commit yet, in the task's own worktree; a task with none (in the backlog, or a folder that isn't a repository's), beside
  its chat, linked to it (`Thread.taskId`: in its row, deleted with it, each on a branch of its own once Start makes the
  task's worktree) (`Thread.role` "agent": its tab and chat are there in the frame + is clicked, as they'll be saved, in the
  task's worktree till its own is made, and what's typed in it waits till then), its tab shown,
  its chat ready to type in. Only the Swarm Manager and reviewers have specs: an agent's chat has no Spec
  note, and its prompt no spec file. An agent the Swarm Manager starts on a branch of its own (start_branch) is a plain
  chat too, its worktree its own. Each turn of its the Swarm Manager began (start_branch, message_branch) ends with its
  report in the Swarm Manager's chat (`main/agent/branches.ts`, `main/agent/reports.ts`), the app's, not the user's: "[agent report] Add the page
  finished", then its branch as list_branches has it (its chat's and previews' links, its commits and uncommitted files,
  its last reply quoted), which starts the Swarm Manager's next turn, or, while it's replying, comes once it's done, unless
  list_branches or wait_for_branches showed it the branch since (that reply stopped by the user, it waits for its next);
  none for a turn the user began in the agent's tab, or stopped; a turn that leaves background agents at work goes on till
  their reports (A chat's messages) have been taken in. In Chat view, a line (`Fold`, `.agent-report`: `Sparkles`, a background
  command's `SquareTerminal`; the agent named as its tab is, and how its turn ended: "Agent 1 finished") that opens to the rest, in the box a compaction's has; no item in Spec view. An agent stays an agent: its tab has no menu, and nothing in its chat makes it anything
  else. A reviewer agent (`main/reviewers.ts`), which the Swarm Manager adds (start_reviewer, from what it checks), comes
  after the agents, Reviewer 1, 2…, a magnifier before its name (`Search`, 14; a check, `--added`, once it passed the work,
  a cross, `--removed`, once it failed it; turning while it reviews), and a cloud after it if it was saved, before the
  cloud was off, to review every PR there. A reviewer is its instructions (its first message, its spec file), its
  memories, when it reviews, where it runs and its model; each runs as a chat of its own in its task. Under its tabs,
  over its chat in either view (never scrolled away), its bar (`ReviewerBar`, `.review-bar` as Changes' is: 36 tall over
  its line, pills in `--text`): when it reviews, a pill (After agents finish, `Users`: once the task's agents are done;
  After a PR opens, `GitPullRequestArrow`: once its pull request is open, and on each new commit to it; its menu the two,
  the one picked by its background, their keys 1 and 2); where it runs, a pill (This computer, `Laptop`, picked, key 1;
  Sandbox, `Box`, "Coming soon" at its right, off: the app has nowhere else to run it for now); its model is its input
  box's, as every chat's; at the right, Save to project (`.button.ghost.small`; clicked, a check and "Saved" a moment,
  1.5s, as Copy says Copied). Saved, it's every task's in the project: a `RepoReviewer` (its instructions, `when`, `model`;
  named by its instructions' first line; in the project's settings' Reviewers, its when at its right, not on the board's
  Bots, which are PR reviewers of every commit) and its folder (`reviewers/<id>`, `main/reviewerFiles.ts`), never its chat:
  `instructions.md`, its instructions as first written (its spec before its Follow-ups), and `memories/`, made as it's
  first saved, empty till it's taught: what the user said to it in its chat after its instructions (not what the app sent
  it: rounds, the Swarm Manager's words, `Message.app`) is kept there as a memory, a Markdown file for that chat
  (`<chat id>.md`, a line each). Every copy's reviews read the folder: its instructions, then its memories. Each task going on in the
  project gets a copy (a reviewer agent linked to it, `repoReviewer`, its instructions, when and model), as each new task
  does as it starts; Save to project again, from any copy, saves it as that copy is (its instructions to its folder, which
  every copy reads; its model to every copy; what was said in its chat to its memories); its when changed on any copy is the saved one's and every copy's at
  once. Taken off the project (its × in the project's settings), its folder goes too: copies that never ran go, the others
  stay their tasks' alone. The Swarm Manager says when one it adds reviews (start_reviewer's `when`: done, the default, or pr).
  Its reviewers review in the task's Review, a round of all its reviewers (Shipping): those that review when agents finish
  in every round, those that review its pull request once it has one open. Given the work ("Round N", the diff since its
  base branch), it reads the task's worktree (it can't write or run anything) and ends with finish_review: what fails, with
  its project's reviewers', goes to the Swarm Manager as one message, to fix or to say, as its mode says; the Swarm Manager
  also runs them whenever it likes (run_reviewers, their verdicts back to it), lists them (list_reviewers, each with when
  it runs) and talks to them (message_reviewer). Past Reviews, picked, shows the task's PR reviewers' runs in its chat's place (Past Reviews). No Past chats: a closed chat is reopened from Settings ›
  Closed chats. In Chat mode, the chat works from a spec file (`specs/<chat>/spec.md` in the app's folder): its first
  message starts it, what's typed later is added under Follow-ups, and each save tells the agent the lines that changed.
  Atop the chat, the only thing there (the system prompt and instruction files aren't shown in chats, specs or tests: the
  app's own part is in Settings › Skills), is its Spec note (below). There's no Tests tab. Each of its tabs (Swarm
  Manager, each agent, each reviewer) has its own column beside it, its folder that tab's worktree (The side column); a
  side chat in one is no tab of the task's (A side chat).
- **A bot** (`BotPage`): one of a project's PR reviewers (its board's Bots), a page as a task's is: what its row opens,
  and what making one in the box opens once it's made; in the board's place, the sidebar as it was (its project picked
  out). Its title bar a task's (`.page-title`): its crumbs › its name, nothing at its right. Under it, its tab bar (⌘← and
  ⌘W go back to the board it was opened from, as a task's do): its two tabs, no +: Instructions, picked as it
  opens, what it checks, a Document, read and changed in place, in a column as a chat's (720 at most, in the middle,
  scrolled as it is): titled Instructions (`# Instructions` over what was typed as it was made; one without a title of its
  own shown with that one), its words as they were typed, every line; then Runs (`History` before its
  word, 14, `--muted`, 6 before it, as a reviewer's magnifier is on its tab): the tasks it reviewed, newest first, in that
  column, each run a row as Past Reviews' are (its verdict, its task's title, the commit and when), the title cut short
  as the commit is; clicked, its task's page, on its Past Reviews, showing that run, ⌘← back to the bot's page, on
  Runs. With none yet, "No runs yet" in its
  middle (Empty). Its project's settings remove it; removed while it shows, its project's board shows.
- **The side column** (`SidePanel`, `SideTabBar`, `sideTabs.ts`): beside a chat, its tabs in the bar under the title bar
  (side chats, Browser, Background, Changes, Files, Terminal, PR, CI, a new tab; no board: a project's tasks are under it in
  the sidebar), + for a new tab (the task tabs' own +: a small icon button,
  `Plus` 14, looking and pointed at the same), and at its right the button that shows or hides it
  (⌥⌘B). Every tab of a task's (Swarm Manager, each agent, each reviewer) has its own, as every chat outside a task does
  (`sideKey`, the tab's chat), all of it its own: shown or hidden; its tabs and the one in front; its files open, its
  terminal and browser tabs; its width (dragged, kept for that tab; at first 45%; 220 at the least); and its folder, that tab's worktree (an
  agent's, its branch's), whose changes, files, CI and shell it shows (a worktree's shell is one, whichever tab shows it).
  Another tab shown shows its column as it was left there, in the frame it's clicked, never another's. A task's chat in a
  project (its own, each agent's, a tab made with +, one a box just started) starts with its column shown: a new tab; once
  its branch has changes (its lines since it left its base, as its tab counts them), Changes in that new tab's place (with
  none, after its tabs, behind the one shown, never over what's been opened there: a pull request picked in See history,
  an agent's terminal), as it's shown or as they come; from then on, as it's left. (A Board tab saved before goes as it's
  read.) That's so however it's first changed, on screen or not (an agent's page opened in it):
  a task started from the board's box keeps the board's column only if it had tabs. A chat in no project starts with none. What's opened in a
  column that's a lone new tab (a file, a page, Changes, its side chats) takes that tab's place. A new tab's choices are the
  same from its first frame while its chat's worktree is being made (its project has a folder): one chosen then shows once
  the folder's there, a side chat made as soon as it can be.
  Split, the column's two halves sit one over the other, each its own bar of tabs (its + making a new tab in that half; the
  header's buttons in the top one's) and its own tab shown, a line between them (dragged, it sizes them; 120 each at the
  least); the bottom bar doesn't move the window. The only split there is: a tab dragged (a few pixels first, so a click
  stays a click) follows the pointer as its look (below); along a bar it
  slides the others aside, dropped among them it goes there; over the column's bottom half (not split), that half is lit
  (`--accent` at 10%, outlined in it at 40%), and let go there, the column splits, the tab alone below; split, a half it's
  over is lit, and let go, it goes to that half's end (onto a bar's tabs, among them). What's dragged looks as the tab sits
  in its bar (picked out only if it's the one shown, never as pointed at), a hair of `--border` outline and shadow round it;
  where it was, and where it'd go among a bar's tabs, only empty room (no faint copy). One half's last tab dragged to the
  other, the column's one again, as it is when a half's last tab is closed. While a tab's dragged, a browser tab's page hides
  (it'd take the pointer from the drag). Keys act on the half with the focus (⌘W closes its tab), else the top's.
  Changes has nothing beside its changes, at any width, so they're never squeezed: over them one bar, 36 tall, its line
  under it (`ChangesBar`): at its left two pickers, pills as the task box's are: which changes show (All changes,
  Uncommitted, then under Pull requests the branch's, each its icon, title, number and when, one picked opening as a PR
  tab, "No pull requests" with none; then under Commits each commit, its subject and its short hash and when), and its
  files ("4 files": each its icon, name, folder and lines; one picked, it's gone to, opened); at its right, 8 in, the lines
  what it shows adds and removes, all told (+N −M, `--text-sm`, `--added` and `--removed`, digits tabular, as few
  characters as say each: 128, 1.2K). Each of a task's tabs (its Swarm Manager's, each agent's) says its branch's lines at its end, where its × is, once it has
  some: each tab its own worktree's alone (an agent's, its branch's; never its task's, which is the Swarm Manager's), and
  none till that worktree's status is read (one still being made has none, so a new agent never shows another's counts
  first); merged, only what's not committed since (its work's gone where it goes). Never making the tab wider: its slot's the ×'s (18) whatever's in it, so a tab's as wide with its lines as with its
  × alone, adding or losing them never changing its size. On one line, added then removed, 1.5 apart (`--added` +, then `--removed` −, the signs saying it without the
  colors too, `--text-2xs`, digits tabular), in the middle of a room from 2 past the slot's right (2 in from
  the tab's edge) into its words' padding but never nearer them than 1 (23 in all), all of it theirs, one alone too (the
  other zero: centered): in the
  font's own width while they fit in it, else its condensed width; no zero said (+4 alone, −3 alone; nothing with no lines); each two figures at
  most after its sign (+7, +42, +.3k for hundreds, +1k, +12k; +.1M, +1M); the rare few longer than the room even condensed shrunk to fit,
  never cut short. Pointed at, its × takes their place. All of the slot
  picks the tab, as its words do (a tab with an × has the × there, pointed at). The bar is always there (its totals empty while they're read, its changes read as the column opens), and another scope
  picked keeps what was shown till its changes are read: nothing blanks or moves. Among a new tab's choices, Changes says
  its worktree's lines (+N −M) right after its word, as a row's indicators follow its words. A changed file's row, pointed at, has `--hover` over its fill, its ↗ and ⋯
  shown only then (or its menu open), their room kept; a file's name cut short keeps its end ("che…kout.ts"). Its row sticks
  at the top while its lines are scrolled past under it; folded from there, the view goes to it, its row at the view's top
  (under what's stuck over it), never left as far down as it was, in some file after it: the same in every view of changes
  (Changes, a commit's, a pull request's Files changed). Opened or folded, the files that come into view are drawn in that
  same frame, never their room alone first (no flash of blank). In Files,
  only an open file is picked (a folder opened or shut isn't); its tree takes 36%, as Changes' list does; an open file's
  tab has the words' own size and an × as gray as every tab's. What a chat's agent opens beside it (a terminal, a page) opens in its own
  tab's column, wherever the user is. Its side chats are always among its tabs: after a restart, or reopened from Settings ›
  Closed chats, they're back in it.
- **A preview** (`main/previews.ts`, an agent's start_preview): what an agent made for the user to look at, a page they open
  from its link (Link), which opens the chat whose agent made it at once, its page coming in front in that chat's column: a page of its own (its HTML, kept in the app's folder,
  `previews/<id>.html`, never in the repository) or an HTML file of the work's (with what's in its folder), served by the app
  on localhost (never `file://`, whose pages can read every file of the user's; only to localhost, nothing outside the file's
  folder); or the work's dev server, its command (asked
  first, as a command is) run in its chat's worktree as that chat's background task, with `PORT` set to a port that's free as
  it starts, a new one each time. Made, it opens in a browser tab beside its agent's chat (in that chat's column, wherever the
  user is), for the agent to check; its link is its id, never its address, so no link finds another's server on a port its
  own left. A server runs till its chat is archived or deleted, its agent stops it (task_stop), or the app quits; a link to
  one that's stopped starts it again, on a free port, in the tab it was last in there (sent to its new port), rather than
  opening another. Made again with the same title by the same chat, it's the same preview, its link
  the same, its server started anew. One that ends on its own once it served reports to its chat as any background command
  does (A chat's messages); none for one that never served (its start fails, saying why), nor for its stops and starts again. A Swarm Manager hands work to its branches wherever it can, has their agents start
  previews of what there is to see, and links each branch's preview (list_branches gives them), which shows as its agent's
  tab's name › the preview ("Agent 1 › Settings page") and opens beside the Swarm Manager's chat, where the user is, when it
  tells the user of it (a branch with nothing to see, its chat); a branch's agent ends with its preview's link, as its last reply is its report.
- **A run** (`RunView.tsx`): what worked beside a chat, its page in the Background tab of the column beside it (Running), only
  to read, under its bar (Back, Background › its name: a background agent's what it's for; a command's preview, in
  `--font-mono`; a review's bot's robot and name): a background agent's (every agent a chat's agent starts with the agent
  tool, the ones its reply waits on too), a background command's, or a review's. Atop it, its line, a list item's (28 tall,
  its words 8 in): for a background agent or command, its state's icon (turning while it goes; then `CircleCheck` in
  `--added`, or `CircleX` in `--removed`), how it stands (Working, Running; Done, Failed, Stopped, Exited with 1; `--muted`),
  and how long (`--faint`, ticking while it goes), no Stop (that's its card's); for a review, its verdict, the commit and
  when. Under it, what it did: a background agent's reply as a chat's, as a chat with no input box,
  kept at its bottom as it grows (its words and its tool calls' lines, its runs of calls opened, a line each; read again
  each second while it goes; once it's ended, a call it was still making ended too, Stopped, nothing turning); a review's
  what it found (a Block: its verdict's icon and its line; for a fail, all of it under them; canceled, "Canceled: a newer
  commit was created") and its chat (the commit and its files it was given, what it read: the commit's changes, files; its
  finish_review a line with its verdict's magnifier, "Failed: " or "Passed: " and what it found). A command's is its terminal (`CommandTerminal`, xterm, as the Terminal tab's: its
  font and colors), 4 under its line, in a box of its own (on `--bubble`, `--radius-md`, its words 8 by 12 in), as tall as
  what it shows up to 14 rows, past which it scrolls in it (the page never grows), only to read: the command after a prompt (`$`, dimmed), then what it printed, as a
  terminal shows it (its colors, its lines written over), read four times a second while it runs, following what comes
  while it's at its end. Opened from its card in the Background tab, its line in the chat, or
  (a review) its row in Past Reviews. Only for this run of the app: the app restarted, a background agent's or command's is
  gone (what its report said, or task_output gave, stays in the chat).
- **The New tab**: its choices as large list items, 240 wide, 2 apart, all of them at once (nothing folded), together in
  the pane's middle, its groups 12 apart: Side Chat (`MessageSquare`, beside a chat with a worktree) and Background
  (`Layers`, beside a chat; one open already shows, and the new tab goes); then in pairs Changes (with its branch's lines at its right, +N −M, as its task's tabs count them) and
  Files, Terminal and Browser, PR and CI (without a folder, Browser and PR alone). In the middle when there's room, else
  from the top, scrolled (a short half).
- **A side chat** (Side Chat, from the New tab; `Thread.role` "side", `Thread.sideOf` the chat it's beside): a chat in the column, its
  tab in the New tab's place, named Side Chat 1, Side Chat 2… (numbered among its column's side chats, oldest first), `MessageSquare`
  before its name; there at once, whole, its input box ready to type in, while it's saved (`making.ts`). A chat as any:
  saved, its messages, its input box (its model, at first its tab's chat's; permissions), replying in its tab's chat's
  worktree, inset as a pane's content is. Not an agent: no tab in the task's bar, no row or status on the board, nothing the
  Swarm Manager's tools list. Its × (⌘W, the column's tab in front) closes it, as a
  chat's closed (Settings › Closed chats reopens it, in its column); its chat deleted or archived, or its task deleted, it
  goes too. A link to it, or a notification, shows its chat, its column open on it.
- **Plugins**: a section of Settings (after Providers): a search
  field, then its parts, 24 apart (the first 24 under the search), each under a section label, 4 apart (no line: a divider
  is a Settings section's): Added, In your other apps, and All plugins: the curated ones, about
  30 makers' own servers on the web, picked by hand (`main/plugins/curated.ts`), each its logo; searched, those that match,
  then the registry's (none twice; more as it's scrolled to its end). Each plugin a large list item: its logo, its name, a detail (an added one's state: its tools'
  count, "Sign in needed", why it failed, in `--danger`; a listed one's description; another app's, which app and its
  address or command), and at its right its one action as a small button (Connect, Install, Add, Sign in, Enter key,
  Retry), a spinner while it's at it, and an added one's ⋯ (Remove…). An added one, connected, opens (its caret after its
  name) to its tools, compact list items under its name, each with a picker at its right: Ask or Allow. Adding asks first,
  in an alert, for what's needed (keys, as labeled fields) and, for a package, shows the command it will run (Code), its
  button Install.
- **Connecting plugins, in the first run** (`ConnectStep`): in the column the flow gives it, its title ("Your tools") and
  words as the Welcome screen's other steps have theirs (the display face; `--text-2xl` in `--muted`, 16 under); then, 32
  down and 24 apart, each part under a section label, 4 apart: In your other apps, the servers set up there, each an option
  (checked), the apps it's in and its command or address as its detail; and Popular, the curated ones' first six, as the
  Plugins page lists them; Continue (primary, large) last, 32 down, at the left.
- **Settings**: a page; its sections down its column as list items, Account first, New projects last (a project's own
  settings are its Settings…'s dialog, not a section here). Beside them, every section, one under the other, 24 apart (32 under the last), in a column at most 640 wide in
  the middle, each as tall as what's in it: its name in a divider, then its rows, undivided; each setting a row 36 tall:
  its name (104 wide; 150 where the names are longer, as in Providers and New projects), then its control. A section
  chosen is scrolled to 24 down, just under the page's top fade. Its sections' list follows the page: the one across the
  line a divider's height down (so one scrolled to is) is chosen, or at the page's end, the last. A link into Settings
  shows its section as far down as what it points at, which is lit a moment (on `--selected` as it's shown, back to its
  own background over 1.6s): Invite people…'s New team, Team's New team; Add provider and Connect a
  provider, Providers' Add provider (with none connected, its list's search). A skill is its name at
  first, a chevron (12, `--faint`) before it that turns down as it opens to its words and its box; no lines between
  skills. Account: Email (Sign out at its right), then GitHub, one row for all of it (the GitHub CLI on this Mac and the
  GitHub account linked to the Void account, which PR reviewers go by): its `@login` with Disconnect (asked first, in
  red: "Void unlinks your GitHub account, and signs out the GitHub CLI if Void signed it in."; it does just that, never
  signing out one signed in before), or Not connected with Connect (Connect GitHub, straight to its steps). No GitHub
  Access (void-swarm's repositories): that was for PR reviewers in the cloud, out of the app for now. New projects has no
  GitHub of its own: Project folder and Worktree folder (each its folder, Reset once another's chosen, and Choose
  folder…), then Worktree mode, a Segmented at the row's right as a switch is, each an icon named by its tooltip, of
  how every new worktree (a task's, a branch's, a review's) is made: Fast copy (`Rocket`), by the copy-on-write
  tool, the repository's ignored files (node_modules…) cloned in, picked at first; or Git (`GitBranch`), by
  git alone, without them (slower). On Windows the other way round (`defaultWorktreeMode`), its clones file by file and
  so far slower than git: Git, picked at first, and Copy (slower).
  Providers: each connected one's name, how it's signed in and Disconnect; then Add provider, which opens the list
  to pick one from (its search's ×, as Escape, goes back; with none connected, the list's always there), then the one
  picked's ways of signing in (its back button, as Escape, goes back to the list, what was typed dropped; Connect,
  alone, at the right). Configurations has, after Ask before running commands or changing files, the view each kind of new
  chat starts in, picked as a chat's is (`ModeChoice`: its pill, Chat view or Spec view, at the row's right as a switch is,
  its list lined up with its right): Swarm Manager default (Spec view at first; where the one mode new chats all started in
  was saved, as that was), Agent default and Reviewer default (Chat view at first); a chat's own (`ModeSwitch`) changes it
  after. Then Cancel stale PR reviewers, a switch (on at first), its words' tooltip "Cancel a run if a newer commit is created"
  (PR reviewers). Configurations ends with Version: the app's, and Check for updates, which looks now (Checking…,
  then Up to date, or the one found: Downloading 0.2.20… or 0.2.20 is ready), Update in its place once one's found, as
  the sidebar's update button does.
- **Teams**: the word is always team, never org (the database's tables keep the name orgs). A new account starts as the
  owner of its own team, "<first name>’s team" (Mathew’s team), not a personal account; anyone can make another (Settings
  › Team, New team), as its owner. An invite link joins the team it's for, as a member; a team joined in the browser
  is the one shown once the window's back. Every task is in the team it was made in (the one shown then; an agent's or a
  reviewer's, its task's), and the app shows the team shown's tasks alone, yours and the others' alike: every board, the
  sidebar, a task's page. Switching team shows that team's. A task with none (made before tasks took a team, or signed
  out) takes the team shown when it's next known.
- **A chat's messages** (chat mode, the default for new chats): what a task was asked is its first message, a message as any
  other (`.message`: a bubble, every line, as typed; past ten lines, folded there as Claude's are, fading out into the
  bubble over its last two lines, See more under them, a ghost button, opening it all, See less folding it again, measured
  before it's drawn so it never shows unfolded first), the name typed with it in the task box atop it, bold, no bigger
  (`.message-title`; the agent gets it first). There's no spec and no note in chat mode, anywhere: a reviewer's
  instructions are its first message too (and what's typed to it later, more of them). Every agent a chat's agent starts with the
  agent tool is a background agent (in words the user sees: none's called a subagent), its reply waiting on one started
  without run_in_background. One in the background (the agent tool's run_in_background) reports as it ends, in either mode, as a task's agent does to its
  Swarm Manager (A task): a message of the app's, not the user's (`main/agent/reports.ts`), "[agent report] Background agent
  Read the docs finished" (or failed), then its background task and its report quoted, which starts the chat's next turn,
  or, while it's replying, comes once it's done, unless task_output gave it the report since (that reply stopped by the
  user, it waits for its next); none for one stopped (task_stop, its chat archived or deleted). A command its agent ran in
  the background (bash's run_in_background) reports the same way when it ends on its own: "[agent report] Background command
  "npm test" failed (exit code 1)" (finished, with exit code 0; was killed, and by what signal, if one ended it), then its
  background task, all of its command if that line cut it short, and the last 30 lines of what it printed (no colors, its
  project's secrets hidden); a preview's server too, once it served (A preview). In Chat view, the same line as a task's
  agent's report. A command that runs away (an agent's, in the background or not, or a preview's server: past 256
  processes, or half the computer's memory, counted every 5 s, `main/runaway.ts`) is stopped at once, all of it, the end of
  what it printed saying why ("[Stopped by the app: it was running 412 processes using 19.6 GB, past its limit …]"), so
  one can't take the computer down (a dev server once spawned thousands of workers, 156 GB). A command's watched till
  nothing it started is left, not just till its first process ends (a dev server outlives the npm that started it):
  stopping it (task_stop, a preview made again, its chat archived) stops what's left too, asked to end, then made to 5 s
  on if any of it's still there; and what's left ends with the app. A command the user runs from a reply (a one-line ```bash block's ▶) is typed into the terminal beside
  the chat, never into a command running there (Couldn’t run the command, "The terminal’s running a command.", instead). The
  terminal's shell marks where each command's output starts and ends (OSC 133's C and D, from its own hooks, the user's
  startup files read as before: zsh's through a ZDOTDIR of the app's whose .zshenv puts theirs back, bash's through an
  --init-file that reads its startup files as a login shell would; `main/shellMarks.ts`). Once one run from a reply ends,
  its chat has a message of the app's, "[terminal] Ran npm test in the terminal (exit code 1)", then the last 200 lines of
  what it printed, as the terminal showed them, which the agent reads with the user's next message: it starts no turn (one
  that ends as the chat replies comes after that reply). None for what the user types in the terminal, nor from a shell that
  doesn't mark commands (fish, PowerShell, bash before 4.4). In Chat view, a line as an agent's report is (`Fold`,
  `.terminal-ran`: `SquareTerminal`, "Ran npm test in the terminal", its exit code too unless 0) that opens to what it
  printed; no item in Spec view.
- **The team switcher**: once there's an account, at the sidebar's top, a row with the team picked's letter (`.mark`) and
  name, and `ChevronsUpDown` (14, `--muted`: as the Projects heading's +, on the same line, 9 in from the row's end, as from its background's top and bottom) at its right; it opens a menu under it, its right edge at the row's, as wide as what's in it (200 at least, not the row's width) of the account's teams (Owner, `--faint`, beside
  those they own; the one picked by its background) and, after a separator, Invite people…, which opens its dialog
  (Invite people). The team picked is whose shared tasks the Kanban shows, where tasks shared from then on go, and the one its
  invite link joins.
- **Settings › Team**: every team the account's in (that it owns or was invited to), in the team switcher's order, each
  16 under the one before it; each its rows as every setting's, what only its owners can do there for its owners alone:
  Name (an input for its owners, saved on Enter or leaving it; else its name, and Leave, which asks first), Invite link (a
  Copy field, and for its owners Reset link (`RotateCcw`), which asks first: "Reset the invite link?", "The current link stops working."), then a row per member, Members the first one's label (their
  Avatar and name, then their GitHub login and Owner, `--faint`; Remove, for its owners, which asks first). Every team's
  members and link are read as its teams are known, so the page opens whole. Last, a little apart, New team
  (ghost), which becomes an input for its name: Enter makes it, theirs, and shows it. Void's servers out of reach (no teams read): a line, `.empty`, Teams
  aren’t available right now.
- **Someone else's task**: what its row on the Kanban opens, only to read: its title bar (its project › its title), then a bar
  with Swarm Manager and its agents' tabs (no ×,
  no +), its spec's items without their buttons, or an agent's chat; no input box and no column beside it.
- **The team's work, to an agent**: signed in to a team, a chat's agent reads its shared tasks' chats with the user's own
  (`main/teamChats.ts`, `agent/history.ts`): the chats, by who, team, project, branch, status, kind, title, or since and
  until when (`list_chats`), what was said and run in them (`search_chats`), and a chat's messages with its tool calls,
  paged (`read_chat`); of the team the task is shared with, unless it asks for every team the user's in; never the chat
  itself, nor a team the user isn't in. They ask no one: their calls are lines as any other's, `MessagesSquare` their
  icon (Listed the team's chats in …, Searched for "…" in chats, Read a chat). Before it first changes
  anything for a task in a repository on GitHub, it checks that no teammate is on it already (Settings › Skills' Check
  for overlap, the user's to change): the same thing, it asks first (its question's card: go ahead, or stop); only
  related, a line, and it goes on; nothing, it says nothing of it.
- **The sidebar's top and bottom**: at its top, the team switcher and New task (`SquarePen`); at
  its bottom, Settings, the update button, while there's one, over it. New project (Projects' +) opens a menu (as
  right-clicking or double-clicking under the projects does): Existing GitHub Repo (E), New GitHub Repo (N); then, under a
  line, Existing folder (O: the system's folder picker, any folder, a repository or not) and New folder (F: made in the
  projects' folder, no repository on GitHub). Existing GitHub Repo lists, in the menu's place, the repositories suggested
  (the input box's project picker's, `Folder` their icons), then Choose folder… (`FolderPlus`, the system's folder
  picker), which it opens at once when none are suggested. New GitHub Repo and New folder then name it, in a row under the projects; named, its row
  is there at once, as a project's, and its Kanban, quiet until it's made.
- **An update, ready**: a small round button over the sidebar's bottom rows (New project, Settings), at their right (centered on the rows' ⋯, in a
  row's height), in `--text` with the page's color for its icon, named by its tooltip.
- **Loading**: as the window opens, if what it first shows takes more than 300ms to read, the window, empty, and in its
  middle the Braille cube (in `--muted`), fading in over 0.3s. Shown 600ms at least, it fades out (0.2s) to what's drawn under it.
- **The Welcome screen**: getting started, until a Void account's signed in and it's been gone through on this
  computer; always dark. The cube in dots with the V through it (the brand's Halftone, dark, through, in `--faint` to
  `--text`) bleeds off the window's right and fades out toward the words, none of it under them or within 40 of them: a
  column 400 wide, 120 from the left (360 wide, 40 in, in a window under 860), centered down the window. A step at a
  time, each its title, 16 under it its words in `--muted`, 32 under them what it asks, its fields and buttons all
  large, 8 apart. The account step opens on signing up: its title ("Welcome to Void"), its words, then Continue with
  Google (primary, Google's G before its words), "or" in a divider, the email field, then the password field and Create
  account (primary) side by side, all as wide as the column; and 16 under the form, in its middle, Already have an
  account? Log in (`--text-md` in `--muted`, Log in a link). Logging in is the same, its words saying so, its button
  Continue, Forgot password?, a link, in the middle 8 under them, and Don't have an account? Sign up under it. Its
  code's step says "A code is on its way to" the email. Then AI connections; GitHub isn't a step: it's asked for where
  it's used (Connect GitHub). A step that's a field and its button (a code emailed, a new password) has them side by
  side; one that's only buttons, its primary one first. What else a step can do (Send it again, Back) is ghost buttons 12 under it, the first one's words
  in line with the fields; Back, and Cancel while Google's open in the browser, go back to where they came from. An
  error is an error popup. AI connections is the Plugins page's step (Connecting plugins, in the first run) as it draws
  itself; taller than the window, it scrolls in the column, 40 from the window's top and bottom. From one screen to the
  next at once, no fade. Only its top, the title bar's strip, moves the window.
- **A name being made into something** (a new project, which can take a few seconds): its row keeps the name, a spinner
  (14, `--muted`) at its right, until the row it makes takes its place.

## Website articles

The website's blog uses the site's existing dark background, text and muted color roles. Its shared reading tokens live
in `apps/site/app/globals.css`: a 720px reading column with 24px side insets, 16px body text on a 28px line, 32/40px
article titles, 24/32px section headings, 20/28px subheadings, and 14/20px captions and dates. Spacing follows the 4px
grid. Images retain their source aspect ratios, fit the column, and use the site's 8px corner token. Diagrams retain
their white background for legibility. Navigation is text, and article listings use lines rather than cards.

## Checking a change

Its sizes, corners and type are tokens; it uses the components above; its words sit on whole pixels; what's scrolled to
is clear of its area's fades; it looks right light and dark. After a build, `node apps/desktop/scripts/tour.js <folder>` captures every screen, light and dark, to look over.
