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
  `scroll-padding-block`), never under it. Checks measure it.
- **Nothing waits to show.** What's made (a chat, a task, an agent, a project) shows at once, as it will be: its row, its
  tab, its page with its title, which is quiet (`.page-loading`) until it's there; a task started moves on the Kanban at
  once. Never a spinner in the sidebar, a busy input box, or a screen that waits.

## Tokens

### Color

Each color is a role, light and dark. Use the role, never a value. Agents' visuals get the same names (`Widget.tsx`), so
they're kept.

The grays are cool and neutral, and the accent is the text's own color (black on light, white on dark), so the only
colors on a screen are the ones that mean something: green and red for added and removed, orange for waiting, blue for
new, and GitHub's for pull requests.

| Role | For |
| --- | --- |
| `--bg` | The page: the chat, panes, dialogs |
| `--sidebar` | The sidebar |
| `--input` | What floats over the page (menus, popovers) and fields |
| `--bubble` | Fills in the page: the user's messages, counts, a request's buttons' strip |
| `--hover` | A control or row pointed at |
| `--selected` | The row or tab shown; a menu's highlighted item; a pressed toggle; a button pointed at in a row that is |
| `--border` | Every line and outline |
| `--text` | Text |
| `--muted` | Secondary text: details, descriptions, inactive tabs, icons in rows, empty states |
| `--faint` | Hints: placeholders, keys, timestamps, section labels |
| `--accent`, `--on-accent` | The one primary action on a screen; links; what's checked or on; the outline of a field being typed in |
| `--danger`, `--on-danger` | Deleting; errors |
| `--added`, `--removed` | Lines added and removed; tests passed and failed |
| `--busy` | Waiting on the user, or a reply going |

Pull requests (`--pr-*`, `--banner-*`), files' icons (`--seti-*`) and code (`--tok-*`) keep their own colors: GitHub's,
VS Code's and GitHub's. PR Reviewers (`--bot-red`, `--bot-orange`, `--bot-yellow`, `--bot-green`, `--bot-teal`, `--bot-blue`,
`--bot-purple`, `--bot-pink`) have the color their makers pick, one bot to a color in a project: on their robot, their
badges and the tag their comments start with.

### Type

The system font, `--ui-font`; code in `--font-mono`. Seven sizes, each with its line for text that wraps. One line of text
in a row is centered by the row on the page's 1.45, which, with words beside icons lifted 1px, puts its lowercase letters
on the icons' middle.

| Size | Px / line | For |
| --- | --- | --- |
| `--text-xs` | 11 / 16 | Section labels, counts |
| `--text-sm` | 12 / 16 | Secondary lines: paths, details, tooltips, keys, code in the UI |
| `--text-md` | 13 / 20 | Everything else: rows, menus, buttons, fields, settings |
| `--text-lg` | 14 / 22 | Reading: messages and the input box |
| `--text-xl` | 15 / 22 | Titles: a dialog's, Settings', a pull request's; a message's second heading |
| `--text-2xl` | 18 / 26 | A message's first heading; the Welcome screen's words |
| `--text-display` | 56 / 60 | The Welcome screen's title, tracked in (`--tracking-display`) |

Weights: 400; `--weight-medium` (500) for a section label, a bar's title, a primary or danger button; `--weight-bold`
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

Icons are lucide's, their lines 1.75 wide (`LucideProvider`, in `main.tsx`): 16 in bars and icon buttons, 14 in rows,
menus and buttons with words, 12 for a × or a chevron. A setting's row is 36.

### Space

Content in a pane is inset `--inset` (16); a row's words are `--inset-row` (8) in from its edge, so a list's words line
up with a bar's title. Between buttons with words, 8; icon buttons, 2 to 4; groups of rows, 12; rows in a list, 2.

### Elevation

`--shadow-sm` for something dragged, `--shadow-md` for menus and error popups, `--shadow-lg` for dialogs. Anything raised has
a 1px `--border` too. A tooltip has none: it sits 6 from what it's on, and a shadow would fall on it and darken it.

## Components

### Button — `.button`

28 tall, `--radius-sm`, 12 in, its icon (14) 6 before its words.

- `.button`: outlined in `--border`; `--hover` when pointed at. The default.
- `.button.primary`: `--accent`. One on a screen, for what it's for.
- `.button.danger`: `--danger`. Only to confirm deleting.
- `.button.ghost`: no outline, words in `--muted`, pointed at or not (nothing darkens on hover). Actions in a bar, or over a list.
- `.small` (24 tall, 8 in) beside a list or in an error popup; `.large` (32, 14 in) in a dialog or alone under a chat.

Disabled: 40%. One whose tooltip says why is `aria-disabled` instead, so it can
still be pointed at.

### Icon button — `.icon-button`

28 square (`.small`: 24), `--radius-sm`, its icon in `--muted`; `--hover` behind it when pointed at, its icon's color as
it was (pointing at a thing, or its tooltip showing, never darkens it: not a row's ⋯, nor a tab's or a chip's ×);
`--selected` while pressed (`.on`, its icon then `--text`) or its menu's open. Always named by a tooltip (`Tip`).

### Field — `.input`

28 tall, `--radius-sm`, outlined in `--border` on `--input`, 8 in, `--text-md`; its placeholder `--faint`; its outline
`--accent` while it's typed in. Growing to more lines, its padding keeps one line 28 tall. `.large` (32 tall, 10 in) beside
a large button. A list's search (`SearchField`, `.command-search` around a `.command-input`: a provider's and the
plugins', in Settings; a model picker's) is one field everywhere: its outline stays `--border` while it's typed in (it's
what's typed in, on its list), and its × is inside it at its right (a small icon button, 12), as far in from its end as from
its top and bottom (2), what's typed stopping short of it: Cancel where the search closes its list (a provider's), Clear
while something's typed (the plugins'). Never the browser's own search ×; no Cancel button besides.

### Copy field — `CopyField`, `.copy-field`

A value to copy (a team's invite link), as shadcn's input group with a copy button has it: a read-only Field, cut short at
its end, Copy inside it at its right (a small icon button, 14, "Copy" its tooltip), as far in from its end as from its top
and bottom (2), what's shown stopping short of it; over the field, the text cursor. A click on the field or on Copy copies
it: its words picked out, Copy a check then "Copied" (`--text-sm`, 4 apart, 6 in) in `--added` for 1.5s, over the field's
end. No Copy button besides. Come to from Invite people…, it glows (Glow).

### Glow — `.glow`

Where a page's opened to show one thing (Settings › Team's invite link, from Invite people…): it glows twice as the page
shows, a ring of `--accent` at 20% (gray in light, pale in dark, as it's outlined) spreading to 4 round it and back, 0.8s
each, eased, then it's as it was. Only then: come to any other way, it doesn't. Where motion's turned down, the ring's
there as long, still.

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

### Option — `.option`

A choice with a checkbox before its words (bringing other apps' servers over): its name, and under it a detail
(`.option-detail`, `--text-sm` in `--muted`, wrapped), 4 by 8 in, the checkbox on the name's middle; `--hover` when
pointed at, and clicking anywhere on it toggles it.

### Switch — `.switch`

Something on or off, changed where it is (Share analytics): Radix's Switch, 32 by 18, `--radius-full`, in `--selected`,
its thumb a white circle 14 across, 2 in from its left; on, `--accent`, its thumb `--on-accent` at its right, sliding there
in 0.15s. In a setting's row it's at the row's right (`.setting-switch`, the whole row its label).

### Pill — `.pill`

A picker's button where there's no room for a field (the model, the effort, a worktree): 28 tall, `--radius-sm`, its
icon and words in `--muted`; `--hover` when pointed at or open. Its list is a select's (`Picker`), or, where one of its
entries leads to more (the project picker's New project), a menu's (`PillMenu`): the same, 6 under it, at least as wide,
the one picked checked, the focus back on it once one's picked.

### Bar — `.bar`

32 tall over its 1px `--border`. A page's top bar is its title bar: Back first, where there's somewhere to go back to,
then its title (`.bar-title`, 500) and a detail (`.bar-detail`, `--muted`) at the left; nothing else to click, and it
moves the window. What's clicked goes in a bar under it, the same: the page's tabs at the left, its actions (`.bar-actions`: icon buttons and ghost buttons, 4
apart) at the right; over a chat, the column beside it has its tabs in that row too, under the title bar, which spans
both. A page with nothing to click has its title bar alone (the Kanban, Plugins). Where nothing's in a bar, it moves the
window.

### Project › title — `.crumb`

A page opened from another in the main area (a task from its project's board) has Back at the very left of the bar under
its title bar (`.bar-back`): an icon button (`ArrowLeft`, 16), its tooltip naming where it goes ("Back to void"; a
chat in no project's, "Back to No project"). Its title bar starts
with its project's name (`.crumb`; No project's chats, "No project") just as its board's title bar has it, in the same
place, the same size and color (as Linear has a project's name over an issue), a rounded `--hover` behind it when pointed
at, as it's clicked; then a chevron (`ChevronRight`, 14, `--faint`), then its title, cut short with an ellipsis before
the project's name is. Back, the project's name, or its row in the sidebar (or ⌘W) goes back to its board. The tab bar
under it starts with Back, then the page's tabs.

### Spec note — `.spec-note`

A chat's spec (Chat mode), at the very top of the chat and part of it: what it says, set off by a thick rule at its left
(3, `--border`; `--text` while it's written in), as a quote in a document is, no box, label or button; written in where
it is: its height its text's (`--text-md`), up to 240, then scrolling; "What it should do" while it's empty. Saved once
it's left (a click elsewhere, or Escape), and the agent told the lines that changed, as a save in the user's editor tells
it; while it's written in, the file's changes don't overwrite it.

### Just me — `.board-ghost`, `.task-share`

Every task in a project on GitHub (its folder's origin there: the only ones sync sends) is shared with the team, unless
it's made in Just me (not "incognito" or "private": nothing's deleted or kept from anything, it's only not shared): that
project's board's ⋯ has Just me (checked while it's on), for the next task sent
from its board: sending it turns Just me off again. While its board shows in Just me, the whole window is violet
(`.app.incognito`: the page, the sidebar a shade deeper, the lines, the input box, hover and picked rows all of that hue,
nothing plain white or black) and a person (`User`, 14, `--muted`) is after its name, its tooltip saying the next task
isn't shared with the team. Each task's row says who sees it, quietly, after its title (`.task-share`, 14 wide,
`--faint`): the team (`Users`, "Shared with your team"), or just them (`User`, "Just you: not shared with your team"). A
task that's never shared, in a project not on GitHub or in no project, says nothing, its board has no Just me (nothing
there to keep from the team), and its board's filters count it as only yours.

### Tabs — `.tab`, `.tab-bar`

Words (and an icon) in `--muted`, `--text` when shown; the one shown underlined 2px. Pointed at, a tab looks the same:
nothing darkens or gets a background; only its × shows, where it closes (it's there only while the tab's pointed at or has
the focus, its room kept meanwhile so nothing moves). A bar's tabs are its
height; a pane's own, in a `.tab-bar`, are 28 over its line. Each tab (and its ×) shows the pointing hand; the bar behind
them, the arrow. A tab that closes has its × (18 square) at its right, 6 past its words, nothing behind it, pointed at or
not. A count after a tab's words is a `.count`. A header tab's words are as wide as they are rounded up to a
whole pixel, so whatever follows the tabs (a task's +) sits on whole pixels, whatever the tabs say.

### List item — `.list-item`

Every list's rows are these, as the sidebar's (`.row`) and a menu's are: 28 tall (`.compact` 24, `.large` 32),
`--radius-sm`, its words 8 in, an icon (14, `--muted`) 8 before them, a detail after them (`.list-detail`, `--text-sm`
in `--muted`), when at its right end (`.list-time`, `--text-sm` in `--faint`), buttons at its right (`.icon-button.small`). `--hover` when pointed at, unless it's disabled (it has
nothing to open); `--selected` when it's the one shown. Rows in a list are 2 apart. The sidebar's rows touch instead: each
6 taller (34), its background 3 in from its top and bottom, so they seem 6 apart with no space between them that's no row's.

### Hover buttons — `.row-buttons`, `.row-button`

A row's ⋯ (and the other small buttons at its end: a changed file's Edit file, a plugin's Retry): 24 square, shown on
hover (and while its menu is open), their space kept while hidden. The last one is as far in from the row's end as from
the top and bottom of the row's background: (its height − 24) / 2, so 4 in a sidebar row's (32: Projects' + too), 5 in a
Kanban task's (34), 2 in a changed file's header (28) and 4 in a plugin's (32). An icon alone at a row's end (the team
switcher's chevron) is placed by the same rule, its middle on the ⋯' column.

### Avatar — `Avatar`, `.avatar`

A person, where it says who (a board task's maker, its name its tooltip; a face in a facepile): their initials, one or two (`--text-2xs`
600, in white), on a circle 20 across in a soft color picked by their name (`hsl(hue 45% 55%)`), so the same name always
has the same one. Everyone, where a person could be picked and none is (the board's who-made-them filter): E on
`--added`, green, never anyone's color.

### Provider icon — `ProviderIcon`, `.provider-icon`

A model's provider (the model menu's filter): its logo (Lobe Icons; GitLab's, Simple Icons'), 14 square, in the color of
what it's in, by its ID (models.dev's providers', the coding agents', Hermes's NousResearch) or the start of it, its
`<title>` taken off; one with none known (Pi's is another Pi's), its name's first letter (`--text-xs` 500) on a square of
`--bubble`, `--radius-xs`.

### Task row — `.task-row`

A task on its project's board, as Linear has one: a row 36 tall at least (`--text-md`), as wide as its group's heading,
its title in where that heading's name is, its ⋯ as far in from its end as from its background's top and bottom (Hover
buttons), every row's columns the same, 10 apart: its title, cut short, then its pull request's number (`.tag`); nothing says why it waits on you, nor where it is
(its group's heading does: Needs you). Then who sees it (14: Just me),
who made it (their Avatar alone, their name its tooltip), when it last changed (32, at its right, `--text-sm` in
`--faint`: "now", "5m", "3h", "2d"), and Start (a backlog task's: `Play`, its tooltip only "Start") and its ⋯, at its right,
shown on hover only. A task's subtasks are rows of their own right under it, whatever group theirs would be, 20 past its title: a
branch (1px `--border`, rounded) from under its title down and across, then their own state's icon where it isn't their
group's. Its background (`--hover`, `--radius-md`) is 1 in from its top and bottom, the rows touching. In its group, in
the order the team dragged them into (each task's rank; a shared one's in the cloud, the same for everyone), those not
dragged yet first, newest first. Dragged by its row (5 along first, so a click still opens it), a copy of its row goes
along its group with the pointer, lifted over the rows it passes (`--bg`, a `--border` line, `--shadow-sm`), while it,
its subtasks with it, waits dimmed (0.4) where it'll land; let go, it stays there. ⌘-click picks a task (or takes it
back), ⇧-click every one from the last picked, in one group, `--selected` behind them; dragging one of them takes them
all, as one: the others picked fold into it, out of the list till it's let go (so only the rest make way, none of them
for each other), and land with it, in their order; its copy is its row alone, with how many go (a Count where its title's
in from). Esc, or a click elsewhere on
the board, lets them go. A click with neither opens the task; right-clicking it, or its ⋯, gives its menu: Merge
branches (while its agents' branches have work it hasn't), Open in (the editors installed, then Finder; never the
system's default app), Copy worktree name, then Rename (its name typed in place), then Archive, Delete…; a chat's with no
worktree (and a subtask's): Rename, Delete…. Nothing is read or unread. Start puts a
backlog task into the swarm it belongs to (the task going on in its project whose title and spec it's most like: the
model's pick, else the most words they share, two at least), as a subtask; with none like it, a task of its own, in a
new worktree. Either way its agent starts on it.

### Segmented — `.segmented`

Icon toggles joined in one quiet frame (1px `--border`, `--radius-sm`), as a filter: each 22 square, `--faint`; the one
on in `--selected` and `--text`; clicking the one on turns it off. Each has its tooltip.

### Facepile — `.facepile`

People as up to three faces (Avatar), the first on top, each tucked 5 under the one before it with a 2px ring of `--bg`,
then "+N" (`--text-sm`) for the rest: a button, `--hover` when pointed at or open, its menu everyone (Everyone, then each
one, scrolling past 420), the one picked checked; while none's picked, Everyone's Avatar (E) alone, so it's never
taken for your own face; while one's picked, their face first, the others faded (0.35).

### Page loading — `.page-loading`

A page whose content is on its way, quietly: in its middle, `LoaderCircle` (14, spinning) in `--faint`, shown only once it's
taken 0.4s (most don't), fading in over 0.3s; no words, and nothing else on the page or its tab says it's loading.

### Caret — `Caret`

What folds has a caret (`ui/Caret.tsx`): a chevron 12 wide in `--faint`, pointing right while it's folded and down while
it's open, after its name. In a chat, what opens (a run of tool calls, a compaction) has the
same chevron before its words, turning down as it opens, as has a group's heading on the board, at its left. A spec's
item has its chevron at its very right, pointing down, turning up as it opens; opening shows all its words and its followups (no line of their own), its height growing to
theirs in 0.15s, and closing shrinks it back the same way. Mark as done closes it as it's pressed, its followups with it
(though the agent had marked it done already), as does its turning done.

### Section label — `.section-label`

Over a group of rows, naming it: `--text-xs` 500 in `--text`, as dark as they are, 8 in.

### Divider — `.divider`

A page's part's name, over it (Settings' sections, the Plugins page's): a row 36 tall, its words at the left,
`--text-sm` 500 in `--text` (as dark as the rows it names), then 12 after them a line, 1px `--border`, through the row's
middle on to the right. `.divider.middle`, a word between two ways to do something (the Welcome screen's "or"): its word in
`--muted`, in the middle, and from either side to 12 short of it a line. `.divider.bare`, its words alone, no line (the
Kanban's groups, PR Reviewers).

### Count — `.count`

A number after words (a tab's, a menu choice's tag): 18 tall, `--radius-full`, `--text-xs` in `--muted` on `--bubble`.

### Link — `.link`

Words in `--accent`, underlined in `--faint` 3px under them, the line in their color when pointed at: a reply's links,
the files it names, a search's results. On a button, one that acts in place, without a button's box: the Welcome
screen's Forgot password?, Sign up and Log in. A chat a reply links (`.chat-link`: `[its title](void-desktop://chat/<id>)`, as
a task's agent links its subagents): the sidebar's icon for it (`Bot`, 12) 4 before its words; clicking opens the chat,
as its row does.

### Menu — `.menu`

Radix's menus, selects and context menus, and cmdk's lists: on `--input`, outlined, `--radius-md`, `--shadow-md`, 4 in.
Its items (`.menu-item`) are list items with `--radius-xs` corners, `--selected` when highlighted, a key that picks one at
the right in `--faint` (in a submenu too). The one picked, or on, a check at its right (`Check`, 12, `--muted`, 8 in),
in every menu and select alike. Groups are split by `.menu-separator`, and named, if they need it, by a `.menu-label`
(`--text-xs` in `--faint`, its weight the items'; a menu's `heading` entry), as the project picker's Suggested is. An
item can lead to more in the menu's own place (its entries change, it stays open), as Existing GitHub Repo does, or
beside it (a submenu, a `ChevronRight` at its right), as New project does in a menu of other things. A submenu opens
at its menu's right, where there's room in the window, else at its left. On a chat's page with the browser beside it (a
view drawn over the page, which would hide them), a menu and a tooltip stay in the chat's pane instead.

The model menu (`ModelPicker`), in `--text-sm`, its rows and search 24 tall (`.compact`'s), one size, 240 wide and 280
tall (or as tall as there's room for), whatever's picked: its models, scrolled if need be, fill what's over Effort and
Fast, no provider's name over its models (its icon in the column says whose they are; a screen reader still hears it), a
separator between one provider's and the next's. With more than one provider, their icons (Provider icon) in a column at
its left, All providers (`LayoutGrid`) first, each an `.icon-button.small` named by its tooltip (at its left), a line
(1px `--border`) between it and the rest; one clicked, its models alone (its button `.on`), the picked model's
provider's as it opens; All providers, every one's, as typing into its search turns on (a provider clicked after, that
one's). A model's name cut short, pointed at, is said whole in a tooltip (`Tip`'s `cut`). After a separator, what the
one picked can be told, always there, disabled (40%) where it can't be: Effort, its level beside it (`.menu-value`;
Default where none's known, an agent's own), a small menu (`.effort-menu`, 112 wide) of the model's levels, opening
upward, its last level with Effort, the one picked checked; then Fast, a checkbox item with a lightning bolt (`Zap`, 12)
where a check would be, filled while it's on. Both are kept for the model, and its pill says them after its name: its
effort, where it has levels (picked, else its default), then the bolt, filled, while Fast's on: "Claude Opus 5.5 High
⚡". It opens as far left of its pill as Effort's levels need, to open at its right. A model, a level or Fast picked, the
menu stays open: it closes only when clicked off (or on Escape).

### Tooltip — `.tooltip`

`--text-sm` on `--tooltip`, 4 by 8 in, `--radius-sm`, no shadow (Elevation); a shortcut after its words at 60%. Every
tooltip is one of these (`Tip`), never a native one: no `title` attribute (an iframe's, for screen readers, is none), no
SVG with its own `<title>` (a logo's taken off). `Tip`'s `cut`: only while what it's on is cut short (an ellipsis),
saying it whole (a model menu's long name).

### Dialog — `.alert`, `.modal`

Radix's. Centered on whole pixels, on `--bg`, outlined, `--radius-lg`, `--shadow-lg`, over a dimmed page. An alert is
400 wide, 20 in: its title (`--text-xl`, 600), what it's asking (`--muted`), then its buttons at the right, 32 tall,
Cancel first. One that asks for something has it between (`.alert-body`): a command to read (Code), labeled fields, 16
under its words and 12 apart.

### Page — `.page`

The whole window, in place of the app (Settings), nothing dimmed: Radix's Dialog, so Escape closes it as Back does, once
there's no step back to take in it first (a provider being connected: from its form to the list, then out of it). At
the left, where the sidebar is, as wide and on `--sidebar`, a column of what's in it as list items: Back (its arrow, 14,
in `--muted`) at the top, 12 over the rest. Beside it, what's chosen. Both start under the title bar's
height, and only that moves the window.

### Braille cube — `VoidBraille`, `.void-braille`

The brand's Braille cube (`brand/void-logo/ascii`): the Void cube in Braille dots, tumbling (held as the icon a moment,
then turning once and settling back, 3.2s a loop), drawn as round dots, each cell as bright as its gray, in the color
around it, as far as its dots reach; still, as the icon, for reduced motion. Large, on the opening screen (Loading,
below): six cells tall, its dots 3 apart, 72 by 78 (`assets/void-braille.json`). Small (`<VoidBraille small />`), where an
agent's at work: two and a half, its dots 1.5 apart, 15 by 18 (`assets/void-braille-small.json`). Both made by
`make-spinner.mjs` there (`--size 2.5`, the small one). Lucide's `LoaderCircle` spins everywhere else.

### Working — `Working`

Under a spec while its agent works. The plan it keeps for this reply, if it has one: its steps in a box, as a checklist's
are, not opened or closed. Under it a line: the Braille cube, small, under the plan's icons; what the agent's doing, in
`--muted` (the tool it's running as its line says it, "Editing cart.ts"; "Waiting on you" while a request holds it; else
"Thinking"); and how long the reply's been going, in `--faint` ("11m 14s"). Under that, under its words, "N subagents
running" in `--faint` (`--text-sm`): its own and a task's branches' agents. With no reply going and subagents still at
it, that line alone, by the cube.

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

Content set apart in the page (a tool call, a todo list, a pull request's comment): outlined, `--radius-md`; a head 28
tall with its icon (14) and words in `--muted`.

## Layouts

- **The window**: the sidebar at the left; the chat, with its bar; the panes beside and under it, each with its bar. The
  bars line up across the window.
- **The sidebar**: at its top, the team picked (its letter on a square in `--text`, then its name; its menu: the teams,
  Invite people…) and New task (⌘N, shown on hover at its right: the board of the project shown, else the first, else,
  with no projects yet, every project's (All projects, as the app opens then too), its box ready to type in). Then
  Projects, a heading that's a row of its own, as tall as a project's (its words `--text-xs`, `--faint`, in
  capitals, where the projects' names start; the whole row a button but its +: clicked, every project's tasks on one
  board, "All projects", each row with its project's name (a `.tag` at its title's column's right end, every row's lined
  up there), and the task box as every board has it, with a project picker
  right of its worktree's (a pill, as that is, `Folder` and its name, or `X` and No project; its list the projects, each
  with `Folder`, then No project, then New project, `+`, whose menu, Projects' +'s, opens beside it, what's chosen there
  done as from the +; then, under Suggested, the repositories suggested, `Folder` their icons, one picked a project at
  once and picked, what's typed going with it): at first the
  project a message was last sent in (else No project), what's sent there going in the one picked; picking one keeps the
  board, and the worktree picker lists its worktrees; the row's `--hover` behind it pointed at,
  `--selected` and its words `--text` while that board shows, as a project's row) with + at its right (New
  project's menu: Existing GitHub Repo, New GitHub Repo, Local), and under it a row per project: its name alone (no letter,
  where the heading's words start), nothing under it (its tasks are on its board); clicked, its
  board; picked out only while its board shows (in one of its tasks, the title says which project); double-clicked, its
  name typed in place (as every name is: no box or background, its text where it was, all of it picked out to type
  over, as Claude renames); dragged, it moves among the others. Its menu, right-clicked or from
  its ⋯: Rename; Settings… (the project's own settings, in a modal); Remove…. While there are chats in no project, No project is a row under the projects,
  as theirs. At the bottom, Settings. Plugins is in Settings.
- **A pane**: its bar, then its content inset 16, or a list inset 6 so its words line up with the bar's title.
- **Nothing in a pane**: `EmptyState`, in its middle.
- **The board** (`Kanban`): a project's home in the main area, which its row in the sidebar opens, as Linear's is. Its
  title bar as a task's (`.page-title`, 44 over its line, its words level with the window's buttons): its name (No
  project's: "No project", `--text-md` 500) where a task's title bar has its project's, as big; double-clicked, typed in
  place; while Just me's on, a person after it and the window violet; nothing at its right; that bar moves the window.
  Under it, its header, every board's, with tasks or none: at the top right of its column (as far in as its tasks), kept
  there as they scroll, its filters, quiet, then a project's ⋯ (Settings…: the project's own settings; Just me, checked
  while it's on); as tall without its ⋯ (All projects', No project's), so every board's tasks start as high. The filters:
  who sees them (Segmented: `Users`, "Only shared with your team"; `User`, "Only you": a task in no project is only
  yours), then Filter by creator (Facepile, Everyone's E at least; its menu, Everyone and each one who made a task
  there). With none, "Send a task to get started" in its middle (Empty); with none left by its filters, "No tasks match"
  in its first heading's place, its words where that heading's name would be (`.empty`). Under it, scrolled, a column at
  most 1100 wide in the middle (28 in at least), its tasks (Task row) from the top, in groups, each its heading over
  them, a row as they are (36 tall, as wide, its background 1 in from its top and bottom, `--hover` pointed at; 16 under
  the group before it, right on its rows), a button that folds or opens it, nothing of it out in the column's margin: 8
  in, its caret (Caret: right while it's folded, down while open), its state's icon (14, its color; a row has none of
  its own), its name (500) and its count (`--faint`); its rows' titles start where its name does: Needs you
  (`CircleAlert`, `--busy`), Working (`Timer`, a stopwatch, still, `--muted`), Ready (`CircleCheck`, `--added`), In PR
  (`GitPullRequest`, `--pr-open`), Backlog (`CircleDashed`, `--faint`), Done (`GitMerge`, `--pr-merged`; folded at
  first). No column names, no tabs; the column beside it doesn't show. Under the column, kept at the bottom, the task
  box, as wide (`--text-md`): one line at first. ⇧↩ (a second line) or its arrows (`Maximize2`, two at an angle, at the
  bottom left under it; its tooltip "More details ⇧↩") opens it out, growing up into place, nothing in it jumping (one
  grid either way: the description to a few lines, the choices in along its bottom; Send stays at its bottom right; the
  description as wide either way), and folds back the same way. No name's asked for: a task's made at once, its first
  line its name, and a moment later the default model's (two to six words, a coding agent's in a turn with no tools)
  takes its place, typing itself in where it shows (its row, its page's title: left to right, 25ms a letter, 0.8s at
  most; none where motion's turned down); a name typed since (Rename) is kept. Opened out: the description a few lines
  at least, and along its bottom by Send: what it makes (Makes: Run mode, `Play`, at first; Backlog, `CircleDashed`; PR
  reviewer, `Search`, signed in to a team in a GitHub repository: a reviewer saved to the repo that runs on every pull
  request, the first line of the description its name, the description what it checks; Recurring, `Repeat`, then How
  often: Every hour, day or week; its menu shows the keys by them: ↩ by the one picked, ⌘↩ by Backlog) and who's making
  it (You, your Avatar; only to read). Just me isn't a choice here: only while it's on (the board's ⋯ turns it on, a
  little hidden, as it's not for most tasks) the box says so, a pill (`User`, "Just me", an × that turns it off: "Share
  it with your team"), left of Send one line, with the choices opened out. Their menus show the one picked by its
  background (`--selected`, darker than the `--hover` of the one pointed at), no check. Its arrows, turned in
  (`Minimize2`), close it; sending closes it, what it makes cleared. Under the box: its arrows, its Worktree picker (in
  a repository), the model and permissions; nothing says what it makes (Run mode, till it's opened out). Every board has
  the same box, every choice in it (where one can't be made, sending says why: a PR reviewer or a recurring task is a
  project's, a PR reviewer needs a GitHub repository and a team). Enter makes it as picked: Run mode starts a task and
  opens it; Backlog adds it to the board's Backlog (⌘Enter does, whatever's picked); a PR reviewer or a recurring task
  opens the project's settings, which list them. A recurring task is made now, as a task started, then again each hour,
  day or week while the app's open (one missed while it was closed, once, within a minute of it opening). ⌘W on a task's
  page goes back to its board, closing nothing.
- **A project's settings** (`ProjectSettingsModal`, Settings… from its board's ⋯ or its sidebar row's): a modal, its name
  over its rows, each a label (104) and what it is: Name, Folder, Env variables (while its agents have asked for some),
  Reviewers (those saved to the repo, and the team's PR reviewers from elsewhere: a magnifier, its name, where it runs, ×),
  Recurring (each: its title, how often, ×), Memories and Skills ("Coming soon").
- **A task**: what a task's row opens, in the board's place, the sidebar as it was. Its title bar (`.page-title`, 44 tall
  over its line): its project › its title (`--text-md`, 500). Under it, its tab bar: its tabs: its chat's, one, Swarm manager
  whichever its mode (right-clicked: Chat mode, or Spec mode, which switches it, its name the same), then Agent 1, Agent 2…
  and its subtasks (by their titles), oldest first, each with its ×, which deletes it after asking; then its reviewers';
  then + at the very right (its tooltip "New agent ⌘T"; ⌘T too): a new agent, a plain chat in the task's own worktree
  (`Thread.role` "agent": nothing's made for it, so it's there at once, as its × takes it away at once), its tab shown,
  its chat ready to type in. Only the Swarm manager and reviewers have specs: an agent's or a subtask's chat has no Spec
  note, and its prompt no spec file. An agent the Swarm manager starts on a branch of its own (start_branch) is a plain
  chat too, its worktree its own. An agent's tab, right-clicked: Make reviewer. A reviewer agent (`main/reviewers.ts`;
  made from an agent's tab, or by the Swarm manager, whose start_reviewer adds one from what it checks) comes after the agents,
  Reviewer 1, 2…, a magnifier before its name (`Search`, 14; a check, `--added`, once it passed the work, a cross,
  `--removed`, once it failed it; turning while it reviews), and a cloud after it while it reviews every PR too. Atop its
  chat, "Reviewer agents run after other agents finish" (`.reviewer-hint`, a magnifier, `--muted`), then its
  instructions: its Spec note, "Instructions", "Check that …" while it's empty (written in, they're its next review's,
  nothing's said to it). Once the task's other chats have all finished and its work's changed since, each reviewer is
  given it ("Round N", the diff since its base branch), reads the task's worktree (it can't write or run anything) and
  ends with finish_review: what fails goes to the Swarm manager as a message, up to 3 rounds from the user's last message
  in the task; the Swarm manager also runs them whenever it likes (run_reviewers, their verdicts back to it), lists them
  (list_reviewers) and talks to them (message_reviewer). A new agent no one's written to yet can be made one: its chat's
  quiet line ("Make it a reviewer agent…", `.make-reviewer`, `--muted`, a magnifier), or its tab's menu (Make reviewer).
  A reviewer's tab, right-clicked: Save to repo › Run on every swarm, here, or Run on every pull request (the team's bot
  in the cloud, which Andrew's runner reads; then it doesn't run here), the one it's saved as checked; Make agent. A saved
  one is in every swarm of the project's, as a tab, each swarm given its own as it starts (`main/repoReviewers.ts`). No Past chats: a closed chat is reopened from Settings ›
  Closed chats. In Chat mode, the chat works from a spec file (`specs/<chat>/spec.md` in the app's folder): its first
  message starts it, what's typed later is added under Follow-ups, and each save tells the agent the lines that changed.
  Atop the chat, the only thing there (the system prompt and instruction files aren't shown in chats, specs or tests: the
  app's own part is in Settings › Skills), is its Spec note (below). There's no Tests tab. The column beside it as a chat's, but the task's own, its agents' tabs sharing it.
- **The New tab**: its choices as large list items, 240 wide, in the pane's middle, in pairs 12 apart.
- **Plugins**: a section of Settings (after Providers): a search
  field, then its parts, each its name in a divider: Added, In your other apps, and All plugins: the curated ones, about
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
- **Settings**: a page; its sections down its column as list items, Account first, New projects last over each project's
  own. Beside them, every section, one under the other, 24 apart (32 under the last), in a column at most 640 wide in
  the middle, each as tall as what's in it: its name in a divider, then its rows, undivided; each setting a row 36 tall:
  its name (104 wide; 150 where the names are longer, as in Providers and New projects), then its control. A section
  chosen is scrolled to 24 down, just under the page's top fade. Its sections' list follows the page: the one across the
  line a divider's height down (so one scrolled to is) is chosen, or at the page's end, the last. A skill is its name at
  first, a chevron (12, `--faint`) before it that turns down as it opens to its words and its box; no lines between
  skills. Account: Email (Sign out at its right), then GitHub: the GitHub account linked to the Void account (`@login`),
  which PR reviewers go by, or Connect (GitHub's sign-in in the browser; while it waits, Waiting for GitHub… and
  Cancel); then GitHub Access, "We use this to listen to PR changes. We recommend All repos." (cut short on a narrow
  page, said whole on hover), with Configure, GitHub's page for the repositories it can review, in the browser.
  Providers: each connected one's name, how it's signed in and Disconnect; then Connect a provider, which opens the list
  to pick one from (its search's ×, as Escape, goes back; with none connected, the list's always there), then the one
  picked's ways of signing in (its back button, as Escape, goes back to the list, what was typed dropped; Connect,
  alone, at the right). Configurations ends with Version: the app's, and Check for updates, which looks now (Checking…,
  then Up to date, or the one found: Downloading 0.2.20… or 0.2.20 is ready), Update in its place once one's found, as
  the sidebar's update button does.
- **Teams**: the word is always team, never org (the database's tables keep the name orgs). A new account starts as the
  owner of its own team, "<first name>’s team" (Mathew’s team), not a personal account; anyone can make another (Settings
  › Team, Create a team), as its owner. An invite link joins the team it's for, as a member; a team joined in the browser
  is the one shown once the window's back.
- **The team switcher**: once there's an account, at the sidebar's top, a row with the team picked's letter (`.mark`) and
  name, and `ChevronsUpDown` (14, `--muted`: as the Projects heading's +, on the same line, 9 in from the row's end, as from its background's top and bottom) at its right; it opens a menu of the account's teams (Owner, `--faint`, beside
  those they own; the one picked checked, at the item's right) and, after a separator, Invite people…, which opens Settings
  › Team, its invite link glowing (Glow). The team picked is whose shared tasks the Kanban shows, where tasks shared from then on go, and the one its
  invite link joins.
- **Settings › Team**: its rows as every setting's: Name (an input for its owners, saved on Enter or leaving it; else its
  name, and Leave, which asks first), Invite link (a Copy field, and for its owners New link, which asks first), then a
  row per member, Members the first one's label (their Avatar and name, then their GitHub login and Owner, `--faint`;
  Remove, for its owners, which asks first); last, a little apart, Create a team (ghost), which becomes an input for its
  name: Enter makes it, theirs, and shows it. Void's servers out of reach (no teams read): a line, `.empty`, Teams
  aren’t available right now.
- **Someone else's task**: what its row on the Kanban opens, only to read: its title bar (its project › its title), then a bar
  with Swarm manager and its agents' tabs (no ×,
  no +), its spec's items without their buttons, or an agent's chat; no input box and no column beside it.
- **The sidebar's top and bottom**: at its top, the team switcher and New task (`SquarePen`); at
  its bottom, Settings, the update button, while there's one, over it. New project (Projects' +) opens a menu (as
  right-clicking or double-clicking under the projects does): Existing GitHub Repo, New GitHub Repo, Local (no repository on GitHub). Existing
  GitHub Repo lists, in the menu's place, the repositories suggested (the input box's project picker's, `Folder` their icons),
  then Choose folder… (`FolderPlus`, the system's folder picker), which it opens at once when none are suggested. New GitHub Repo and Local then name it, in a row under the projects and No project; named, its row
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
  large, 8 apart. The account step opens on logging in: its title ("Welcome to Void"), its words, then Continue with
  Google (primary, Google's G before its words), "or" in a divider, the email field, then the password field and
  Continue (primary) side by side, all as wide as the column; Forgot password?, a link, in the middle 8 under them; and
  16 under the form, in its middle, Don't have an account? Sign up (`--text-md` in `--muted`, Sign up a link). Signing
  up is the same, its words saying so, its button Create account, without Forgot password?, and Already have an account?
  Log in under it. A step that's a field and its button (a code emailed, a new password) has them side by side; one
  that's only buttons, its primary one first. What else a step can do (Send it again, Back) is ghost buttons 12 under
  it, the first one's words in line with the fields; Back, and Cancel while Google's open in the browser, go back to
  where they came from. An error is an error popup. GitHub's code, as Sign in has it, 32 under its
  title; its waiting line (`--text-md`) 16 under its buttons. Step 3, AI connections, is the Plugins page's step
  (Connecting plugins, in the first run) as it draws itself; taller than the window, it scrolls in the column, 40 from
  the window's top and bottom. From one screen to the next, the one before fades out (0.15s), then the next fades in
  (0.2s), never both at once (a view transition; at once for reduced motion). Only its top, the title bar's strip, moves
  the window.
- **Sign in**: until there's a GitHub account, the whole window, which moves it as a bar does: in its middle, one under
  the other 12 apart, a title (`--text-xl`, 600), a line in `--muted` (400 wide at most), and a large primary button.
  Signing in, the code to enter on GitHub (`--font-mono`, `--text-2xl`) takes the line's place, with a line in `--muted`
  after its button, a spinner before it, and Cancel (ghost) last.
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
