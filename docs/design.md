# Void's design

One set of pieces for the whole desktop app. Every screen is built from the tokens and components below; a screen that
needs something they don't have adds it here first, then uses it. The tokens are in `apps/desktop/src/renderer/tokens.css`,
the components in `apps/desktop/src/renderer/ui.css` (and, where they share markup, `apps/desktop/src/renderer/ui/`).

## Principles

- **Quiet.** Text and alignment carry the layout, not boxes. A border or a fill marks something you can act on, something
  floating over the page (a menu, a dialog), or a block of content (code, a tool call). Nothing else gets one.
- **What a session does by itself is its schedule's.** One sent messages on a schedule is a session with a schedule (Triggers),
  any session or agent alike, never a kind of its own with a section, a row or a word of its own (the user's calls, Dec 26: "remove
  bots section , somehow let sessions have triggers", "repeats should just be sessions with a trigger"). What runs on pull requests
  is a PR bot, never a session (Mathew's call, Dec 31). The only bots are PR bots.
- **A sidebar session ends with its status.** Its dot in the last 24px, 6px from the end, where its ⋯ takes its place. Its
  group's tag is in the same 14px icon slot as New's +, every title at one edge (Group tag: off for now, its slot empty).
- **A session's title in the sidebar never ends in an ellipsis.** It fills the space between the status and the
  controls and fades over the last 16px. With its tabs' arrow right after it, it's as wide as its words and fades only when
  it's cut short. Don’t show an overflow tooltip for a clipped sidebar title.
- **Every session's a session.** What the board and the sidebar list, and the box makes, is a session in every word the app
  shows: New session, Session (New ›) (the user's call, Dec 17: "everywhere
  we call rows a swarm or a task or anything else we should now refer to rows as a session"). The code and this doc still
  say task (`.task-row`, `TaskRow`, a task's agents). What reviews a project's pull requests is a PR bot (PR bots), those two
  words wherever it's named; the code's `RepoReviewer`.
  Background lists a chat’s background commands and agents.
- **One way to do each thing.** A pane's actions are in its bar, at the right. Nothing to show is said the same way in
  every pane. A choice from a list looks like a menu's choices, wherever the list is.
- **On the grid.** Sizes and spaces are multiples of 4 (2 for a nudge). Icons sit on the middle of their words' lowercase
  letters, and everything sits on whole pixels.
- **Few words.** No labels that repeat what's visible, no descriptions nobody needs. Tooltips name icon buttons.
- **A name as dark as what it names.** A heading over rows (a section's, a group's, a table's head) is never lighter than
  what's in them: rows in `--text`, their name in `--text`.
- **Keyboard focus.** Tab and Shift+Tab show a 2px solid `--accent` outline (near-black on light, near-white on dark),
  separated from the control by 2px. A modal shows this ring on its focused control as soon as it opens, even after a click.
  Once a modal closes (a chat's Delete asked, say), no ring shows wherever the focus lands, till the next Tab (the user's
  call, Dec 22: "after a modal is closed we clear it").
  In clipped lists and tab strips, draw it just inside the edge. Reveal a focused × as on hover. A pointer press clears the
  keyboard ring; neither focus nor selection moves the layout.
- **Nothing under a fade.** A scrolling area fades out at an edge with more past it (over its first 24 scrolled), at both
  ends alike, but for a list under a search (a searched list's top a hard edge, 4 under the search) and Changes' (its files'
  rows stuck at its top): those fade at their end alone; what's
  scrolled to (a section chosen, a row reached by the keyboard) stops clear of it, 24 from the edge (its
  `scroll-padding-block`), never under it. Its room at its ends is its own (padding, inside it), so a fade runs right to
  its edge, nothing blank between it and what's past it (the line under a list, its menu's edge). An input box's words, scrolled, fade
  over 12, half a line (Andrew's call, Jan 1: "make it fade instead of hard cutoff"). Checks
  measure it. A chat's messages don't fade: they run sharp to its edges (the user's call, Dec 16).
- **Nothing waits to show.** What's made (a chat, a task, an agent, a side chat, a project) shows at once, as it will be:
  its row, its tab, its page. A chat (a task sent, an agent or a side chat added) is whole from
  its first frame, as it'll be saved (`renderer/making.ts`): its title, its tabs and +, its message, its reply started, its input box, while
  its worktree's made; a project (made, or a folder added), its page with its name, quiet (Page loading) until it's made. A task started moves
  on the Kanban at once. Nothing on a page comes in after it, a frame late or once something's read, but what would hold the
  frame (Nothing freezes): checks compare every frame. What a click shows is read as what's clicked is reached (pointed at, or by the keyboard), and shown once it's
  read, 150ms at most. If a remote session needs a longer read, keep the current chat usable and show
  “Opening session” in the requested row’s status slot until the new chat is ready, pointed at or not: its ⋯, which has
  that place on hover, waits till then. A chat's messages too: the app holds
  only those of the chats in use, never all of the user's history (`renderer/chatMessages.ts`, `main/store.ts`), each read
  as what opens it is reached, else at once as it's shown, in the frame whatever else the click changed does.
- **Nothing freezes.** A click's answered in the next frame, always (the user's call, Dec 23: "absolutely nothing should freeze
  the renderer process"). What the page does in a frame goes by what's on the screen, never by how much there is behind it.
  So a long list draws only what's near its view (`near.tsx`), the rest of it empty room, as tall as what's in it: Changes and
  a pull request's files, a turn's files past 60, a menu's entries past 60. And what takes as long as the data's long (reading
  a diff, coloring its code) is done in a worker (`diff/worker.ts`), the page going on meanwhile. What isn't ready fills in
  without moving anything: a line's code shows plain, then in its colors. The page never waits on another process (but for a
  short chat's messages, where it's shown without having been pointed at: `readChatNow`), or draws in one frame what can't be
  told to be small. A long chat (its file 2 MB or more) opened so shows once it's read, 150ms at most, then its page with Page
  loading's mark in its messages' place. Of a chat more than five windows tall, what's near where it's read (its end, or where
  it was left) is drawn first, its other replies after, a few at a time (`farReplies.ts`). A chat's pictures, four fifths of a
  long one, aren't handed to the page with it: each loads as it's drawn (`main/chatImages.ts`). `e2e/freeze.js` fails past
  100 ms on a turn of 549 files, and past 200 as a 28 MB chat's page opens; and the app notes its own freezes, 200 ms or more,
  in `freezes.jsonl` in its data folder, with what ran (`main/freezes.ts`): kept on the computer, never what's in a chat or a
  file.
- **As it was left.** A tab, a part of one (a pull request's Conversation or Files changed, an open file, a list under a
  page opened from it) or a page, left and come back to (another tab, another task, the board, the column hidden), is as it
  was: the part in front, where each part of it was scrolled, what's folded or opened, what's half typed, an edit's undo.
  It's put back, not drawn again: whole from its first frame (`renderer/kept.tsx`: the last few shown kept drawn out of the
  page, reading nothing again till they're shown; chats as `KeptChats` keeps them, one past those drawn again at the message
  it was left at). Checks leave and come back (`e2e/kept-tabs.js`). What's typed and attached in an input box, not sent, is
  kept past that, a restart (an update's) too (Drafts).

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
| `--raised` | What sits on a block (a file's card in a message): on a light page white, on a dark one `--bubble` with `--hover` over it (dark surfaces lift by getting lighter) |
| `--bubble` | Fills in the page: the user's messages, counts |
| `--raised` | What sits on a fill: a file's card in a message. A step lighter than `--bubble`, never darker, so it's no hole in it |
| `--hover` | A control or row pointed at |
| `--selected` | The row or tab shown; a menu's highlighted item; a pressed toggle; a button pointed at in a row that is. A sidebar row shown, pointed at: `--hover` over its `--selected`, darker, never the lighter `--hover` alone (the user's calls, Dec 24: "hovering over active element should dakren it not dim it"; Dec 26, again) |
| `--find`, `--find-current` | Words found (Find): every match a pale yellow, the one picked a deeper one over it, the words on them as they were |
| `--selection` | Text selected, where it isn't the system's own color: code (Changes, a file), and an input box's words with a skill called among them |
| `--border` | Every line and outline, but the hairlines of the next row's |
| `--edge`, `--edge-strong` | A hairline's (`--hairline`, 0.5): `--edge` round the chat's boxes (a question, a run of tool calls, a turn's edits); `--edge-strong` (22%, to `--edge`'s 10, 11 in dark) round the chat's ↓ alone, which sits over the messages on the chat's own color, where a `--border` line all but vanished in dark (Mathew's call, Jan 2: "subtle outline that doesn't blend into bg so u can see it"). The input box under it, ⌘F's bar, menus and error popups keep their `--border` line: cards with words and buttons placed in them on that line's whole pixel, which a hairline, half of one at 2x, would put half a pixel off; the ↓ is a mark in the middle of its circle, with nothing to put off |
| `--text` | Text |
| `--muted` | Secondary text: details, descriptions, inactive tabs, icons in rows, empty states |
| `--faint` | Hints: placeholders, keys, timestamps, section labels |
| `--accent`, `--on-accent` | The one primary action on a screen; links; what's checked or on; the outline of a field being typed in |
| `--danger`, `--on-danger` | Deleting; errors |
| `--warning` | The yellow triangle on a failed tool call; the magnifier of a PR bot's review that passed with a warning |
| `--added`, `--removed` | Lines added and removed; reviews passed and failed |
| `--busy` | Waiting on the user, or a reply going |
| `--running` | A session's dot while its agents are at work, breathing |

Pull requests (`--pr-*`, `--banner-*`), files' icons (`--seti-*`) and code (`--tok-*`) keep their own colors: GitHub's,
VS Code's and GitHub's. PR bots have none of their own: their robot is `--muted`, as every icon beside words is (Bot icon).
Groups' colors (`--label-red`, `--label-orange`, `--label-yellow`, `--label-green`, `--label-teal`, `--label-blue`,
`--label-purple`, `--label-pink`, `--label-gray`: a rainbow and a warm gray, Open Color's 6s) are a session's group's tag's
(called a group on screen, never a label; Group tag), the same in light and dark; the status symbols are in `--muted`, but
Done's in `--label-green` and Canceled's in `--label-red`. Flat, every one,
never a gradient (the user's call, Dec 23: "colors shouldnt be gradient just simple color"; a hue shift till then), and so are
a row's asking and new-to-you dots (`--dot-asking`, orange; `--dot-new`, blue; Andrew's call, Dec 25: "its fine as solid"): a
group's tag is told from them by its shape and its place, right after its row's title, not by its color, so groups have orange and
blue too (Andrew's call, Dec 25: "dont take orange and blue out"). A group's name is only in its picker and tooltips, never on a row.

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
| `--control-lg` | 32 | A dialog's buttons, the New tab's choices, Settings' list items |
| `--control-md` | 28 | Buttons, fields, pills, icon buttons, list items, menu items |
| `--control-round` | 28 | An input box's buttons: Send (Stop, Resume) and the mic, circles, the + beside them, a rounded square, and the chat's ↓ over it (Mathew's call, Jan 2: "send and dictate butons should be 28 not 26 i think"; 26 from Jan 1) |
| `--control-sm` | 24 | Small buttons and icon buttons: in a row, in a note, a pane's actions beside a list |
| `--control-xs` | 20 | A tag: the Auto modes' tab on the input box |

Icons are lucide's, their lines 1.75 wide (`LucideProvider`, in `main.tsx`): 16 in bars and icon buttons, 14 in rows,
menus and buttons with words, 12 for a × or a chevron. Ours where lucide has none that's right (`ui/GroupIcon.tsx`: a group's
tag and status symbols; the robot, a push), drawn for 14, their corners soft; an input box's Send arrow, +, microphone and Stop
square, and the arrow back down over it (`ui/ComposerIcons.tsx`: An input box's marks), drawn for 16 (the microphone for 20), their
lines 2, the two arrows' 1.75. A setting's row is 36.

### Space

Content in a pane is inset `--inset` (16); a row's words are `--inset-row` (8) in from its edge, so a list's words line
up with a bar's title. A chat's input box is 32 in from its pane's sides, and its messages `--bar-past` (20) further in at every
width, so the box is a little wider than everything over it (the user's call, Dec 22: "chat bar should be slightly larger width
than chat content"); a run's page, with no box, places them the same. Its messages are 720 wide at most; its input
box, as a board's, `--bar-width`, 760, at most (the user's call, Dec 20, of the redesign's: "the width of the bar seems better
instead of making it the full size"; 1100 till then), and what sits on it, its asks, what's running, a suggestion: the same bar on
a board and in a chat, the user's call, Dec 19: "the chatbar seems slightly less long in session vs projectboard fix"), centered
as a board's is, the room at its left rounded down to a whole pixel, so a board's box and a chat's sit on the same pixel (with
auto margins a chat's was half a pixel off whenever the room was odd: the user's call, Jan 1, "need these buttons to be very
perfectly aligned nothing weird, pixel perfect"); on a board with nothing on it yet, `--empty-board-width`, 520, at most, the
board's column with it, so the box isn't far wider than the question over it (Mathew's call, Jan 1: "in new session page, the
chat bar is way wider than everything else and it look bad"); a side chat's, in the column beside
it, `--inset`, as any pane's content. Between buttons with words, 8; icon buttons, 2 to 4; groups of rows, 12; rows in a list, 2.
A path cut short at its start (an ask's file outside the worktree) keeps at least `--path-least` (64) of its folder, its end
beside the file's name (all of a shorter one), so where it is never goes; the file's name gives way after.

Project lists, boards, chats, input boxes, settings, dialogs, menus, file views and side panels reserve a stable scrollbar gutter (`--scrollbar-size`, 10px).
A picker's searched list (a chat's branch's, a worktree's) has neither gutter nor scrollbar: its entries are as wide as its search
(the user's call, Dec 22: "why do the branches have padding to their right"), its end fading where there's more.
Boards and chats include it in their right inset so the rows still line up with the input box as content grows.
In the project list the gutter fits the sidebar’s 8px inset. Show the thumb only while scrolling or dragging
and hide it after 800 ms of inactivity, even when the pointer stays over the list. Restoring a scroll position
quietly keeps its thumb hidden. A chat's own scrollbar, up and down, is a standard one: its thumb (`--scrollbar`;
`--scrollbar-hover` pointed at or dragged) is there all the while the chat's longer than its column, never faded in
and out (the user's calls, Dec 22: "just use standard scrollbar", "i meant for the vertical scrolling behavior up down;
the tab scrolling shouldnt change"), and so is a table's, sideways (Table); the tabs' and every other list's stay as they are.

A chat opens at the bottom and follows what comes at its end (a reply streaming in, a new message) while the reader is there.
Scrolling up stops that, and so does opening or closing anything in it (a tool's line, a run, a message, a long message's
rest), at its end too: what's opened grows down from where it is, and the chat stays where it was, never taken down to its end
(the user's call, Jan 1: "when i am scrolled down to bottom of session it locks the scroll to bottom so when i expand a long
menu it brings me to bottom instead of keeping me where i was"). Back at its end, scrolled there or by its button back down
(Scrolled up), it follows again.
Returning to a chat restores its previous position, even when a reply grew while it was hidden. Sending a message
returns to the bottom.

### Elevation

`--shadow-sm` for something dragged, `--shadow-md` for menus (but the model menu and its effort submenu, outlined only) and
error popups, `--shadow-lg` for dialogs. Anything raised has a 1px `--border` too, but the chat's ↓: a hairline of
`--edge-strong` (Scrolled up). A tooltip has none: it sits 6 from what it's on, and a shadow would fall on it and darken it.

### Dimmed

`--dimmed` (50%) marks what an edit will take away (Editing a message). Of the queued messages, the later queue's alone are
grayed, `--dimmed-more` (40%), so they read as sent later (Mathew's call, Dec 31: "should be slightly fainter, more so, so it's
clear they're really sent later"), still readable; the send-now queue's aren't, nor is another chat's message waiting to be taken
in, which looks as they do (Mathew's calls, Jan 2: "messages in send now queue shouldn't be grayed out"; Jan 1, another chat's as
the send-now queue's; the send-now queue's `--dimmed-less`, 65%, from Dec 23 till then, another chat's dimmed and dashed from Dec
15, Andrew's, then `--dimmed-less` from Jan 1). Disabled is 40% (Button).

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
still be pointed at. Never in Settings: there, one that can't do it now is as it is, and says why as it's clicked (Project
settings).

### Segmented control — `.segmented`

For a short, mutually exclusive choice, put small tabs in a single group on `--bubble`, with 2px around and
between them. The selected option uses `--raised` behind `--text`. The other options use `--muted`.
Use a horizontal radio group so the arrow keys change the selection.

### Stepper — `Stepper`, `.stepper`

A small number (every how many, a minute past the hour, a month's day), as macOS has them: a field 28 tall, its digits in its middle
(typed, kept while they're not a number in its range yet), and inside its outline at its right an arrow up over an arrow down
(chevrons, 10, in half its height each, `--muted`, `--hover` behind one pointed at, `--faint` at its end): clicked, or ↑ ↓ pressed in
the field, one on, held at its ends (or round them: a minute past the hour). The arrows are the pointer's alone (no Tab stop; a
screen reader hears a spin button). Outlined `--accent` while it's typed in, as a field.

### Chips — `Chips`, `.chips`

A few short values in one field (a rule's branches, its files' globs): each a chip (20 tall, on `--bubble`, `--radius-xs`, in the
words' own font, `--text-sm`, as typed: never mono, Mathew's call, Dec 31: "branches shouldn't be in mono font"), its × (10, in 16)
at its end, `--hover` behind it pointed at; after them, what's typed, as wide as it is, the field's placeholder there with none.
What none means can be a chip of its own (`all`: Branches' All branches, Mathew's calls, Dec 31: "all should come pre-selected ... and if
something is added then it all gets removed"; Jan 1, All branches, All till then): there while there are none, as a chip is but its
words `--muted` and no ×, so a value is never taken for it; nothing takes it off but a value added, and the last value taken off brings
it back. Beside it the
placeholder ("Add branch") shows only while the field's typed in, and only with nothing offered (All branches and the offer say it,
and there'd be no room for it whole: cut to "Add bra" till Jan 1). Enter, a comma or a space makes what's typed a
chip, as does leaving the field (or its menu shutting); Backspace in an empty field takes the last off (the keys' way: a chip's × is
the pointer's); each once. 28 tall as any field (24 in a menu's fields), more lines as its chips need them, its name with the first (a
menu's row's `top`); with none, one line whatever it offers, the offer's name cut short first, so the first key typed moves nothing
(UI Review, Jan 1: a long main branch put the offer on a line of its own, which the first key typed took away). Outlined `--accent` while
it's typed in, as a field. While it's empty it can offer the value most would type (`suggest`: a project's main branch), a chip not
there yet at its end (no outline, `--muted`, a `Plus` 10 before it, "Add main"; outlined till Jan 1, its edge doubling the field's:
Fields in a menu): clicked, it's the field's.

### Fields in a menu — `.fields`, `FieldRow`, `CheckRow` (`ui/Fields.tsx`)

A thing's settings right in its menu (a session's schedule, a PR bot's pull requests): 280 wide whatever's in them, rows that touch, so
nothing between two is no row's, each pointed at with a row's `--hover` and a click anywhere on it (Mathew's calls, Dec 31: "half of
the lines are hoverable half of them aren't", "there's this gap here between the options"; a line each, 6 apart, a 48 column of
names, till then):
- **A row with a control** (`FieldRow`, 28): its name at its left, a plain word or two in `--muted` (How often, Time, Branches: never
  a curt one, "less curt" of Repeat and At, nor an icon that needs a tooltip to be read: Andrew's call, Dec 28: "too info dense need to be more user friendly"), its control at its
  right, the app's own at a menu's size, 24 tall (as Settings' are): a picker (a pill outlined on `--input`, its words `--text`, its
  chevron at its end, as a setting's), a field, a stepper, a week's days, chips filling what's left. A press on its own room is its
  control's, as a label's is (a picker's list opens, a field takes the keys), but where its controls are several (a week's days, a
  count and what of: `several`). Its control pointed at is a button in a row (Hover buttons): its own room `--selected`, the row's
  `--hover` round it, the pointing hand; a field keeps the text cursor. What a field does, where its name can't say, under it in
  `--text-sm` `--muted`. Pickers, fields, steppers and chips fields have one outline, `--border` on `--input`, their values `--text`,
  so every menu's fields look alike (Mathew's call, Jan 1: "the colors in this menu look different color compared to repeats vs pr
  trigger menu thing, pick whatever is right"; a schedule's were right). In a chips field its chips keep `--bubble`, what none means
  its words `--muted`; what it offers is a button with no outline of its own, its Plus and words `--muted`, `--selected` only pointed at.
- **A choice** (`CheckRow`), on or off: a menu's checkbox entry, 24, its bullet 8 before its words: off, a ring; on, a disc with its
  check cut out of it, as a plan's done step is, 14, `--muted` both (Mathew's call, Dec 31: "very nice looking bullet points ... the
  bullets should be like extremely subtle and small"); one target, one cursor (a menu's entry's arrow), toggled by a click anywhere
  on it, Enter or Space, its menu staying open; never `--selected` for being on (its bullet says so).
- **A name over choices** (Run when): a row of its own, 24, in `--muted` as a row's name is; nothing to press.
- **What they come to** (`.fields-note`: a schedule's next run), under them all: `--text-sm` `--muted`, its words where the names start;
  nothing to press.
- **More options**: an entry that only folds, `--muted`, its caret right after its words: what most set is there at once, the rest
  under it, open already where something under it is set, so nothing set is out of sight.

Keys typed in a row stay in it (its menu takes none but Escape); ↑ and ↓ go through the menu's entries, its choices among them. A
pointer crossing entries while a field has the keys (a branch half typed) leaves them there (`keepTyping`), the entry lit all the same.
A picker's list opens over its menu, which stays open under it. A tooltip in a menu never holds Escape: one press shuts the menu, a
tooltip showing or not (`escapeAgain`).

### Icon button — `.icon-button`

28 square (`.small`: 24), `--radius-sm`, its icon in `--muted`; `--hover` behind it when pointed at, its icon's color as
it was (pointing at a thing, or its tooltip showing, never darkens it: not a row's ⋯, nor a tab's or a chip's ×). Every ×
shows what's behind it when pointed at: an icon button's, `--hover`; a tab's or a chip's, `--selected`, over the tab's own;
`--selected` while pressed (`.on`) or its menu's open, its icon as it was (clicking never darkens a thing); off (disabled, or aria-disabled when its
tooltip says why), its icon `--faint`, nothing behind it. Named by a tooltip (`Tip`) only where its icon doesn't say what it does: × and a bin don't need one, nor the browser's Back, Forward and Reload, nor a + by tabs. A tooltip at the window's top (Back's and Forward's, in the sidebar) or in the bar under the title bar (New agent's, the side panel's) opens under its button, never over the title bar's words.

### Field — `.input`

28 tall, `--radius-sm`, outlined in `--border` on `--input`, 8 in, `--text-md`; its placeholder `--faint`; its outline
`--accent` while it's typed in. Growing to more lines, its padding keeps one line 28 tall. `.large` (32 tall, 10 in) beside
a large button. A list's search (`SearchField`, `.command-search` around a `.command-input`: a provider's and the
plugins', in Settings; a model picker's) is one field everywhere: in a menu (a model picker's), its outline stays `--border`
while it's typed in (it's what's typed in, on its list); in Settings, it's a field as Settings' others are, on the page's
color, outlined `--control-line`, `--accent` while it's typed in (never `--input`'s warmer shade there: the user's call, Dec 31,
"the color on the search bar looks like brown"); and its × is inside it at its right (a small icon button, 12), as far in from its end as from
its top and bottom (2), what's typed stopping short of it: Cancel where the search closes its list (a provider's), Clear
while something's typed (the plugins'), no tooltip (an × says it). Never the browser's own search ×; no Cancel button
besides.

### Copy field — `CopyField`, `.copy-field`

A value to copy (a team's invite link), as shadcn's input group with a copy button has it: a read-only Field, cut short at
its end, Copy inside it at its right (an icon button, its icon 14, "Copy" its tooltip), square, as far in from its end as from
its top and bottom (2: 20 in a field 24 tall, Settings' and Invite people's alike, never past the field's edge), what's shown
stopping short of it; over the field, the hand, never the text cursor, as nothing in it can be
selected (the user's call, Dec 31: "there shouldn't be a cursor like change if you can't select it"), all of it, edge to edge,
its words, its room and Copy alike, wherever it is (Settings, Invite people: Mathew's call, Jan 1, "this whole field should
get cursor pointer"; a button's own arrow over Copy outside Settings till then). A click anywhere on it copies it, nothing picked out (no highlight), Copy a check
then "Copied" (`--text-sm`, 4 apart, 6 in) in `--muted`, its icon's color, for 1.5s, over the field's end. No Copy button besides.

### Invite people — `InviteDialog`

Invite people… (the team switcher's) opens a dialog, as an alert is (560 wide, centered, on the dimmed app): "Invite people
to" the team's name, "Share this link to invite people." Owners of paid teams also see the billing section.
Free teams have no billing controls here. Show the invite link and member list. Owners can
reset the link or remove a member from the corresponding ⋯ menu after confirming. The team name appears only
in the title. Done receives focus on open. Enter, Escape or a click outside closes the dialog. New team at the
bottom left opens Settings › Team, its New team's field open, focused (Lit), the focus left there as the dialog shuts.

### Labeled field — `.field`

A field asked for in a dialog, where its name needs saying: its name (500) over it, a word on what it's for under that
(`.field-about`, `--text-sm` in `--muted`), the field (`.input`) last, 4 apart; "(optional)" after the name in `--faint`
(`.field-optional`) where it can be left empty. A key is typed into a password field.

### Code — `.code`

A command or a value shown as it is, to be read before it's run: `--font-mono` `--text-sm` on `--bubble`, `--radius-sm`, 6 by
8 in, wrapped anywhere, its words selectable.

### Code block — `.code-block`

A reply's fenced code (`Markdown`'s `Pre`): on the reply's own background (no fill of its own), a 1px
`--border` around it, `--radius-md`; as wide as its longest line, the reply's width at most, its lines wrapped (never
scrolled sideways); `--font-mono` `--text-sm` on `--leading-md`, 8 by 12 in. Colored by its language as the Files tab's
editor is (CodeMirror's parsers, the `tok-…` colors): the common languages, HTML among them, load as the app starts, so
their blocks are colored from their first frame. In a block or a diff, a closing tag whose opening tag isn't shown still
has a tag's color, not a removal's. A block with no language, or one CodeMirror can't load or color, is plain. At its top
right, on its first line's middle, 8 from its edge, always there: Copy (a small icon button, `Copy` 14, its tooltip "Copy"), a check in
`--muted` (its icon's color) for 1.5s once it's copied ("Copied"); its words stop short of it, 40 in on the right. A one-line
shell command, where the chat has a terminal, is a code block as every other, with Run in terminal (`Play`, its tooltip "Run in
terminal") before its Copy, 4 apart, both at its top right on its line, its words stopping short of them, 68 in: as tall as its
one line, no row of its own for them (the user's calls, Dec 23: "should whole ting should be smaller"; Dec 31: "the play button
and the copy button should be on the right side ... do whatever is standard / looks best"; on a row of their own under its words,
at the left, then the right, till then). A shell block (its fence's `bash`, `sh`, `zsh`…) has Run's room from its first frame, a
second line or not, so Copy never moves as it streams in, nor once it's whole; Run shows only once it's whole (its closing fence
come) and one line, never on a command still being written ("npm ").

### Table — `.table-scroll`

A reply's table, and a Markdown file's (`Markdown`'s `Table`): no box, no fill and no line between its columns, only a 1px
`--border` between its rows, the same under its head (the user's calls, Dec 31: "they look horrible now", of a full grid with a
gray head; "go with ruled but with a less pronounced separator horizontal line"). `--text-md` on `--leading-md`, a step under
the reply's; its head in `--weight-bold`, as dark as its rows; 8 over and under each cell, 28 between columns, its first
column's words on the reply's own edge, 20 under it, before a tool's line too. Always as wide as the reply, its columns sharing the
room, however few (the user's call, Jan 1: "make all tables go all the way across ... even if they only have a few columns").

A `<br>` in a cell breaks its line, as in the rest of a reply (`lineBreaks`; the user's call, Jan 1: "we need to fix the br problem");
any other HTML shows as written.

Its columns go by what's in them (`markdownTables.ts`): one of short cells (lines of 24 characters or fewer) stays on one line; one with
longer ones (its head too) wraps, never narrower than its longest word (18 characters at least, 42 at most), so no word breaks in
its middle but one longer than that, and a file's path only at a slash or a hyphen; one of numbers, with a unit or not ("3 hours",
"$20/mo"), is at the right, its head too, unless the Markdown says where. While a reply's written, what's half written in
its last cell shows as it will whole (`asWhole`), so no column is as wide as what never shows: a link by its words, with none of its
address; a path in `code` by its name so far; bold words without their `**` (the user's call, Jan 1, on columns swinging as links came
in: "ok fine yes ignore the cell"; ignored whole, a long one was squeezed as narrow as its heading, hundreds of pixels tall). Wider than the reply,
it scrolls sideways, its edges sharp, with a standard scrollbar under it all the while (`--scrollbar`; `--scrollbar-hover`
pointed at or dragged), never a fade (the user's call, Jan 1: "dont give it fade if too wide just let it scroll and show the
scroll").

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
for dark; Exa's logomark, white; Void's own cube, as its site has it, and for dark its brand's own, the cube outlined and its faces lifted, so its dark top doesn't sink into the page (an empty board's, `BoardWelcome`). Its ink on a paper of its own (Hermes's disc, Notion's block) is the page's color
(`.logo-ink`). A server's icon from the registry: its own for dark, where its icons have one.

### Option — `.option`

A choice with a checkbox before its words (bringing other apps' servers over): its name, and under it a detail
(`.option-detail`, `--text-sm` in `--muted`, wrapped), 4 by 8 in, the checkbox on the name's middle; `--hover` when
pointed at, and clicking anywhere on it toggles it.

### On or off — `Switch`, `Picker`, `.setting-switch`, `.setting-choice`

In Settings, something on or off whose row's name says what's on is a switch (`Switch`, `.switch`; the user's calls, Dec
20: "the toggle buttons should look like how cursor does them", "make it black and white toggle bg instead of blue"):
Cursor's, 32 by 18, its knob 14 sliding in 120ms; off, its track `--text` at 20% and its knob white; on, its track
`--accent` (black, or white in dark) and its knob `--on-accent`. No hover; never dimmed: till it's read it's there but
unseen. Interrupt PR bots, Credit Void on commits, Trust projects in Cursor and Analytics are switches, all on by default; so are
Notifications' three, Finished alone off.
While agents are running offers Caffeinate or Don’t caffeinate in a dropdown (`Picker`, a pill). The pill shows the
current choice. The same goes for a choice of a few (New worktree mode offers Void's version or Git's default).
Settings' dropdowns are words alone, no icon in the pill or its list, outlined on `--input` at the row's right,
its list lined up with its right. One that can't be changed now (it depends on another that's off, or what it picks from
isn't there yet) stays in place, as it is, never dimmed, its picker never disabled: clicked, it says why, or goes to what's
missing (Default model with no provider: Providers' list to add one); while it's read or saved, a click does nothing
more (Project settings, below).

### Schedule — `ScheduleFields`, `SchedulePill`, `.schedule`

When a session's schedule runs (Triggers), as a calendar event's repeat is set (how it repeats, picked from the few ways most
do, anything else Custom; Never, none), in its session's Schedule (Triggers), and in the task box in
the menu of its picker, a pill, lined up with its right
(its words, `scheduleText`: "Every 15 minutes", "Every hour at 15 minutes past" (on the hour: "on the hour"; never ":15",
which reads as a time with its hour cut off), "Every 2 hours at 15 minutes past", "Every day at 9:15 AM", "Every 3 days at
9:15 AM", "Weekdays at 9:15 AM", "Mon, Wed at 9:15 AM", "Every Monday at 9:15 AM", "Every 2 weeks on Mon, Wed at 9:15 AM",
"Every month on the 1st at 9:15 AM"). Its fields (Fields in a menu; Andrew's calls, Dec 28: a column of five tabs till then; then
two lines of icons, steppers and a five-way control, "too info dense"), a row each by its name in plain words (Mathew's call, Dec 31,
of Repeat, At and On: "less curt"):
- **How often**: a picker: Never, Every hour, Every day, Weekdays, Every week, Every month, Custom…. The common ones are one pick: Weekdays
  is Monday to Friday; Every week, a day of it (today's, from Weekdays). Never is none: with none, How often's
  alone, at Never; a way picked from it makes one; Never picked takes one off (no bin: Mathew's call, Dec 31, of a session's triggers'
  menu, "much simpler").
- **Every** (Custom alone): how many, a stepper, then of what, a picker: minutes, hours, days, weeks, months (minutes 1 to 59;
  hours to 23; days to 31; weeks to 52; months to 12). Its count's kept as what it's of changes, but minutes from one: every 15.
  Every so many minutes has nothing more to set.
- **Days**: every week (and Custom's weeks), the week's days, round, 24 across, 4 apart, each its letter, its name its label, the
  week starting where this computer's does; on, `--on-accent` on `--accent`, as a checkbox checked; off, `--muted`; one at least on.
  **Day**: every month (and Custom's months), a stepper (a shorter month: its last day). Weekdays has none: its days are said.
- **Time**: a time of day (the system's field, its clock button gone: typed, or ↑ ↓ on its hour, minute and AM/PM); every hour,
  **Minutes past the hour** instead, a stepper (↑ ↓ round the hour).

Each field's kept as another way's picked and back: every hour to every day keeps the minute, every day to every week the time.
A line more or fewer as a way with more or fewer to set is picked (every week's days), nothing else moving. Every so many minutes
counts from the minute it was set; the rest from the first of its times after it was set (every 2 weeks on Monday and Friday: this
week's Friday, then the Monday and Friday two weeks on). A new one is every day at 9:00 AM, the commonest, done in the click that
adds it (at the minute it was made till Dec 28). Each change is made at once: no Save. It's this computer's clock (a change of the
clocks too); a time that's passed today is tomorrow's.

### Which pull requests — `PrRulePill`, `.pr-rule` (`PrRule.tsx`)

Which pull requests set off a PR bot, by what GitHub says of each (its base branch, what happened to it, the files it changes:
the user's call, Dec 26); a PR bot's alone (Mathew's call, Dec 31: "triggers for running after PR shouldn't exist in sessions"): in the menu of a pill that says it
short (`ruleText`: "All PRs", "PRs into main", "PRs into main or release/**"; past two, "PRs into 3 branches"; at a PR bot's page's
foot) or of a PR bot's mark. Its fields (Fields in a menu; Andrew's calls, Dec 28: five lines all on show till then; then three
lines of icons and toggles, "too info dense"), as simple to follow as they can be (Mathew's calls, Dec 31: "extremely simple menu
that's very easy to follow"; Into, When, Also and Drafts till then), what most rules go by there at once:
- **Branches** (`branches`): chips, All branches (the field's `all`) with none, its project's main branch offered while there's none ("+ main":
  most rules are into it, one click). Globs: `*` within a folder, `**` across them.
- **Run when** (`types`): what starts a run, a choice each, in his words (Mathew's call, Dec 31: "on open, on new commit, on ready
  for review, on reopen"): On open (`opened`), On new commit (`synchronize`), On ready for review (`ready_for_review`), On reopen
  (`reopened`); of the four, one at least on (that one's
  click leaves it on, as a stepper at its end does). No letters (audit, Dec 31): they're a form's fields, as a schedule's are, not a
  menu's entries, their words all start with On, and ready and reopen both with R. ↑ and ↓ reach them, Space turns one on or off.

Under **More options**:
- **Files** (`paths`, `paths-ignore`): Any, Only or All but, a picker; with either of the last two, their globs, chips
  ("src/**, docs/"), on a row under it, and under them what it does: "Runs if any of these change." or "Skips one that only changes
  these." (the user, Dec 27: "waht does 'Files' mean?"). One or the other, as GitHub has it.
- **Include drafts**: a choice, off at first: whether those count on a draft.

A new one is opened, new commits and a draft marked ready (`DEFAULT_PR_EVENTS`, wherever it's made: its onboarding, Write my own, an
agent's create_pr_bot; Mathew's call, Dec 31, "whatever the average company would want ... would they be frustrated by any of these? If
so, disable it"; every event till then), into any branch, any file, all but drafts: each new commit, as looping on a review is the point;
a draft marked ready, as drafts are left out and a pull request opened as one would otherwise never be looked at; not reopened, which
mostly brings back a commit looked at already. A new bot's alone: a rule that lists no events (a bot's from before PR rules, a team's
row, an agent's change that leaves them out) is on for all four, as 0.2.83 reads one, so a teammate on it and this build agree on what such
a bot reviews (Mathew's call, Dec 31, settling it with Andrew's 0.2.83; `ruleFrom`). A chip's saved as it's made, the rest as it's picked, each as it'll come back (`ruleFrom`:
a glob once).

### Rows gone to — `revealOnBoard`, `revealRow`

A row the user's taken to (View on board; the one come back from, by Back or a breadcrumb) is shown where it is: the view
goes to it at once if it's out of view (no smooth scroll), and a ring round it, 2 of `--accent` (white in the dark; inside a
row's fill, which its box would clip outside), holds a moment and fades away over 3.2 s, ease-out, slowly enough to follow
(the user's calls, Dec 23: "universally remove the blue fadeout thing it should just be a white ring type thing that slowly
fades instead"; Dec 26, again over a blue film: "revoke nonstandard ui changes"), as a project's row come back to in
Settings is (Lit). It waits for the row to be visible: on a board, View on board clears what's in its way first, its section opened if it's folded,
the board's filter cleared if that hides it (Filter); Back leaves both as they were. Its See more's gone on to. An agent's is its own, under its session's.
A newer reveal cancels the previous one, and puts out its ring. In the Background
tab, the row of the page come back from rings the same (Running). A chat made by ⌘↩ on a project's page, which has no rows,
rings the same in the sidebar, where its row's the one sign of it (`sidebarReveal.ts`: A project's page), a newer one there
putting out the one before. PR bots' + does as a new one's onboarding is closed into it
(A PR bot), round the button itself: it has no row's fill. Nothing else does (the user's call, Dec 19: "simplify/fix this
logic dramatically"): not a row that rises to the top as a message is sent to it (rows are ordered by the last message sent,
never dragged into order), nor a group picked for it (a group never moves a row), nor a board come back to, its rows only
drawn now (the user's call, Dec 17: "the row acts like it was moved").

### An input box's words — `MessageField`

What's typed in a chat's box or the board's is typed in CodeMirror's editor, the code editor's library, as plain text
(the user's call, Dec 24: "we need to o use a library to do this. it cant be custom it's too complex"): a text box can
hold only letters, and a skill called is a thing among them (Skills). It's as a text box was: in the box's font and
lines (`--text-lg`, the board's `--text-md`, 21 a line), its spelling checked, none of a code editor's ways (a new line
keeps no indent; with nothing selected, copy and cut take nothing; text pasted or dropped goes in where it's put, files
to the box), its caret where it was as it's focused again: a chat come back to (its tab, its row), whatever else in it was
clicked before it was left, has it at the end of what was typed, or where it was put in it, its words scrolled as they
were (past 240 they scroll), never at the start (Mathew's call, Jan 1: "when i switch tabs the cursor should goto the end
of the text not the start in the messagebox"). A box made again as it's come back to has it at the end of its words, as
that call has it, scrolled to them: the board's, and a chat's past those `KeptChats` keeps (As it was left); as words the
app sets do (a draft put back). Each of those scrolls is a scroll put back (Space), in the frame the box shows in: it shows
no thumb of its own (one the user's own scroll showed just before the box went, 800 ms, runs out as it would have). What's
typed shows with all it changes (Send back in Stop's or Resume's place, the placeholder gone, the buttons under it) in one
frame. Other fields (an answer's, a message's edit box, instructions) are the browser's own.

### Undo in text — `installTextUndo` (`textUndo.ts`), `MessageField`

Every box the user types in, its chat boxes, a PR bot's instructions, a name being changed, Settings' fields (every
textarea and text input; not a password's; a code editor keeps its own), is undone the same way (the user's call, Dec
18: "all textboxes should use a component or shared system that lets you undo in a rich way instead of character by
character"): an input box by its editor's history (`MessageField`), every other by one system, installed once as the
window starts. The browser's own took typing back a letter at a time; this takes it back as text editors do
(ProseMirror's and CodeMirror's history, Lexical's, Cocoa's text system): a run of typing at once, till a pause of 500
ms (their newGroupDelay), the caret moved, or typing turned to deleting (or back), each ending it; a paste, a cut, a
drop, a new line or a correction a step of its own; a dictation's words one, however long its pauses, till an edit or
the caret moved ends it. ⌘Z (Ctrl+Z) takes the last step back, ⇧⌘Z (Ctrl+Y, Ctrl+⇧Z) puts it back, the caret or
selection where it was; an edit after drops what's left to redo; the Edit menu's Undo and Redo, and a field's right-click
menu's, do the same, whichever field it is (`text:undo`; a password's are Chromium's). A box the
app sets (a draft put back, a message sent and its box cleared) starts its history again there: what it set, and what
was sent, is never put back. 100 steps kept a box, the field's own words at each.

### Skills — `skills` (the team's server), `read_skill`, `SkillMenu`, `.skill-chip`

A project's skills say how to do something in it (review its UI, write its release notes), and every agent of the project
gets them by default (the user's call, Dec 19: "skills canonically are a list of files that every agent gets by default
that instruct it on how to do things like ui review ... real skills per each project, similar to how we have memories per
project"). A project not on the list of a team shared with (its team not shared with yet, or no GitHub repository: Sharing,
below) has its own, kept on this computer (`localSkills.ts`, Project settings › Skills with Only you after its name), till it's on one: then they go up to
its team, each gone from here once it's there (one the team has word for word just gone; a name it has, with a number).
On a team's list they're the team's, kept on its server as its memories are ("we need skills to be cloud based like memories",
not in the repository), for projects on its list with a GitHub repository; but where a memory is only its author's to
change, a skill is every member's to read, add, change and delete (`supabase/migrations`' project_skills: its table,
rules and realtime; until a team's server has it applied, Project settings › Skills says it doesn't keep skills yet, and
agents get none). Each has a name (lowercase letters, digits and hyphens, as Claude Code names a skill's; typed otherwise,
made so: UI review, ui-review), when to use it (a line), and what it says; who changed it last, and when. A change is from
the version read: a teammate's since, none's saved over it, it's said so, and it's shown as it is now. A copy's kept on
this computer, synced as it's read (a folder for each, its `SKILL.md` as Claude Code keeps them, and a README; local edits
overwritten): Project settings › Skills' Open skills folder opens it. Every agent of the project (a task's Main agent and its
agents, background agents, a PR bot's reviews), while signed in to its team, gets their list in its system prompt
(`<project_skills>`, a line each, its name and when to use it, 4000 characters at most; read again at most 30 s apart,
and waited on 1.5 s at most), and `read_skill`, which reads one by name: what it says, and who changed it last; its line
in the chat Read the <name> skill.

The user calls one by its name, as in Claude Code: `/ui-review the login page` (the user's call, Dec 24: "allow
/{command} or whatever using the standard convention for this"), at a message's start or anywhere in it, as many as it
needs ("i should be able to type /skill in the middle of the text not just as the first tihng"). A / that starts a word
in a chat's box or the board's opens a menu of the project's skills over it (`SkillMenu`: a Menu, 360 wide or as wide as
a narrower box, at the box's left edge, 6 over it; a long one scrolls with no scrollbar, as a picker's searched list):
each its name, whole, and when to use it at its right, cut short. As more's typed, those whose names have it, the ones
that start with it first. The box keeps the focus. ↑ and ↓ move in it; ↩ or Tab puts the one lit in the box, a space
after it, for what it's for to be typed (one step to undo); ↩ on a name typed in full, with nothing else in the box,
sends it. Escape shuts it (and stops no reply), as a space, the caret out of the name or a click elsewhere does. With no
skills there's none, nor in a teammate's task's box.

In the box it's a thing, not text (the user's calls, Dec 24: "can we make it appear as a "thing" in the input area
instead of just plaintext", "a ltitle inline thing that can be deleted all at once"), once it's picked, or its name's
typed and ended with a space (`skillChip.ts`): its icon as in Project settings (`BookOpen`, 12, `--muted`) and its name,
no / before it, at the words' own size, on `--selected`, `--radius-sm`, as tall as a line (21), 6 in at each side, 2
more between it and the spaces around it; wider than the box, its name's cut short. The caret goes past it in one, never
in it. ⌫ right after it turns it back to text, `/ui-review` with its menu open, as while it was typed ("if user
backspaces it can we turn it back to text"), to be changed or deleted a letter at a time; a space typed after it, or the
caret gone from it, and it's a thing again. ⌥⌫, or ⌦ before it, takes all of it out; ⌘Z puts it back.

Words typed, pasted or dictated right beside it leave it a thing ("if user types a char before it it becomes not a
"tihng" anymore can u fix"): a space goes between them, and out again as they're deleted. A comma or a full stop typed
after it goes right against it, in place of its space. Selected in part, it's selected whole, in one color with the
words beside it (`--selection`). In the text it's still `/ui-review`: in a draft kept, copied, and sent. Only a skill's
name that starts a word: `/tmp is full`, `src/ui-review`, `/ui-review.md` and a web address are as typed; while the
caret's in a name being put right, it's text.

The message stays as typed. Its agent, any of them, gets what each skill it calls says
before it (`shared/skillCall.ts` withSkills), as it is at that reply, with what it's called with (what's typed after it,
up to the next one called or the comma, full stop or bracket right after it) in Claude Code's placeholders:
`$ARGUMENTS`, all of it; `$ARGUMENTS[0]` or `$0`, its first word or "words in quotes"; `\$0`, a plain $0. Not its named
ones, which a SKILL.md lists in settings of its own that a skill here doesn't have. The name never goes first: Claude
Code takes a message that starts with a / as a command of its own, and tells the model there's none so named, or runs
its own (`/review`). A / with no skill's name after it (a typo, a path) goes as typed, as does what the app itself tells
an agent (a command's output, an agent's report). `/compact` is the app's own, not in the menu.

### Sharing — `sharing.ts`, `ShareTeamDialog`

Every account starts with its own team, "<first name>’s team", shown as every team is (the user's call, Dec 20: "User should
not have to create a team they should still start out with a team eg Mathews Team"), but what's made in a team (its
sessions, memories and skills) stays on this computer till it's shared with: "when they want to share with others or accept
invite it should make them click that modal thing that allows us to securely store their data (sessions, memories, skill
files) across team, private and never trained on". Whether a team shares is its owners' call, for everyone in it (the
user's call, Dec 21: "Who decides ... yes this sounds good"): its switch on the server (supabase/migrations' team_sharing),
off for a new team, turned on as an owner invites someone (the Share dialog, below) or in Settings › Team's Team sharing
(owners' a switch, with what it does asked first either way; others see On or Off where it is), and joining a team that
shares is the yes (the invite page says so in the Share dialog's words; a team that doesn't share has no link that shows
it, and nobody new joins). Teams already sharing as it came stayed on (a session, a project or a second member). From a
server without the switch, each computer says yes for itself, as before: once that's said here, or a session of the
account's is on it already. Till then: nothing of it goes up
(no session, project, memory or skill), its projects' memories and skills are kept on this computer (Only you after their
names), and it has no invite link: its Invite link row has Create link… instead. Inviting anyone asks first: Create link…,
Add a member, or Invite people… (Share your work with <team>?: Void will securely store your sessions, memories and skills
so everyone in <team> can see them. Other teams and workspaces are not affected. Preview shared files ↗ (`LinkArrow`), a link out of the app
(its arrow after it): Cancel or Share; the user's words, Dec 20, the link's Dec 31). Preview shared files opens in Finder one
folder of the team's, `sharedFiles.ts`, made afresh from this computer's files each time: its README, Sessions (each as Share
sends its chats), Memories and Skills (each file named for its project too). Void keeps them in files of every team's
(threads/, local/), so the folder is a copy, not a folder that's synced: what's edited there changes nothing shared. Share: its link there (Add a member's focused), and what's made in it goes up: its sessions
(Just me's stay here; so do archived ones: Archive takes one down from the team, Restore sends it again, the user's call,
Dec 21), its projects on its list, their skills, and each memory with its session. Agents can create, revise and delete
memories on this computer before sharing. Void uploads an agent-written memory as `manual` only when the task it came
from is shared. If the task stays local (for example, it's archived), the memory stays here and the project's agents
can still read it. Private (Just me) chats and read-only helpers can't publish memories.
A team joined elsewhere is asked nothing (from a server without the switch it was asked about the first time the app saw
it: Not now or Share). Someone who isn't an owner inviting to a team that doesn't share is told only its owners can turn it
on. New team asks nothing: a new team is its maker's alone.

Turned off (local only; the user's call, Dec 21, "if local only, then u shouldnt see teammate sessions"): nothing of the
team's work goes up (the server refuses it, so an older copy of the app can't either), each computer takes its own sessions
down (`cloudSync.ts` takeDown), its members' sessions aren't shown, memories and skills stay as they are in the cloud (its
projects' agents use this computer's own), its PR bots go on as last read, nothing of their reviews going up (PR bots), and
teammates' messages stop. Analytics turns off for everyone in it, once (`teamSharing.ts`: "turning 1
setting makes it fully private for a company"): each person's Analytics stays their own switch to turn on again, and
turning a team's sharing on turns nobody's on. No third switch over the two: VS Code's telemetry is one setting too, and
its online features are separate.

### Lit — `[data-linked]`, `SettingsLink`

Where the user's come back to, shown and lit: a ring round it (2 of `--accent`, white in the dark, 2 out from its edge; an
outline, so nothing moves), once, on from the start, held a moment, then fading slowly away, 3.2 s in all, as round a moved
row (the user's calls, Dec 22: "just have it flicker once", "dont have an inital pause at all just have it start
highlighted"; Dec 23: "a white ring type thing that slowly fades"), and it's out; its background, words and own outline as
they were. Only there, and on a project's row its menus send the user to (the user's call, Dec 31, of a ring on every link
into Settings: "we way overuse that"): a project's menus' Project settings ring its row in Settings › Team's list, which
opens them (Mathew's call, Dec 31: "when i click on project settings i asked u to make it so it takes u to project settings
page directly this is bad it should do what it did before with shwing the outline on the project in settings or
whatever"), and Back from a project's settings to that list rings it again ("when you click back, you can show the
indicator on it"); a board's row gone to (View on board, Back) and PR bots' + (its onboarding closed into it) ring the
same, by the app (Rows gone to). A card's row lit, the card's whole width, has the ring inside it (the card's
edges would clip one outside) with rounded corners (`--radius-md`; the user's call, Dec 20: "rounded not sharp square").
An input box's is in its own outline's place, one line, never two with a gap between (Andrew's call, Jan 1: "currently it gets a
dobule border which is bad").
So does a tab beside the chat, in its own corners: its bar would clip one outside. Lit again,
its light starts over; another lit, the one before is out at once.

Whatever sends the user to a tab beside the chat that's open already lights it, in front or not, so a click always shows where
it went (Andrew's call, Jan 1, of the chat's Background line, which didn't: "should highlight the tab if it's already open, like
anything else"): a link, a file, a turn's changes, a background agent's or command's line, a command run in Terminal, a tab's key,
a New tab's choice, and what one tab opens in another (Changes' Edit file). It's `openBeside`'s and `goToTab`'s own (shell.ts), never a
caller's to remember. Not lit: a tab just made (but one made behind, with ⌘ or ⇧), one picked or dragged in the bar, one an agent brings to the
front, what a tab shows within itself, nor the column shown by what also hides it (its button, Terminal's ⌃`) or with a page gone to for a side chat
or a PR bot's run, whose row's ringed (`showBeside`). Another chat's page shown, it's out at once.

A link into Settings (`SettingsLink`) opens it once it's read (as its row in the sidebar does: read as the link's reached,
pointed at or come to by the keyboard) on its page, what it asks for ready there, not ringed (but a project's row, above):
what it points at brought into sight where it's out of it, its middle in the page's middle as near as the page scrolls
(taller than the page, its top at the page's top). The links: a project's menus' Project settings, Team's list, its row
ringed; Add provider (the model menu's +, the input box's Add provider; Toggles' Default model with no provider; an error popup's
"Settings" where a provider's asked for, "Add a provider in Settings to get replies."; and a message sent with no provider
connected, which isn't sent, but stays in its box, for once one is: Andrew's call, Dec 25; a teammate's agent's needs none
here), Providers with their list open, its search focused, its outline saying so (the user's call, Dec 31: "the added
provider thing should start opened"); a coding agent signed out (its error popup's "Settings › Providers", the model menu's
Sign in), its Sign in focused, its row's (its form's, opened, where it has none); Invite people…'s New team, Team's New
team's field open, focused; a team's View team (the team limit's), its team's card from its name; billing's way back from
the web, its team's plan, the plan saying what came of it. Checks follow each (`e2e/settings-links.js`). In Settings
itself, Team's Add a member focuses its team's invite link (the field), its outline saying so: out of sight (under a fade
too), brought to the page's middle first, at once (`e2e/teams.js`).

### Pill — `.pill`


A picker's button where there's no room for a field (the model, the effort, a worktree, a chat's mode): 28 tall, `--radius-sm`, its
icon and words in `--muted`, pointed at, open or not (clicking never darkens them), its chevron in its middle as its icon is
(never sat on its words' baseline); `--hover` when pointed at or open. Its words a pixel up, as every word beside an icon
is. In a setting's row it's at the row's right, its list lined up with its right (On or off). Its
list is a select's (`Picker`), or, where one of its entries leads to more (the project picker's New project), a menu's
(`PillMenu`): the same, 6 under it, at least as wide, the one picked by its background, the focus back on it once one's picked
(a key typed then picks nothing: it goes to the chat's input box, as one typed on any button does). One
only to read (`.static`: Just me, a task's maker) is pointed at the same, with no text cursor and
nothing to select. The × on Just me, file chips, pending comments, errors, search fields and individual settings
shows on hover, with its space reserved. Tabs overlay their × on the content.

### Bar — `.bar`

32 tall over its 1px `--border`. A page's top bar is its title bar: its crumbs (Project › title), where it has a project,
then its title (`.bar-title`, 500) and a detail (`.bar-detail`, `--muted`) at the left; nothing else to click, and it
moves the window, as no other bar does. What's clicked goes in a bar under it, the same: the page's tabs at the left, its actions (`.bar-actions`: icon buttons and ghost buttons, 4
apart) at the right; over a chat, the column beside it has its tabs in that row too, under the title bar, which spans
both. A page with nothing to click has its title bar alone (the Kanban, Plugins). Where nothing's in the title bar, it moves the
window, and it alone, as it's the one at the window's top: a bar of tabs, a pane's and a page's under it never do (Andrew's call, Dec 29:
"you need to fix everywhere besides the app's true header"; every bar did till then); a press there never reaches the page (the window's drag area keeps it), so the main process tells the page
(`window:drag-pressed`, as it's pressed: `will-move`) and the page leaves the text field typed in, as a press anywhere
else leaves it (the user's call, Dec 18: "I'm clicking out of text in header etc and it's not unfocusing").

### Project › title — `.crumb`

A session page starts with its project, a button that opens the project's page (A project's page; its board, its row there
lit, till Mathew's call, Jan 2). When opened from All projects, All projects is the first button, which opens its board, the
session's row there lit as Back's is, followed by the project's own. Neither has an arrow before it: Back is a button
of its own, at the sidebar's top (Back and forward; it shared the first button till Dec 24). A board's name starts where a
session page's project does, so it never moves between them: 12 in, as the first tab's dot or words are under it. Each
breadcrumb has a 40px hit area with a 32px hover fill inset 4px from the bar’s edges; a session's own title, clicked to rename
(`SessionTitle`), too, the text cursor over it, its words where they were, so every crumb that does something is lit alike
(the user's call, Dec 31: "we need a BG hover on ... all of them"). Use `CrumbSeparator` in every
breadcrumb, including pane headers, preview links, an empty browser tab's previews and closed chat locations. If either item has its own hover background, leave 14px on both sides
of the visible chevron. Measure from the edge of the hover fill even at rest, and from the text or icon on
a plain side. That keeps Project › title balanced. When neither item has its own background, leave 8px on
both sides, as in a closed chat’s project › worktree or a single preview link. The preview’s 12px chevron
has 4px margins to give that same gap.
The bar's words (its crumbs', its title's, its facts') sit on its
middle, the room over them the room under them to its line, not a pixel up as words beside icons elsewhere are (the user's
call, Dec 17: "the whole row has a few pixels of space below it"), the bar a pixel taller than its 40 with that pixel at
its top, under the window's edge (macOS draws a line about a pixel thick there), so what's in it shows as far from that
edge as from its own line, every box on a whole pixel, the window's buttons a pixel down with it; the bar 6 in at its right
as at its left (the lesser of the two: the user's call, Dec 17). Its breadcrumbs (its crumbs, its title, a board's name, a
pane's page's crumbs too) are the body's words, `--text-md` at the regular weight, no bolder nor bigger (the user's call,
Dec 17); then a chevron (`ChevronRight`, 14, `--faint`), then its title, cut short with an ellipsis before
the project's name is. At the title bar's
right, a task's facts (`TaskFacts`), 2 apart: the schedule's mark of the chat its page is, if it has a schedule (Triggers), then who made it (a pill only to read: their Avatar and name), pointed at as any pill is. No
priority or status (the user's call, Dec 21).
Command approvals appear in the conversation (Asks). Submit review is in the PR tab.
A stopped reply can take a while to end (a coding agent ends its own turn), which the user never waits on: from the frame
Stop's pressed the chat shows as the stop leaves it, never a spinner (the user's call, Dec 23: "when I stop there's a loading
symbol fuck that stops and their subsequent behavior should appear to happen instantly"). Its activity line's gone, its
calls going show Stopped, the board and sidebar show it idle, and the empty input box offers Resume. A message sent
meanwhile goes at once, shown sent, the next turn: answered once the agent's ended (`main/threads.ts` queued). Stop with
the user's messages queued stops the reply before they're sent, so none goes into it, one whose agent takes messages in as it
goes too: all of them shown sent at once, its line Thinking into the next turn, which answers them. A reset (Stop on a turn's one message, or Reset) and its Undo reset show at once too, the
main process catching up behind them; what's sent meanwhile goes after (`chatDraft.ts` inTurn). A change shown before the
main process has it stays over every state read till it answers (`queries.ts` withPending). An agent run through its SDK
(`cli-agents/claude-code.ts`) is stopped as a person's Esc in a terminal stops it (the SDK's interrupt), so its own record keeps
what it had written: its process ended
outright, it lost that, and its next turn found "No response requested." in its place, which it then apologized for, a thing
the user never saw (the user's call, Dec 23: "why is it telling user ... some random error they don't even know about ... fix
it at its core"); ended outright only if it hasn't ended its turn 5 s on. Every agent's system prompt says such a reply, in a
chat from before, was the user stopping it, never to be mentioned. And every agent going on in its conversation after a reply
it was cut off in (stopped, or a message sent into it) is told so with its next prompt, with the last of what the user saw of
it (`cli-agents/reply.ts` cutOff): an agent's own record can lose what it had written as it was stopped.
A message goes to an agent once (the user's report, Dec 26: "sometimes messages get double sent"). Stopped before its first
words, a reply leaves nothing in the chat to say the messages before it were read, so Claude Code and Codex say which are in their
conversation, that's kept with the chat (`Thread.agentSession`'s `has`), and the next prompt leaves those out; Resume then asks
it to go on. One not known to be there goes again, never lost: an ACP agent's, which can't say, or a reply's that failed. A
conversation its agent no longer has starts anew, told the whole chat.
When you stop a chat, a reply runs out of steps or fails, or Void quits during a reply and it can't go on by itself (below; not
one waiting for its model, which goes on by itself once that's back, and only then can),
the empty input box offers Resume in Send’s place (`Play`, 12px, filled, on a faint circle, `--selected`: Send; tooltip “Resume”; the user's
call, Dec 23, "whenever u use a play button make it filled in not unfilled"; Run in terminal's `Play` filled too). Typing or attaching a file
brings Send back. Resume takes an explicit click or keyboard activation. An empty Return in the text field does nothing.
After an update, quit or crash, the chat keeps the partial reply and completed tool calls. An “Interrupted” line
in the conversation shows a yellow `TriangleAlert` (13px, `--warning`). Use the same warning at 14px for interrupted
background agents and the affected tab in a task with several agents. An intentional Stop gets no warning.
A quit or an update (⌘Q, Quit, the last window closed, logging out: any quit Void sees) resumes the chats it cut off by
itself, once Void has started again and its window is drawn (the user's call, Dec 22; Mathew's, Jan 1: "it should resume
automatically as if user pressed resume button"): as Resume would, “Continue from
where you were interrupted.” (the app's words) for a reply cut off partway, the prompt asked again for one cut off before its first
words. Agents too, each still owing its parent its report. Till each goes on, it's shown at work from the window's first frame,
an agent on its card in Background too, never Interrupted on the way: its reply's plan at the chat's end, Thinking after what
the quit cut off, as once it's begun; what's sent meanwhile waits in its queue for it, then goes in before its Resume words, as
Resume has what's queued; its Stop stops it, as a Stop stops a reply, and it never goes on. One that can't go on by itself (with
no model of its own, archived, hidden; one whose model its provider, there, no longer lists, as it was last listed:
`known-providers.json`, which has live providers alone) is Interrupted from that frame, never at work. One waiting on the user
(an approval, an answer, a key) isn't cut off at all: it's still asking (Asks).
One whose own model's provider is lost as Void starts (a local one not up yet, signed out, its key gone: its reply would fall
back to another, maybe a cloud one, which only the user may choose) waits for it, the model still its own in the model menu,
unplugged: “Interrupted: waiting for” its model (a runtime not running yet), or the provider named and what to do about it, one
form for each, Settings a link there (“Interrupted: Claude Code isn't signed in. Sign in again in Settings › Providers.”;
“Interrupted: OpenRouter isn't connected. Connect it in Settings.”), said again as that changes; from the window's first frame
where Void reads its providers before the window's made, for half a second at most, else once that's known, reading them never
holding the window up for long. It goes on by itself once that's back, as the quit's others do, with Resume's words, never on
another (Mathew's call, Jan 2, over Andrew's of Dec 22, which left it for Resume): looked for again at once, every 30 s
(`main/backOnline.ts`), and as a provider's connected or signed in to. No Resume's offered meanwhile, which could only fail and end
its wait; another model picked in the menu, it waits no more: Interrupted, for Resume on that one (anything else changed there,
it waits on, on its own). A model its provider, there, no longer lists (retired, renamed), or one whose provider, or its account,
was removed in Settings, can't come back by itself: it's never waited for, but Interrupted, for Resume on the model the menu shows. Not a PR bot's review (its run settles it),
nor one just stopped (its Stop not yet saved): those keep Interrupted and Resume.
Nothing under way as Void closed is done twice as its reply goes on after it (Andrew's list of bugs, Jan 1: "the agent can send it
twice"): a call that says what it ends with if it's stopped (a message on its way: whether it had left) is saved so, as a Stop
saves it (`ReplyDraft.endCalls`); any other left unfinished (a command, a plugin's call) is kept ended as cut off, opening to
Stopped, its model or agent told it may or may not have done what it does, to check before doing it again (`SAID_NO.cutShort`;
till Jan 2 such a call was left out of the saved reply, as if never made: Andrew's of Dec 20).
After a crash or a Force Quit, the same, once (Mathew's call, Jan 2, over Andrew's of Dec 22: nothing went on by itself): the
replies it cut off, as their drafts have them, go on by themselves as Void starts again: a run marks itself in a quit's list's
place (`resume-after-quit.json`) till it quits, so the mark found is a crash's (neither found, the last run was an earlier
version's, and its replies wait for Resume). One that was itself going on after a crash, cut off by another
(`Snapshot.afterCrash`), is left Interrupted, for Resume, so a crash can't repeat.
A reply that fails is Interrupted too, on its rows and tab as well, never an error popup's, nor said as if it were the reply
(the user's calls, Dec 24: "i thought they would show as interrupted or something", "why is it appearing as a plaintext
message and not an error?"). Its line says why after “Interrupted: ”, in its agent's or provider's own words, all of them,
wrapped (`.interrupted-why`), to read, select and copy, and with a link where they send you to Settings, as an error popup's;
past 8 lines it scrolls. It's kept with the chat (`Thread.failed`) till its next reply starts, a restart too. Resume goes on in
the reply it had begun, with nothing said in the chat.
One the connection cut off says “Interrupted: connection lost”, and goes on by itself once that's back (the user's call, Dec
24: "yes they should resume"; `main/backOnline.ts`): those that would after a quit, each from where it stopped, an agent still
owing its parent its report; one that can't is left Interrupted, saying why. Void finds out for itself whether there's internet, the
same way for every provider, never by an agent's error codes or words (the user's call, Dec 24: "were you planning on making
cursor, codex, api keys etc work too?"; `main/connection.ts`): whether the computer's on a network, then whether either of two
sites it uses anyway (GitHub, models.dev) answers. Asked as a reply fails; then, while a chat waits, of the computer every 5 s
and of the sites as it's back on a network and every 30 s, but not till it's been awake for 15 s (asleep with its lid closed, a
Mac wakes for seconds at a time). Where neither site ever answers (a firewall), a failure is only that. A local model's needs
no internet, one an agent runs (OpenCode's Ollama) too; nor is a reply that finished ever one cut off, whatever the network.
What comes to the chat meanwhile, a command's report or another chat's message, waits there for it.
Stop ends every call the reply has going, at once (the user's call, Dec 20: "when the user cancels a running session, we
need to stop all its running tools (but not bg tasks)"): a command killed with all it started, a wait given up (on a
command, a page, a background agent it waited on, which stops too), whatever else it was doing let go. Each stays in the
reply, its tool's icon kept, opening to “Stopped” (Asks), and its agent's told who stopped it. What it set going in the
background goes on: a command run in the background, a background agent it didn't wait on, a preview's server.
A reply that reached the step limit ends with a quiet line (`CirclePause`,
"Ran out of steps"). The 500-step guard catches loops. Claude Code and Codex have no such limit.
The project row in the sidebar opens its page (A project's page). A session's tab bar starts with the page's tabs, 2 in from its left (as far
as from its top and bottom), then +, each 2 apart.

A run opened from the Background tab has its own bar (`.sub-bar`, 32). Its first crumb, an arrow (`ArrowLeft`, 16,
`--muted`) and Background, returns to the list.
A chevron separates the breadcrumb from the run title.

### Back and forward — `PageNav`, `.title-nav`

At the right end of the sidebar's top bar (the user's calls, Dec 24: "can we add a history of sessions viewed and let the user
go back and forth"; then "back and forward buttons should go on rhs of top leftsidebar bar, they're in weird place rn", after
they sat right after the window's buttons; the user's call, Dec 26, again, over Andrew's move back by the window's buttons), are
two icon buttons, 2 apart: Back and Forward (`ArrowLeft`, `ArrowRight`). There's no list of the pages viewed (the user's call,
Dec 24: "remove the history icon, back and forth alone is fine"). They're level with the window's buttons and the title bar's
words, 8 in from the sidebar's edge, as the rows under them are. The strip is 48 tall on every platform. They stay put from page
to page, at the sidebar's end whatever its width.

Back goes to the page shown before this one, and Forward to the one Back left, as a browser's do (`pageHistory.ts`). Boards
count, a project's page and its board each a page of its own, and every session, another's tab too (a tab is a session: A task). A teammate's shows once it's read.
Each comes back as it was left. Opening another page clears what was forward. Switching the worktree in a board's box adds
nothing. A page deleted or archived since, or another team's, is passed over. With none left that way, the button's
off. Pointing at a button reads what it goes to.

Back to a board (or All projects' crumb) puts it where it was left scrolled, from its first frame; a project's page, with
nothing on it to scroll or light, is only shown. The row of the page left is briefly
highlighted as View on board does, not selected, and scrolled to only if it's out of sight (the user's call, Dec 22: "we
shouldnt scroll them to the place on the board where the thing is"). Its filters are as they were left (Filter).

⌘← and ⌘→ do the same wherever the keys aren't a field's: nothing focused, a button, a row, a chat's box with nothing in it.
A page come to by them doesn't give its box the focus, as opening it does, till something's clicked or pressed: with a draft in it, it'd
keep the next ⌘← to itself (Andrew's call, Dec 29: "make cmd back/forth not focus that inputarea"). Typing or pasting there still goes into the box, ↩ sends its draft and Escape stops its reply.
In a field with words in it they go to the line's start or end. A menu, a dialog or a list keeps its own (`backKeys.ts`).
⌘W goes back too, on a page with no tab to close, but not from a board or a project's page. A session with no other tabs it leaves for its
project's page, whatever page opened it (Layouts, A project's page).

### Just me — `.task-share-icon`

Every task in a project on GitHub (its folder's origin there: the only ones sync sends) is shared with the team, unless
it's made in Just me (not "incognito" or "private": nothing's deleted or kept from anything, it's only not shared):
each local board offers Just me in both its ⋯ and right-click menus. The choice applies to the next task sent from
that board and turns off once the task is sent, or once the board's left for another page or board (the user's call,
Dec 18: "if i navigate away to other page it should turn just me off"; held only while the app's open). While its board shows in Just me, the whole window is violet
(`.app.incognito`: the page, the sidebar a shade deeper, the lines, the input box, hover and picked rows all of that hue,
nothing plain white or black) and the task box says it (its Just me pill); nothing at the board's top does.
On a GitHub board, only Just me tasks show an icon (`User`, 14 wide, `--muted`), at a row's right, before its time (the user's call, Dec 19, the board's columns: "the justme move to the who or justme").
Shared rows have the accessible description "Shared with team". Both use the normal row background.

### Tabs — `.tab`, `.tab-bar`

Words in `--text` (an icon by them `--muted`), as a row's are, shown or not, pointed at or not: nothing darkens or gets
bolder. As rows have it, `--hover` behind one pointed at and `--selected` behind the one shown (`--radius-sm`, 28 tall in
a bar, 24 in a pane's `.tab-bar`), no line under it; dragged, on `--bg`. Pointed at, the hand, as its × and the bar's
+ have it too (the user's call, Dec 17: the + kept the arrow while all else in the bar had the hand). Tabs are 2 apart, the room between them to see, not a gap to point at:
each tab is its trigger all over and halfway across the room either side (one unseen strip, the trigger's own, its × above
it), so along them the pointer is always over one, and there it's pointed at, clicked, right-clicked, dragged and
middle-clicked as on its words, right of its × too (the user's calls, Dec 17); a + reaches across its half the same way.
The first is 2 in from its bar's left, as from its top and bottom, in every bar of tabs: the chat's, a side column's, a pull
request's parts' and Files' open files' (Mathew's calls, Jan 2: "horizontal space between tab and wall is too big in right
sidebar compared to main session tabs", "you dindt fix this in general still in PR subtabs and who knows where else it is still
too big"; a side column's 4, a pull request's parts' 6 and open files' none till then), its first few pixels the split line's
to grab (the resize library's room reaches 4.5 either side of a line, whatever's drawn over it: pointed at there, the resize
cursor; past it, the tab), and the chat's + after the last as far from what ends its bar,
2: from the side panel's toggle, as the column's + is from it, or, the side panel open, from the chat's column's edge, its
last few pixels the line's to grab there as well (Mathew's call, Dec 31: "this rightmost plus button ... has
too much space to its right, more than the left most tab has to its left"); more than fit scroll sideways in their bar (the page never scrolls for them), out to
its edges: scrolled, they run right to the bar's edge (or to the buttons after them), never cut off short of it over a
strip of the bar, the insets inside what scrolls. The side panel's, and its open files', fade out at an edge with more past it, over the first 24
scrolled, as every scrolling area does (Nothing under a fade; Andrew's call, Jan 1: "fade instead of having a hard scroll
cutoff"); the chat's are cut off sharp there. A bar's + never scrolls with them, so it's always in sight: right after
the last tab while they fit, at the bar's end, 2 from what ends it, while they scroll (core controls stay put: the column
beside the chat, opened, had pushed the chat's + past its column's edge, Dec 31). Their scrollbar VS Code's (the list's own hidden): a thumb 3 high,
`--scrollbar`, floating over the bar's bottom edge, taking no room, fading in quickly as they're pointed at or scrolled by the
user, and out as soon as the pointer leaves them (scrolled while not pointed at, a moment after); a wheel turned up or down scrolls them sideways. The tab shown is kept in sight, whole (its × and its lines too),
with a generous 64 of what's before it and 32 of what's after (the next tab's start) in sight with it: picked, or as the
bar narrows (the column beside the chat opening as it's clicked), it's scrolled no further than that needs, at once, only
its bar scrolling. The tabs' bar is as wide as its tabs and their +, no wider (narrowing, as more than fit, to scroll).
Agent, side panel and file tabs show their × while the pointer is over the tab. One that can't be closed (a teammate's
session's tabs: theirs to close) has none, pointed at or not, its room its state's, kept, so it's as wide either way, nothing of
it dimmed: never a × that can't close (the user's call, Dec 31, of one that showed the hand).
Tabbing to the close button also reveals it, with a focus ring and a tooltip naming the action and the tab.
The 18px square button sits 4px from the right edge, over an agent tab's state, or a side or file tab's label or unsaved
dot. A side or file tab's content fades to transparent in the 12px before the ×. Both the mask and button appear and disappear
in the same frame. The tab keeps its width. File tabs are at least 48px wide so a click in the center selects the file.
A task tab has 10px of padding at each end, 8px from its name to the line counts, and 4px between the counts (Andrew's
spacing, back at the user's call, Dec 23: "tab spaces should just be what Andrew had ... no space devoted to x").
Each tab and its × show the pointing hand. The bar behind them shows the arrow.
A count after a tab's words is a `.count`. A header tab's words are as wide as they are rounded up to a
whole pixel, so whatever follows the tabs (a task's +) sits on whole pixels, whatever the tabs say.

### List item — `.list-item`

Every list's rows are these, as the sidebar's (`.row`) and a menu's are: 28 tall (`.large` 32),
`--radius-sm`, its words 8 in, an icon (14, `--muted`) 8 before them, a detail after them (`.list-detail`, `--text-sm`
in `--muted`), when at its right end (`.list-time`, `--text-sm` in `--faint`), buttons at its right (`.icon-button.small`). `--hover` when pointed at, unless it's disabled (it has
nothing to open); `--selected` when it's the one shown, pointed at or not. Rows in a list are 2 apart. The sidebar's rows touch instead
(All projects' too): each 4 taller (32), its background 1 in from its top and bottom (30), so they seem 2 apart with no space between
them that's no row's (the user's call, Dec 31: "rows in left sidebar should be very slightly less tall"; 34, their background
32, till then).

### Hover buttons — `.row-buttons`, `.row-button`

A row's ⋯ (and the other small buttons at its end: a changed file's Edit file, a plugin's Retry, All projects' +): 24 square, shown on
hover (and while its menu is open), their space kept while hidden; each its own, 2 apart, `--radius-sm` corners, nothing
behind them till one's pointed at, which has its own fill (the user's call, Dec 24: a project row's ⋯ and + "appear wih a bg
before i even hovered over them ... in a group when they should be their own buttons ... not have such sharp rounding"); a
long project name keeps clear of them (`.row-fill`). In the sidebar and on the board, the last one's icon is as far in
from its row's end as a session's tag is from its start (the user's call, Dec 25: "the ... button on rhs has more space to its
right than the tag does to the left; namely tag shuld have same amount ot its right/left that the ... has on its right/left"): 11,
its 24 box 6 in, in the sidebar (a session's ⋯, a project's +, All projects' +) and on the board alike (a row's tag and ⋯, a
heading's caret: `--board-in`; the user's call, Dec 26: "it should be the same as in sidebar; sidebar when i
hover clearly buton has more space to left/right than projectboard"; 8 on the board till then, its box 3 in). Elsewhere it's as far in from the row's end as from the top and bottom of the row's background: (its
height − 24) / 2, so 2 in a changed file's header (28) and 4 in a plugin's (32). On the board, as in the sidebar, ⋯ takes its
status's place, at its right end, and it's in the same place on a PR bot's row (the user's call, Dec 23: "the ... should go in
rightmost column"). Buttons with an action of their own
show the pointing hand.

### Add a comment — `.commentable`

A line that takes a comment (a pull request's Files changed), pointed at anywhere along it, has a + at its gutter's end,
by its code, as GitHub's has: in a lane of its own there (its new number's cell 20 wider than Changes' is), so it covers
neither the number nor the code. 16 square, `--radius-xs`, `--accent` with its `Plus` (14) in `--on-accent`, a primary
button's colors; pointed at (it or the line's numbers), a primary button's film. It, or either of the line's numbers,
clicked: a comment's written under the line, pending till the review's submitted. The numbers show the pointing hand.

### Avatar — `Avatar`, `.avatar`

A person, beside what they said or made (a teammate's message, a teammate's session's row, their name its tooltip, a session's
maker at its title bar's right, a team's members in Settings): their initials, one or two (`--text-2xs` 600, in white), on a circle 20 across, in a flat color their name picks, so
the same name always has the same one. In a board's filter, theirs is what's clicked to see only their sessions (Filter).

### Provider icon — `ProviderIcon`, `.provider-icon`

A model's provider (the model menu's filter, Providers' rows and the list to add one from): its logo (Lobe Icons; GitLab's,
Simple Icons'), bundled, never fetched, 14 square, in the color of what it's in, by its ID (models.dev's providers' where a
brand's mark is known for them, the coding agents', Hermes's NousResearch, Muse Code's Meta) or the start of it, its
`<title>` taken off, its brand's own for dark where it has one (Hermes's, Hugging Face's: Logo); one with none known (most of
models.dev's gateways; Pi's is another Pi's), its name's first letter (`--text-xs` 500, drawn by its CSS, so it's no part
of the row's words) on a square of `--bubble`, `--radius-xs`.

### Bot icon — `BotIcon`

A PR bot, wherever an icon stands for one: our robot (`BotIcon`: a squircle head, between a square and an oval, the user's pick, Dec
20, robot 20 of the icon gallery, made taller (15.5 by 12), an ear on each side, its antenna (its dot a bit bigger than lucide's: the
user's call, Dec 20) and two round eyes, so it reads as a robot's head at 14 (the user's call, Dec 31: "the bot icon looks like shit";
a wider head with two short upright strokes for eyes read as a power button till then); its head in its box's middle, so it sits level
with the words beside it, the antenna light above: the user's call, Dec 20, "review bot picker and icon dont seem v aligned properly";
1.5 lower till then) (14), in `--muted`,
as every icon beside words is (never a color of its own: nothing tells it from the icons around it). It's where a session's
tag is on its board row, before its name atop its page, before each of its reviews (Running, its Runs), in New › PR bot,
before which pull requests it takes at its page's foot, and, 16, on the card of a change to it (Asks). Only a PR bot has the
robot, never a session, scheduled or not: a session's schedule has a media player's repeat (`ScheduleIcon`, our own: two arrows round a
rounded rectangle, solid heads, Mathew's pick for Repeats of Dec 20, back on Dec 31: "for scheduled either use the one we were using a bit
back"), and a PR bot's trigger the pull request's own (`GitPullRequest`: "a PR-looking icon"), lucide's `Radio` signal in both places till
then ("no wifi-looking icon anywhere"; a bolt for a moment that day). Use `Sparkles`
in `--muted` for a background agent everywhere: its calls, messages and reports,
its row and the filter in Background. A plugin's tool (or any the app doesn't know) has `Blocks`, as a plugin
with no logo has. Its chat line uses the provider's name, not an MCP tool id: “Using PostHog” while it runs,
“Used PostHog” when done; its tools only looked up (`use_plugin`), “Read PostHog's tools”. Approval still names the specific
tool and shows its input.

### Task row — `.task-row`

A session on a board, under Sessions or Team, as Linear has one and Claude's list: a row 36 tall at least (`--text-md`), as wide as its
heading, everything on the one line, 8 apart. First its group's tag or status
symbol, with groups on (Group tag, below), 12 in from where its heading's name starts (Andrew's call, Dec 28: "tabbed out slightly from the dropdown"; an agent's a level in for each level
down); with groups off, nothing and no room for it, its title there (a teammate's session's, after their Avatar, 8 before it, whole however long
the title is: Andrew's call, Dec 29, "to the left of their text ... basically inline"; at its right from Dec 19), then its schedule's icon and its arrow
(Triggers). At its right (`.task-marks`), 8 apart: its line counts, its history, its dot, Just me on a private one and, last, its
time, as far in from its end as its heading's name is from its start (11: Hover buttons). The user's calls, Dec 28: "put the owner and hour on
the very right on the board instead of having status go tho the very right", "+N -M on the right again" (the dot was last from Dec 23, as
a sidebar row's and a tab's still is; the counts after the title for a day). One that isn't there leaves no room, so the rest move right (Dec 28: "if the user icon is
absent move items to the irght, dont give user icon its own column"), but the dot, whose 14 is kept: nothing moves as it comes and
goes. On All projects every row keeps room for all of them, so its project's name is under the others'. Its dot shows only while there's something to see (`ActivityDot`, `--dot`, 8 across,
Claude's): its agents at work, a calm gray (`--running`), breathing from full to
half and back every 2s, so it's plain it's alive and never near gone (the user's call, Dec 23: "the pulsihng dot is too slow
and it becomes too invisible"; from Dec 22, to a quarter every 3s: "the pulse animation thing color looks too prominent should
be less prominent color, and pulse should be slow ... and more visible"; till then silver flowing through a hue shift, a faint
glow breathing). Every dot at work breathes in step across boards and the sidebar, a dot's first
frame too. For reduced motion it stays still and full. Asking you, `--dot-asking` (it wins over at work); done since you
last looked, `--dot-new`; none once you've seen it: its place blank, on a tab, a sidebar row and a board row alike (the user's
calls, Dec 17: "no longer put a dot if it should be blank"; Dec 24: "never replace what should be "blank" with "darkish dot"";
Dec 26, again, over Andrew's faint idle dot, which he tried once more that day and took out: "remove idle status indicators"). One changing changes at once, nothing fading (State icon). A
session's dot is its own chat's alone, never merged with its tabs' (the user's call, Dec 22: "just give each one its own
state. Because the user is able to see each state in the sidebar individually"): each tab has its own state (`chatState`, A
task), on its tab and on its row under the session's in the sidebar (The sidebar), so one tab at work lights its own tab and
row, not its session's.
Every session shows its dot alone, never a status's icon (the user's call, Dec 21: "completely remove priority and in
progress/etc selector"; `RowState`, the sidebar's rows' too).
On both board and sidebar, the task's background commands and agents count as work. The dot stays
until the last one ends, even if the reply has finished. Past items and side chats' work don't light up the task.
A yellow `TriangleAlert` (14px, `--warning`, “Interrupted”) replaces the dot for an interrupted chat
on an open task until the chat continues. A pending request for attention takes priority. Opening the row leads
to the chat that needs attention or was interrupted. No icon on a section's heading. On
hover or with the menu open, ⋯ takes its time's place, at its right end (the user's call, Dec 23: "the ... should go in
rightmost column"), its dot and who still shown. Its time and who are 24 wide, its dot's place 14. The title takes the
remaining space and truncates with an ellipsis. No Run on a row (the user's call, Dec 18: "remove the overlayed playbutton ... just dont have that"): a task not
started (one an older version saved so) starts as a message is sent to it. The `+N −M` line counts (3px between the two)
are always whole: a long title's cut short before they are (the user's call, Dec 28: "prioritize it over the text"). In the sidebar they're
at the right too, before its history (Andrew's call, Dec 29: "put the +N -M on the right again"; after the title for a day; that day too, in their
place, a dot of its own, then one with its status's: "it looks bad revert that can we just bring the + and - back"). On All projects, the project
name is a column between those and what's at the right (the user's call, Dec 27: "a column between text and the right aligned stuff"):
`--text-sm`, `--faint`, every row's at one left edge, 96px capped at a quarter of the title column, with an ellipsis if needed. Below
240px of title space, it disappears to keep the task name visible.
History is a row button (24 tall) showing what's still open: where the menu's first line is pushes (those no PR has, below), those, as work no PR
has yet; otherwise an open PR's icon (a draft's too; the newest, if more), and with none open, the menu's first line, a merged or closed PR's.
Right after the icon, 3 on (`--text-sm`, `--muted`), icon and number one
button (Andrew's call, Dec 28: "just put the number 18 to the immediate right"), how many: by pushes, that line's; by a PR's icon, how many PRs the
menu lists, open, merged and closed alike (the user's calls, Jan 1: "it should saty the number of PRs+merges in the menu total to the right of the
icon"; a PR's icon alone till then, as a number by it would read as the PR's: Andrew's, Dec 28). The user's call,
Jan 1, picking "what's still open" of four shown side by side ("should we show pushes if there are prior merges/prs?"): pushes to an open PR hid it, and
work after a merge has to show as pushes, not as done (the newest event alone till then, a push even after a PR was opened: Andrew's call, Dec 20). No tooltip ("See history" for screen
readers, and how many; Andrew's call, Dec 27: "remove the Triggers and history tooltips", the trigger marks' kept so by Mathew's choice of
Dec 31: Triggers). Pointed at, its own fill, as a row's ⋯ has (Hover buttons: `--selected` in its box, `--radius-sm`), and the pointing
hand, on the board and in the sidebar, as a trigger's mark has (Andrew's call, Dec 26: "make it so pr histoyr appears as a button instead
of getting no bg when hovered", back in force: the user's call, Jan 1, "i take it back, things like this should get bg hover effect";
none from Dec 31, "I really don't like these things having a hover effect"); `--selected` behind it while its menu is open, as every
menu button has. A push
shows a commit's icon, a dot on its line (`GitCommitHorizontal`, 14, `--muted`; the user's call, Dec 31: "dont make push an up icon
make it a commit -0- icon u know what i mean"; before that an arrow up out of its line, `ArrowUpFromLine`, and Andrew's branch icon, the
branch picker's `GitBranch`, from Dec 24), after a merged or closed PR too, as work no PR has yet. A PR shows `PullRequestIcon`: open `--pr-open`, merged
`--pr-merged`, closed `--pr-closed`, draft `--muted`. Clicking always opens history, never pushes.
The menu aligns to the button’s right edge. List pushes from this computer and PRs for the session’s own current and earlier
branches together, newest first, with the age on the right; its agents' are on their own rows (the user's call, Dec 25: "yes per
session"; on the session's row too from Dec 20, when agents had none). Show each PR once, dated by when it was merged or
closed, otherwise when it was opened. A PR takes precedence over a push with the same timestamp. The pushes a PR has aren't listed,
as it shows them: to its branch while it took them, an open one's all of them, a merged or closed one's till it merged or closed (the user's
call, Jan 1: "no point in showing the pushes/commits that came immediately before a PR/merge, because one can see that inside of the PR
itself"; every push listed till then, Andrew's call of Dec 20). Those no PR has are listed:
after it merged or closed (on a new branch, or its own), and to a branch no PR's been opened from yet. PRs are read again as an
agent's command that may have changed one ends (a push, `gh pr merge`), as a reply ends, and as you come back to the window,
else once a minute while their project's shown; GitHub not reached, they stay as last read. Pushes one after another
are one line (“3 pushes”, the newest's age), picked, its branch's pushes on GitHub, in the browser outside: its activity
(`/activity?ref=<branch>`), each push and what it sent, there still once the branch is merged and deleted (the user's call, Dec 31: "you
should be able to click on it ... the most relevant place on GitHub"; only said from Dec 22, as Changes never shows what one push sent);
a project not on GitHub's, only said (a menu note). A PR, as its tab names it: its title, cut short past 140, then its number (`#12`,
`--faint`, `.menu-tag`), its lines at its right as GitHub counts them (the one alone where the other's none) (the user's call, Dec 31:
"see how the pull request is displayed here ... the title and then the number more dimly", "a bit big"), then, 8 after them, its age,
where a push's line has its own and as it looks: since it was merged, a closed one's since it closed, else since it was opened (the
user's calls, Jan 1: "for pr like here include time too to right", "pr/merge obviously"; none from Dec 31 till then). Its title's
cut first: its number, lines and age are whole. It opens in a tab beside the chat named “PR 12” (no #). A teammate’s PR opens on GitHub; its state and
date are GitHub's, from its repository's PR list (their app shares it while it's open or merged; their task's Done is set
by hand, so it says nothing of a merge), and only one not listed there is Open, or Merged once their task's Done, with no age: the
team's cloud has none of a pull request's own dates, and their task's last change isn't one ("pr/merge obviously", Jan 1). Nothing's
kept for what it lacks: its title and number start its line, where they'll be once GitHub lists it, its lines and age then after
them. The line counts are
the session's own, as its tab has them (what isn't committed in its worktree: Line counts), never its agents' (+N −M, `--text-sm`, `--added`
and `--removed`, its digits tabular; no tooltip, they say what they are). Then its history, and
the Just me mark on private ones (a teammate's Avatar, 20, their name its tooltip, is before its title). Last, when you last wrote to it, at its right end (24, right-aligned, `--text-sm` in `--faint`, refreshed every 20 s by `useNow`). Its
buttons (See history, its group's tag, its ⋯) show the pointing hand and the row the arrow, so a click on one reads apart
from a click on the row, which opens the task; its heading's + too, as a sidebar project row's +
has it (the user's call, Dec 23: "why ... is the new session thing not cursor pointer then the other thing is").
Under a session's row, those of the agents under it, just as in the sidebar (`nested`; the user's call, Dec 25: "in the
board, nested sessions should appear basically exactly the way they do in the sidebar"; till then a session had one row, its
agents none): each a level in for each level down, at any depth, in their bar's order, its dot and title moved in (22 a level)
and every other column where it is; a row with agents under it has the sidebar's arrow right after its name, folding them away
there alone, the sidebar's as they are (`foldedSessions.ts`; Andrew's call, Dec 29: "the expansion state of the sessions need to be independent
between left sidebar and board"; both at once till then); no branch drawn to them on the board; in the sidebar, while a session's rows
are pointed at, a file tree's indent guides: a hairline (`--border`) down each level its agents are in, under where the title of the one they
report to starts, through all under it, nothing at rest (the user's call, Dec 31: "if I hover over an agent with a parent, show dimly the
vertical line(s) ... subtle"). One with a schedule, an agent's too, has its icon after
its name, before its arrow (Triggers), on the board alone. Its background (`--hover`, `--radius-md`) is 1 in from its top and
bottom, the rows touching. Yours (on your other computers too) are under Sessions; your teammates' under Team, each one's
together, A–Z by name, no headings of their own nor extra indent (the user's call, Dec 25: "Sessions should be my sessions,
Team should be teammate sessions"; one list, a line between the two, from Dec 22). Each section shows ten at first, then See more (`.kanban-more`, the user's call, Dec 22): a row as
tall as theirs, its words in `--muted` where titles start, as the sidebar's; a row's `--hover` when pointed at; clicked, fifty
more ("see more on the project board should show 50 more chats at a time"; the sidebar's shows ten more). Clicked, it keeps
looking pointed at where it went, and nothing else around it does, till the pointer moves (`holdHover`), as every See more
does: a long message's, a project's in the sidebar (the user's call, Dec 23: "when u clcik see more in places, it shoud carry
the hover over to the see less so its clear"). See more goes on as
far as a row that must show: one View on board or Back goes to. The heading's count is of the sessions, all of them or those its
filter leaves (Filter), and See more's tens are of sessions too, each with its agents' rows. Within each person's, newest written to first: by when you last sent it a message (its
own chats', not its agents'), else when it was started or made (the user's call, Dec 21: "ordered by the time the user last
sent a message, and not be draggable or reorderable"). A row keeps its place as its agents work, ask or finish (only its
dot, its pull requests, its +N −M and its time tell) and rises to the top as you write to it; nothing's dragged into an
order. A session's row dragged onto another's, here as in the sidebar, moves it under that one, asked first (Moving sessions); a
click opens its own chat, as its dot is its own chat's (its tabs each have a row of their own under it).

⌘-click picks a session (or takes it back), an agent's row as any; ⇧-click, the rows drawn from the last picked to it, in
place of what was picked (as Finder's and Linear's lists); `--selected` behind them, no boxes to tick (the user's call, Dec 21: "remove the
little cube indicator things"). Esc, or a click on the board's empty room, lets them go. With nothing picked, the next
⇧-click starts a new range with that row alone. Right-clicking one of those picked keeps them all `--selected` and gives
what's done to all of yours among them at once (`manyMenuOf`): Mark as read or unread, Group ›, Archive N, Delete N… (asked once: "Delete N sessions?"),
one picked under another going with that one; with only a teammate's among them, a note that they're someone else's. A
click with neither opens the task; right-clicking it, or its ⋯, gives its menu:
Mark as unread (U; one whose own chat finished something: new to you again, its blue dot back; while it's unread, Mark as
read; its own chat alone, each tab its own state; none on one with nothing finished yet), Merge branches (while its agents' branches have work it hasn't),
Open in (the editors installed, then Finder, each by its number's key, 1, 2… in order, Finder's after the editors'; never
the system's default app), Copy worktree (W: its name copied; Copy worktree name till Mathew's call of Dec 31, "so the menu can be
smaller width"), then Rename (its name typed in place), then Group › (yours alone; under Rename: the user's call, Dec 22, "put group
below rename"; no letter, as a › entry has none: its groups by their numbers' keys, 1 to 9 in order; Dec 26, back after a day out of the
menus), then Schedule (S; its schedule's fields in the menu's place) and Triggers (T; what's coming, a line in the menu's place:
Triggers), then Archive, Delete…; a chat's with no worktree has Mark as unread, Rename, Group ›, Schedule, Triggers, Archive (its chat
closed) and Delete…. No Priority or Status anywhere (the
user's call, Dec 21). Every row of yours has Archive (his call, Dec 25: "add it back"; till then none on one working in the
repository's own checkout, or in a worktree the app didn't make) and Delete… (the user's call, Dec 19: "u should always have the ability to delete
a row if it belongs to you"): its chats (its own and its tabs, and theirs: side chats, background agents) and the folders
the app made that they work in and no other chat does, asked first ("You're about to delete branch db-refactor and its
chat."; `main/sessionLife.ts`); never the repository's own checkout, nor a worktree the app didn't make: archived or
deleted, a session leaves either as it is, neither being the app's to put away.

Stop ends a running reply and Archive takes a session off the board: its chats closed together (its own, its tabs, and
theirs), the folders the app made that they work in moved into .archived once no open chat works in one (asked first with
uncommitted changes in its own); its chats and files kept. Its page, if that's what's shown, goes to its project's page (A
project's page); a board whose box was set on its folder stays that board, the box on the project's own checkout; another
session's stays, though it works in the same folder. Restored (Settings › Archived sessions or its Archived notice), its chats come back together, those closed
before it staying closed, and their folders first.
A tab's × archives that session alone, its side chats and background agents with it, its folder put away as above. With a new
leader picked (Dialog), links alone change first (`main/sessionMoves.ts` `archiveLeader`; `relink`, the page's too, so it's at
once): in the session's own chat's place, that one's the session's own, its row by its name, where it was on the board and
shared as it was, every other tab linked to it, and the agents the old one started its; in a tab's, it's under what that was,
its other children under it. A session's new own chat is told, by a line ("This chat leads the session now"). The one
archived is a tab of the session it was in: restored, it's back there.
Its pull request merged (its chats' turns all over, its Main agent having merged it; or written to after one merged by hand),
it goes on at once on a branch of its own off the newest of the branch it was merged into, as origin has it now (0 changes, the
repository as it is; that branch gone since, as another pull request's goes, off the default one) (its name and
the next number: `billing-page-2`), its tabs' branches (each one only its chats work in, with nothing left out of it) off that, so its next pull
request has only what's new (GitHub takes no more commits on a merged one); its earlier branches are kept as its own
(`Worktree.past`), so their pull requests are still its, in See history.

### Group tag — `GroupIcon`, `LabelPicker`, `RowGroup` (`GroupMenu.tsx`)

**Off for now** (`GROUPS_ON`, `shared/labels.ts`; the user's call, Dec 26: "can u tempo remove the tags for a bit completely"): no
tag on any row, its room left empty, no Group in a menu or the filter, and agents aren't told of them; which session is in which
is kept. With `GROUPS_ON` true, all of it is as the rest of this guide has it.

A session's group (the user's call, Dec 21: "groups should have both a color and a name, only color appears in the rows"):
one each at most, every project's alike, kept on this computer (`labels.json`; called labels in the code, groups on
screen). A group is a look, and its title (the user's call, Dec 23: "show all of the icon colors that you can ever pick (linear,
colors) in 1-2 rows and you can give each one a particular title"). The looks (`ui/GroupIcon.tsx`, 14, 11.5 across, our own,
drawn for 14): a tag in each color (the user's call, Dec 23: "a solid tag symbol like a bag tag super simple,
rounded design"), tilted as one's drawn, its point at the top left, solid, every corner soft, its hole cut out, flat (Colors);
and the status symbols, rings as GitHub draws its own, never filled (Dec 23: "everything gets a cirlce, not filled"): Backlog's
of eight dashes, Todo's empty, In progress's with a dot in it, Done's with a check, Canceled's with an ×, in `--muted` as every
icon is, but Done's green and Canceled's red (Dec 23: "the linear icons should be uncolored ... done and canceled should be
green / red"). Everyone starts with Backlog, Todo, In progress, Done, Canceled, Important (the red tag) and Save for later (the
blue one), till they've saved groups of their own; one saved before groups had looks is a tag in its color, kept (two of one
look, both kept: its picker picks the first).

On a row, its look is before its title, where the row's icon goes (the board's first column, where its heading's name starts;
the sidebar's 14 before its words, as New's +), an agent's at any depth as a session's, a level in for each level down; its
status is at the row's other end (Task row; the user's calls, Dec 23: "on the left of its title"; Dec 26: "tag goes to left of
title in projectboard/sidebar", over Andrew's tag right after the title). Your own row's is a row button
(`.group-button`, "Group" or "Group: Bugs" for screen readers): with none, the blank tag, the tag's outline alone in ten even
dashes, no hole (the user's call, Dec 23: "dont include the loop hole thing for the blank tag; and the dashes could really look
better"), in `--faint` (`BlankTagIcon`), only while its row's pointed at or its picker's open (hidden, not faded, so nothing else
of the row's hover lags behind it); a teammate's, its look alone (`.group-mark`), its title its tooltip. Clicked, the group
picker (`LabelPicker`) under it, its first look (the blank tag) right under the button (the user's call, Dec 23: "the none tag is
fully haligned with the tag buton"), as a menu from a row's start is lined up with it; modal, as a menu is: a click outside
only shuts it, nothing under it clicked (the user's call, Dec 23: "clicking outside of it closes it but doesnt immeditately clcik
on the thing u clicked on"). A row's menu's Group › is the same picker, under Rename, in its ⋯, its right-click menu and the menu
for several picked (→, then a look's number: the user's call, Dec 22; Dec 26, back in the menus, over Andrew's tag alone; G, not →, till
Mathew's call of Dec 31 that an entry with › has no letter).

The group picker is no list (Dec 23: "not be a dropdown row-like menu"; no search, no New, nothing to delete): every look at
once, in two rows, the blank tag (none: the user's call, Dec 23, "blank tag sohuld be the 0th option yeah? no none butotn") and
the tags, then the status symbols, one plain grid, the symbols from its left edge, under the blank tag (Dec 23: "yaeh dont indent
it"; shifted a look in and a gutter past the blank tag, both tried that day and dropped: an indent reads as the row below
belonging to the one above), each an icon button (24, its look 14), the one picked by its background, no tooltip (the
user's call, Dec 23: "the tooltips o the tag picker are super buggy ... no tooltip k?"); under them, the picked one's title, a
field simply there (no mode to start typing in; with none, its title None, there as a title is but never to pick out or type
in, no tag to name, in `--muted` so it reads as no name, not one to click into, Dec 23: "for notag it shouldnt ket me
select/type in a title yea?", "it should show the title for notag None but just not let u select it", "the none should be a bit
dimmed out or something right so its clear u cant click it"), as tall as a look (24), 4 under them, so its words are as far from the symbols as one row of
looks is from the next (Dec 23: "theres too much space between last row and tagname"), never outlined, typed in or not (Dec 23:
"the box initially (when unfocused etc) shouldnt have an outline/border just the hover effect", "never show a focus outline
thing around it actually"), its words at its left, where the looks start (a menu's words start at its left; at its right,
tried Dec 23), three rows as tall (the looks' two, then the title, 24 each), 5 apart, a menu's line in the middle of the last gap, 2 over and
under it, the whole way across, its menu's edge to edge (Dec 23: "divicer should go whole way acrss"; "maybe divider line and c name?", "the divider has too much space to its top/bottom", "it should belike 3 rows
of the same height , same amount of space top+botom of diviver"), `--hover` behind it while it's pointed at and not typed in
(Dec 23: "on hover the name of the tag shoud have bg effect"). A look clicked is picked at once (its group made, its first
time, titled with its look's own name, its color's or its status's: "Red", "Backlog"), the picker open, its title in the field
there to change (the user's call, Dec 23: "the default names of the tags should appear in title ... dont start it
preselected"); the field's focused only as you click or tab into it, never for you (Dec 23: "it shouldnt autofocus the title
of the tag oly when the user does sohuld that happen"), all of its words then picked out as it's pressed, to type over, no
caret first (Dec 23: "clicking on the input box for tag should sleect whole thing", "i see the cursor blinker for split second
then it selects; it should immediatly select though"), as an address bar's are: once it's focused, a click places the caret
and a drag picks. A look pressed takes the focus, as a button does: a title being typed is kept and left, the next look's
title shown, not focused (Dec 23: "when i click other tags it shouldnt kepe them focused if i was editing anothe tag"), never
blurred and focused again (Dec 23: "focuses and unfcosuses each time i click a tag its shit dont do that"). What's typed is its
title (blank: its look's own again), kept as it's left (Enter, which only leaves it, the picker still open: Dec 23, "pressing
enter shouldnt close it it should just unfocus the tagname"; elsewhere; Escape; another look picked).
Opened from the keys (Enter on its tag, which Tab comes to from its row, the blank one too), its picked look's focused, the arrows
going round them, Enter picking one (the focus staying on it); the numbers, 0 (none) and the tags' 1 to 9, pick one and shut it.

### Filter — `FilterButton` (`Filter.tsx`)

One for every list that has one, at its top right: a board's, below, and the Background tab's (Running), a menu alike. What a board shows, picked once for all of it (the user's call, Dec 26: "get rid of the fact that filter is on every dropdown
and just add 1 global filter"; one at each section's heading for a day, Andrew's, Dec 25). Its button is in the board's title
bar, just before its ⋯ (an icon button, `ListFilter` 14, its tooltip Filter), there whenever the board has a session.
With some on, their icons are in it, 6 apart, four at most, then +N, then its own, in `--text`: what's left out is never a
surprise (one with no icon, Idle, by its name).

Clicked, a menu, dense as every menu is: a group of entries for each thing to filter by, its name over them as a menu's group's
(`.menu-label`; none in Background, which has one thing alone: Andrew's call, Dec 29), each entry its icon (in a room 20 wide, so all their words start at one edge) and its name:
- **Status**: a session's dot (Task row), the most pressing first: Needs feedback, Interrupted, New, Running, Idle.
- **Schedule**, once one of your sessions has one: Has a schedule (its repeat, `ScheduleIcon`), a session with one or with an agent under it that
  has one, at any depth: how what were bots and repeating sessions are found.
- **Group**, once some of your sessions are in one: No group (the blank tag), then the groups they're in.
- **Owner**, once a teammate's session is there: You, then each teammate with a session there, A–Z, by their Avatar (Mathew's
  call, Dec 26: "Can filter by owner (human)").

An entry clicked is on (`--selected` behind it, as a menu's picked entry has) or off at once, any number of them, the menu
staying open. Under them, while any is on, Clear. Of one group, a session is any of what's on; of two, both. It's kept or
left whole, with every agent's row under it: by its own state and schedule or those of any agent under it, at any depth, so an
agent waiting on you is never left out for its session's sake; by its own group and its own maker alone. PR bots aren't
sessions: it leaves them all.

Each section's count is of what it leaves. A section it leaves nothing of says so where its rows would be: "No
matches." then Clear filters, a link, its words where the rows' titles start (the user's call, Dec 27: "indented properly and say No
matches. Clear filters"). Each board keeps its own while the app's open: back from a session, it's as it was left. It's
cleared for what it'd hide: a session of yours made meanwhile, or one View on board goes to; not for the one Back comes from
(opened from New, it's been read since). A teammate or a group with nothing there any more isn't offered, so what was picked
of it is off.

### State icon — `RowState`, `.task-state`

`STATUS_FIRST` (`shared/labels.ts`) would start a session's row with its status, in its tag's room, on the board and in the sidebar:
tried twice on Dec 26 and put back at the end each time (Andrew's calls), so off.

Every status dot (and a state's icon in its place: a run's check, a review's verdict, Interrupted's triangle) is at the
rightmost part of what it's in, never before its words; but over an ask's box, where it's first (Asks: Andrew's latest call, Jan 1) (the user's calls, Dec 24: "status indicator dot everywhere should
ALWAYS be on rhs rightmost part whereever its used"; Dec 26: "make it so status dots always go on the right side in
sidebar,projectboard,tabs etc", over Andrew's dots first): a session's row's (board and sidebar) and a tab's at its end, where
its ⋯ or × shows as it's pointed at (an agent's row, at any depth, as a session's); a run's row in Running and a PR bot's Runs, after its time and
Stop, `--inset-row` in; a
run's page's head, after how long; a review's verdict, after its word; but an ask's head ("Needs an answer",
"Chat request"), before its words.

Section headings show a caret without a state icon. Rows show no status's icon: a session's, its dot alone, at its row's
right end (Task row; its group's status symbol, if it has one, is its group's look, before its title: Group tag). A question,
approval or plan that needs a response shows `--busy`. A completed task the user has yet to see shows `--unread`. The slot
stays empty once the user has seen it (Dec 26, again, over Andrew's faint idle dot). Teammates' sessions show only working
and waiting states.

A state's icon changes at once where it's seen, nothing fading (the user's calls, Dec 23: "the fadein and out effect of the
status dot things is stupid it should immediately appear eg if i click mark as read, blue dot should immeidately appear"; Dec
26, again, over Andrew's 250ms crossfade): a row's dot or triangle, a chat tab's, a background run's (`IconIn`): the new one's
there the frame it's so, the old gone. A tab's room for its icon is its ×'s, kept with or without one (Tab), so it never
changes width as its state comes and goes.

### Page loading — `PageLoading`

A page whose content is on its way, quietly: in its middle, `LoaderCircle` (14, spinning) in `--faint`, shown only once it's
taken 0.4s (most don't), fading in over 0.3s; no words, and nothing else on the page or its tab says it's loading. It fades
out as the opening screen's does (the user's call, Dec 24: "can we make the loader fade out instead of abruptly popping, and
do that in general"): over 0.2s, where it was, over what it waited for, all of that there from the fade's first frame. Its page
left for another meanwhile, it goes with that, at once.
What's slow to read never leaves its place blank (the user's call, Dec 24: "any other places where we should do a loader like
this?"): the PR tab's list (under its field), the Files tab's tree, a file opened (its tab there, whatever opened it), the CI
tab and Settings' plugins (at the list's top) have it, as a pull request, a run and a long chat do.
Changes slow to read (a huge repository) has it under its bar, which is there at once, its files not counted till they're
read, never “0 files”; a turn's asked for while others show, those stay for the 0.4s, then it takes their place.
A pull request typed by its number, in the PR tab, has it in its field instead, after as long: 14, `--muted`, at its right,
as a search's. A browser tab's page, its Reload turning from the start, has the large Braille cube in its box besides (the
user's call, Dec 24: "can we show a void cube loader there"), after as long: its server starting, its address answering, or an
app drawing itself. Nothing of the app's can be drawn over the page itself, so the cube fades over a picture of it, in whose
place the page then comes. With reduced motion there's no fade, but it's still only after as long.

### Skeleton — `.skeleton`

Rows on their way, where they'll be (the user's call, Dec 21: ⌘K's search): each line of a row a bar in `--bubble`,
`--radius-xs`, half its line's height, centered in it, as wide as its words might be (a few widths, so the rows don't read
as one); the rows as tall and as far in as those they stand for. They pulse together (to 0.5 and back, 1.2s); still for
reduced motion. No words: the list's place says it's busy (`role="status"`, its label).

### Internal tool calls

Omit older task status updates from tool activity. Only visible calls count toward a group or supply the
current activity label.

### Tool activity

Fold adjacent tool calls together, including completed compactions, replaced and completed plans, background
command results and, in older chats, the verdicts reviews then sent their chat. Messages to and from a background agent, its stop notices and final reports stay in the same group,
each marked with `Sparkles`. Open a plan for its steps or a report for its full text. A background agent's launch
call opens its chat in the Background tab. User messages, prose, answers, messages between regular agents or
sessions, and a move's line (Moving sessions: the user's own doing, so it shows) break the group.

While a reply works, the run of calls it ends with is on its activity line (Waiting for a reply), below the current plan
(from the chat's New line, should that split the run: the calls over it stay in the reply, each call shown once):
the spinning cube before its words (the chat's one loading mark: no other line has a mark before its words), even for a
single call, by what its call does as it's under way, in its own words (Reading ToolCall.tsx, Running npm: the user's call,
Dec 22, “Instead of saying Running tools, we would say {current tool in tool group that's running}ing”): its latest whose
input's all in and still going, else its latest going, else (through the pauses between its calls) its latest (the user's
call, Dec 22: Thinking “separates from the currently running tool group and then rejoins it frequently which is not what i
want at all”). Opening the line shows each call's own label. Once prose, a message, an answer or a visual
follows the run, or the reply ends or waits on the user, the run is in its reply: a single call shows its own line, a group
says what its calls did (below), still open if it was opened on the line. A run of only what arrived (reports, compactions) stays in its
reply. A run still going in a reply (two in parallel, a stopped reply's) says “Running tools”, its words alone, never a second
cube.

A finished group's line says what its calls did, not “Ran tools” (the user's call, Dec 22). It has one part for each
kind of call, most telling first, joined with commas, the first capitalized:
- edits (`FilePen`, “Modified 2 files”, counted by the files they're on; a file changed is Modified, never Edited: the
  user's call, Dec 23, "where Edited is used as an action word you should say Modified")
- commands (`SquareTerminal`, “Ran 3 commands”)
- the browser (`Globe`, “Used the browser”)
- pages read (`Globe`, “Read 2 pages”)
- web searches (`Search`, “Searched the web twice”)
- files read (`FileText`, “Read 3 files”)
- searches (`Search`, “Searched 3 times”)
- messages checked on (`MessagesSquare`, “Checked on messages”; one, its own line)
- the chats tools (`MessagesSquare`, “Looked through chats”)
- anything else (“used 2 other tools”; on its own, “Used 2 tools”)

Where all of a kind's calls did the same thing, its part uses that call's own words, then how often: “Ran node twice”.
A file is named once, however often it was changed: “Modified ToolCall.css”. A line without a verb (“Preview: Settings
page”) is used as is only when it's the line's only part. The line's icon is its first part's; for anything else, that
call's own icon, which it never shows (its words alone). A plan in the run is its last part, as its own line says it, the latest
it was (“Ran 2 commands, updated the plan”); alone, its line's words, “Made a plan” or “Updated the plan”, never “Ran tools” (the
chat's current plan is the box, never in a run). Compactions, reports, and failed or refused calls aren't counted. If nothing's
left, the line says “Ran tools” with `Wrench` (`renderer/runWords.ts`).

Tool labels use `--muted`, its words first: no icon before them (the user's calls, Dec 22: "Remove the icon to the left of
Edited... etc those colapsible lines", "dont start with a link or number or icon; instead start with an action word"); how
it is, after them: a failed call's `TriangleAlert`, a call going (outside a chat whose activity line says so) its spinner,
else nothing. Its caret close after what's before it (Caret; the user's call,
Dec 22: "> often has way too much space to its left"), always the line's last ("the rightarrow > should always appear
rightmost of everything"). Center the caret in the line and lift the words 1.5px so their lowercase letters line up
with it, open or closed. Opened, a run of calls is in a box under its line, never along a rule (a hairline of `--edge`,
`--radius-lg`, 8 over and under and 12 at its sides: "for dropdown subitems never use quote lines |"), each line in it as it is outside, as tall, as far
from the next (8) and what it opens to under it, and as it is pointed at: the hand, nothing behind it (Andrew's call, Dec 29: "the
sub tool items should not get a bg when hovered"), what takes its click 6 past its words and no more. Nothing in it scrolls
sideways. What a call, a report or a message opens to
is in a box too (a hairline of `--edge`, `--radius-md`), no line inside it. A call that reads, writes or edits a file, with
nothing under it, opens that file beside the chat clicked anywhere on its line, as a reply's link to it does (the user's call,
Dec 22: "the edited X files dropdown thing the rows don't appear clickable ... when I click one IT should open that file"); one
that changed it, its lines added and removed after its words, opens its change instead: Changes beside the chat on its turn's
diff, gone to the file, or, its turn still going, on what's not committed (Dec 23: "when there's +- change it should take you
to the diff thing not the raw file"). In an opened run, every line alike, whatever draws it (a call's line, an earlier plan's, an agent's report or message; the user's call, Dec 23: "check all rows behave similarly ... do it in general"). The disclosure ends at the caret. One a click does something on shows the pointing
hand as it's pointed at, and nothing else: no background, its words, icons and caret as they were (Andrew's and Mathew's latest call, Jan 1,
agreed by both, so neither's to change back alone: "just cursor pointer, no brightening. And no background"; a `--hover` box behind
it for an evening, Mathew's, and its words brighter for a day before it, Andrew's); what shows the hand is what takes a click, 6 past
its words and 1 over and under, no more (the user's call, Dec 31: "just fix the hitbox since it was broken and u need to be precise
click not whole row"); one with nothing to open stays as it is. A background agent's or command's line, and the one counting those
running (Running), go to the Background tab, so they're buttons (`.tool-call-button`): `--hover` behind them, `--radius-sm`, 6 past
their words and 1 over and under, and the hand (in an opened run, the hand alone, as every line there), their words staying in line with the others' (Andrew's call, Dec 27: "show bg color in the bg
when hovered like a button"). A tool's line and its counts are the app's, not text: never the text cursor over them, and a drag picks out none of their words (the user's call, Dec 22: "dont want the normal
plain toolcalls to appear as selectable text ... cursor default"); a link in a line keeps a link's hand. Right-click a
line to copy its input and output. Results, errors, request text and a plan's steps can be selected and copied: the current
plan's and an earlier one's, their words, not their icons (Mathew's call, Dec 25: "make it so things in the plan checklist
thing are hilightable"; the app's, as a tool's line is, from Dec 22 till then). A drag to select text never
opens a disclosure, follows a link or picks an answer.
A group of calls scrolls past 360px or half the window height, whichever comes first.
An individual result, earlier checklist, report or compaction summary scrolls past 240px or 35% of the window height.
Inside a group the result stops at 160px or 25% so neighboring calls stay in view. Images in reports fit within
the result and at most 168px of height.

The turn's checklist is shown only while its turn runs: its reply working, or waiting on the user's answer partway through.
Once the turn's over, whatever ended it (its agent, Stop from the frame it's pressed, the app quitting, a failure, the step
limit), there's no plan box: its calls are in their replies as their lines, which open to their steps as they were (the user's
calls, Dec 31: "also when stopped the plan shouldnt show up", of a turn over with its plan unfinished, its current step still
turning; Dec 23: "stop should make the plan disappear no?"). A chat that's only read (an outside agent's) shows none. Till Dec 31
an unfinished plan stayed once its turn was over; till Dec 23 it stayed across turns till every step was done. While it shows,
it's at the end of the scrolling chat, under all that's been said, above questions and what waits to be taken in, the activity
line (Thinking, Running tools) under it (the user's call, Dec 22: "plan should stay at bottom ... Plan / Then thinking"): its
reply's end while that works, a row of its own over the question while one waits, and back at its reply's end in the frame the
question's answered (as its box goes), never a frame or two on. It's
the turn's (the user's call, Dec 23): the latest a reply wrote since the last message a person sent (the user, or a teammate;
not the app's words, an agent's report or another chat's), till it's done: every step
done or cancelled, it leaves the chat's end, its turn still running, into the reply that wrote it (Andrew's calls, Dec 23: "make it so a 100%
finished plan doesnt get glued to the bottomo f the chat"; Dec 31: "make finished plan leave"); a
message sent starts a turn, and a turn whose replies don't touch the plan shows none, the earlier one left behind. Its agent
still has the earlier plan, its own calls (a conversation started afresh is quoted the latest plan's steps). Resume after Stop
sends a message, which starts a turn, shown a plan once that turn writes one; going on with the same turn (Resume after a
failure or the step limit, a reply a quit cut off going on by itself) shows it again as it runs. Its line says Plan alone, never how far
it's got (the user's call, Dec 22: "dont say plan5 of 8 done leave that off just say plan"), and never folds: its steps are
always shown under it ("Plan 4 of 7 done shouldnt be collapsible"); an earlier version of it, or the plan of a turn that's over,
in the reply that wrote it, is a line saying what was done, "Made a plan" while none of its steps is done (a first plan, or one
begun again), else "Updated the plan" (the user's call, Dec 23, over "Plan · 3 of 7 done"), which opens to its steps as they
were. The checklist scrolls internally above 70% of the window's height (the user's call, Dec 20: "a very tall max height").
Its step icons are all gray (`--faint`): a solid disc with its check cut out done (`StepDoneIcon`; the user's call, Dec 22:
"it shoud have solid checkmarks not hollow"), `CircleX` cancelled, `Circle` to do, a plain solid ring (the user's call, Dec
22: "make them ... solid rings"; till then dashed, a call from Andrew's branch, Dec 22: "incomplete items are dashed circles
instead of being closed circles"). The active step, while its reply works, is
`LoaderCircle`, a ring with a gap in it, turning clockwise (`PlanSteps`; the user's call, Dec 31: "this target symbol should be a solid
line with a hole in it spinning like we had before"), on the page's clock, so a plan drawn again in another place (its reply's end,
then the chat's) turns on, never starting over; still for reduced motion. While the reply waits for the user's answer, and in a plan's
line in its reply (its steps as they were), it's a circled dot (`StepDotIcon`: lucide's CircleDot, its dot filled, 8 of its 24 across;
from Dec 22), so the two say different things (the user's call, Dec 31, over that day's "spinning like we had before": "keep it if it
has meaning — but add tooltips too"). Each step's icon, and only it, has a tooltip (Tooltip) saying what it is in a word or two
(the user's call, Dec 31: "the plan states (check blank, spinning, circlewithdot etc all need a 1-2 word tooltip)"): Done, To do,
Cancelled, In progress (the turning ring, and the dot in a reply's line), Waiting (the dot while the plan waits on the user); the
arrow over it, the text cursor over the step's words, which are text. While a drag picks them out, the chat still follows its end as the
reply writes, so the steps stay under the pointer. A plan replaced, or its turn over, is back in
its reply, folded, without closing an open tool group, in the frame the box goes.

A group containing a pending request shows “Waiting for you” even when another tool in the group is running. Individual tools
doing work keep their spinners. A question's line, from either tool, reads as what it asked.

Keep the label, its line counts and its caret together on the left. Put the thumbnails on a row of their own under the line,
at its left, however wide it is (the user's call, Dec 23: "where images appear on right of collapsible thing instead put them
on row below to left"); what the line opens to goes under them. A file, screenshot or plugin image the agent saw gets a thumbnail.
A run of calls shows all its images in order even when folded, never a `+N` in place of some (the user's call, Dec 23:
"don't say +1 etc just show them all since we have the space"), wrapping onto more rows if they must. Each is big enough to
make out (`--thumbnail`, 96 square, four times the 24 it was: the user's call, Dec 23, "the png things that appear should be
several times larger"), 4 apart, `--radius-md`, `--border`, cropped to fill.
Opening the run shows each call's own thumbnails under its line, and the run's own row of them goes while it's open (Andrew's call,
Dec 29: "when a tool group is expanded, its grouped images disappear while expanded"). A call that returns an image has no extra
fold for the image. Click its thumbnail, or its line, to see it at full size (the user's call, Dec 31: "with images you have to be able to ...
click"). Right-click a thumbnail for Open, Show in Finder (an image an agent read from a file on this computer: its own path, never a saved
chat's copy), then Copy image and Save image…, their keys at their right; the open image, the same but Open.
Right-click the tool label for the call's input and output.

A call that changes files (an edit, a write, a patch: the app's tools, Claude Code's, Codex's, OpenCode's, Cursor's, an ACP
agent's) shows the lines it changed in its line, 8 after its words, right before its caret, inside its fold button, never
at the right (the user's calls, Dec 22: "put after the ran tools thing instead of right aligning it", then in the line
before the caret): `LineCounts` (+N −M, `--text-sm`, `--added` and `--removed`, its digits tabular, as a task's row
has them, a pixel up onto its words' baseline). Its thumbnails stay on their row under it. A write counts all its
lines as added; an edit, its old and new text's lines that differ; a patch, its `+` and `-` lines, over all its files.
They show once its input is all in (asking to be allowed too), never while it streams, nor for one that failed or was
refused, nor where it changed none. A run of calls shows theirs added up, even when folded; opened, each call its own
(`renderer/toolLines.ts`).

The attachment viewer opens at the image picked. Its bar sits centered 8 from the window's bottom on `--input`
with `--radius-md` and `--shadow-sm`. For a set, the image's place between Previous and Next (icon buttons)
comes first, then a `--border` line 16 tall. The buttons and the left and right arrow keys cycle through just
that run of calls, each image opened to fit. Always show Zoom out and Zoom in (`Minus` and `Plus` 16, icon
buttons) around the zoom percentage (`--text-sm`, tabular, a ghost button to reset). Escape, Close or a click
on the dimmed backdrop returns to the chat.

### Messages between sessions — `.chat-message`

An agent’s message to a chat outside its session (`send_message`) gets its own full-width row from the first part of the call. It ends the run of calls
before it and never folds into the next one. The receiving chat shows the same row, not a human bubble or an agent
report.

- The header fits its contents like a tool group, with the same height and alignment, and the hand
  alone pointed at, as over a tool's line. It starts with what happened, “Sent a message to”, “Received a message from”, no icon
  before it (Tool activity); a report, “Received the result from Fix totals” or “Received a message from Fix totals”, how its
  turn ended other than by finishing after it (“failed”, “stopped”); a command's, “Ran npm test in the background”; in older
  chats, whose agents ran reviews, “Received the PR reviews”. An underlined chat name opens that
  exact chat, including the right agent tab on a shared task. Truncate long names before the Caret and show
  the full name on hover. Show a teammate’s initials and name, as in “Priya Shah’s agent Coordinate receipts”.
  When the source is private or no longer available, stop at “Priya Shah’s agent”.
- Click the arrow, words or caret to expand or collapse the message, or the fill round them pointed at (6 past them, 1 over and
  under), all it lights and no more; its chat's name opens that chat. The blank space beyond does nothing (the user's call, Dec 31:
  "just fix the hitbox since it was broken and u need to be precise click not whole row"). Only requests awaiting approval start open.
  Show the message in a box under its line, as what an opened run of calls opens to is, in `--text-lg`, selectable and wrapped
  exactly as sent. Show See more past ten lines. In the transcript, show Copy on the right for the full text. The chat name
  appears only in the header. No Edit or Remove.
- Keep the status visible even when folded. While the teammate decides, keep the full headline
  “Requested · Send a message to Sam Rivera’s agent Review totals”. Update the same row to “Sent a message to”,
  “Declined” or “Revoked” without changing the fold or the chat link.
  Show “Delivery unconfirmed” when the request can’t be verified, or the server never said whether it went (asked twice, as the
  same request, so it’s never sent twice; not a second time once it’s stopped). It’s looked for by its request’s own ID, soon at first, then every
  30 s, for ten minutes, and says what became of it once it’s found. Not there after that, it stays unconfirmed: a session archived since takes its messages with it. One that never reached the server isn’t in doubt: it failed.
  Stop never says what became of one: pressed before it leaves, it’s “Not sent” (“Message not sent”, whom it’s for not known yet); once it’s left, its row is unconfirmed till that’s
  known, then says so (Requested, Sent, or “Not sent” if it never arrived), and the chat keeps it as that, for its agent too. “Declined”
  is only ever someone’s no. One that was to replace another and wasn’t sent says that one still stands. Till its chat’s saved as Stop left it, and for an
  earlier version’s, with nothing kept on whether it left: “Stopped sending a message to”.
  The agent can read the same status (`check_message`), and change a message no one has answered yet (`send_message`’s
  `replaces`): the old request is revoked, its row “Revoked” at once, and the new text goes as a request of its own, never new words
  in the old one: one step on the server (`supabase/migrations`’ `edited_chat_requests`), so whatever refuses it, a free team’s limit
  or a send that fails, leaves the old one waiting; a database from before that revokes, then sends. On Ask, its card says so: “Replace the
  waiting message to”, with the old words over the new, on one line (whole on hover), over what scrolls, so they’re in sight however
  long the new ones are, and goes as the old one’s answered. What its recipient sees: Chat requests.
  A check’s line says what it found: “Checked on a message: still waiting”, “sent”, “declined” or “revoked”.
  A failure has the usual tool warning and its reason below the row. Right-click the call for its input and output
  or error. Another chat's message waiting to be taken in looks as the send-now queue's do: not grayed, no outline round it,
  where it'll be once taken in (Mathew's calls, Jan 1: "this thing should look like a sendnow queue message not with a dotted
  line"; Jan 2: "messages in send now queue shouldn't be grayed out"; dimmed and dashed from Dec 15, Andrew's, then dimmed
  as the send-now queue was, `--dimmed-less`). A teammate’s request keeps its decision
  buttons, and a declined message its Declined label, outside the transcript.

With **My AI can message teammates** on Ask, Void shows a single expanded message row before sending, even with
Full access. “Send a message to” names the owner and destination above the literal text. An orange dot and
“Needs your permission” come over it, as over every ask, and Reject and Approve are in its last row, at its right, the main one last, as
every ask's are (Asks; the user's call, Dec 26; at its left, the main one first, from Dec 20). Only Approve sends. Folding the text leaves
both buttons visible.
Both agent permission cards omit Copy and its extra line below the message.
Allow skips this step. The recipient’s **Teammates can message my AI** choice still applies. The user’s own chats
need no approval, including on another computer. Only a source shared with the same team can supply a link.
Void looks up the name using the viewer’s current access.

### Caret — `Caret`

What folds has a caret (`ui/Caret.tsx`), one everywhere, working the same everywhere (Andrew's call, Dec 28: "should work consistently
everywhere"): a chevron 10 wide in `--muted`, pointing right while it's folded and down while it's open, turned at once.
**Where**: right after its name ("immediate right of all leftmost text, never on right side unless extreme exception"), its box 5 from what's
before it and 5 from what's after it, or its background, where it has one of its own (below), in every line alike (the user's call, Dec 28: "the left and right padding on the dropdown
arrows is not consistent"; `.caret`: a line with a gap of its own gives it as `--fold-gap`, and it's taken back),
before any detail that follows the name (a changed file's folder, a skill's description, a plugin's state), after a heading's count.
Never before the name, nor at the row's end. A line that could fold but has nothing to open now (an added plugin not connected)
has none, its room kept (`Caret room`), and isn't a button, never one that's off (Mathew's call, Dec 31: "in place never disabled"):
nothing moves as it comes, as a tab that can't close has no ×. An arrow that opens a menu follows its words too (a pill's, the team switcher's), and so
does a menu's entry's own, to a submenu: right after its words, or what's picked in it ("Effort Medium ›"), 5 from them as a
caret is, nothing at its right, never out at the row's end with the keys (Mathew's call, Jan 1: "often the rightarrow is too far from text to its left in more options/effort and anything else check too"; at the row's
right till then); More options' caret too, in a menu's entry (`.menu-item`'s `--fold-gap`). A field's own (a picker outlined in
Fields in a menu) stays at its end: its outline holds its words and arrow together.
**What's clicked**: a line that does nothing else is all a click, wherever on it (a heading, a tool's line, a folder, a changed file, a
plugin, a skill, an internal prompt), its caret doing no more than the rest; pointed at, it has a row's `--hover` behind it, as any row a click
does something on. Its words and caret stay as dark as they were: nothing changes color pointed at (Andrew's call, Dec 28: "the dropdown
button and typically nothing should have color change on hover"). A tool's line and a message's in a chat, words of the reply's, have
the hand alone, nothing behind them (Andrew's and Mathew's latest call, Jan 1; Tool activity). A row that does something else
clicked folds by its arrow alone (`ExpandButton`, below), and that arrow has a background of its own and the hand; a heading's, which
does what the rest of it does, neither.
In a menu, a line that folds is an entry of it (More options: Fields in a menu): lit as every entry is, pointed at or come to by the keys.
In a chat, what
opens (a run of tool calls, a compaction, an agent's report, what a command the user ran from a reply printed; a command's
line, to what it printed, its exit code after it where that isn't 0; check_background's, to its output or report) has the same
chevron after its words, turning down as it opens (a background agent's or background command's line has an arrow there
instead, `ArrowUpRight`, and opens its page in the side column's Background tab: A run). Use the program name for
command previews throughout (`programOf`, usually the first word: `npm` for `cd app && FOO=1 npm test`), in `--font-mono`.
A heading over rows (`FoldHeading`: a board's section, Running and Past, a PR bot's Runs' groups) is all a button that folds them,
wherever it's clicked (the user's call, Dec 27: "click anywhere not just the caret"), its caret in `ExpandButton`'s place (`.heading-fold`)
but with no background of its own, pointed at or not, nor the hand: the heading's fill is all that shows, as its caret does no more than the
rest (the user's call, Dec 31: "you should only have a bg hover effect if there's like a new functionality that wouldn't otherwise be present
where the mouse is"; Andrew's button look, Dec 29, "make it so the caret appears like a button like the other carets in the sidebar", till
then). It looks as a project's row does in the sidebar (Dec 27: "styled exactly like the project items in the left
sidebar"): its name 12, regular, `--muted`, its count 5 after it (`--faint`), then its caret, its background 5 after that (at its far right for a day, till Andrew's call of Dec 28).
A row that does something else clicked folds what's under it by one button everywhere (`ExpandButton`, `.row-expand`: the Caret in a button 14 square,
`--radius-xs`, all it clicks and all that's lit as it's pointed at (`--selected`), nothing past it, 2 after the name and 5 before what's after it
(the user's call, Dec 31: "extra hover space ... beyond what the background indicates ... the hover background should be more precise ... even
smaller ... closer to the text"; a 26 by 24 box, its fill 16 in it, 5 from the name, till then); Andrew's calls, Dec 27: "it needs to
appear just like any other collapsible item"; Dec 28: "much smaller tighter bg hover effect/size (not icon size but button size)"): a project, a session, a
turn's Modified files. It alone folds; a row's fill shows as any part of the row's pointed at, its arrow too, and a click on the rest does what
the row does. Anything new that folds a row's own uses it. While the reply waits for a
summary, its activity line says Compacting (Waiting for a reply); with no line (a run's page), Compacting stands alone with a
spinning `LoaderCircle` and no caret. Once ready, Compacted joins adjacent tools
in the reply, in order, or stays on its own if there are none. It opens to the summary when the agent provides one.
Claude Code's and Codex's own compactions show the same, as they say them. A reply
at work near its window writes its summary ahead, as it goes on, so it shows nothing until it goes on from it: Compacted, then,
where that summary ends (what's after it was sent as it was), and Compacting only while one not yet done is awaited. One that
ends near it (answered without its tools, say) leaves its summary being written for the next reply, whose Compacted, the same
way, is at its start. A chat with Claude on Anthropic's own API, whose prompt cache keeps what began its last turn an hour, left
idle 50 minutes at 200k tokens or more, is compacted then, while the cache still has it (Claude Code's idle compaction):
Compacted, a message of its own at its end, as /compact's, and the reply after the pause goes on from it. A reply stopped shows
no Compacting.

### Section label — `.section-label`

A label names a group within a section, such as Added under Plugins. It uses the same text as its rows
(`--text-md`, regular, `--leading-md`, `--text`) and the same 8px left inset.

### Divider — `.divider`

Settings section headings use a 36px row.
The heading starts at the left edge in `--text-md`, regular, in `--text`. A centered 1px line in `--border`
starts 12px after the heading and runs to the right edge. `.divider.middle` centers a word such as “or” on
the Welcome screen in `--muted` with a line on either side, 12px from the text. A line with no words, between parts of a
list, is a menu separator's: 1px `--border`, 4 over and under it (`.menu-separator`).

`.divider.middle.new` is a chat's New line (New since you left): New centered in `--text-sm` and `--new` (Claude's orange),
a 1px line on either side fading from `--new` at the word to nothing at the edge, a `--leading-sm` row (the user's call, Dec
22, of a dozen drawn: not a blue rule, not gray). A chat is read as far as it showed when it was left (another chat put in front,
or the window left for another app's), saved with it (`Thread.seenUpTo`: its message, and how many of that message's parts).
Back to it, the line goes over the first thing come since: a message, or partway through a reply, a paragraph or a run of
tool calls (split there). The chat isn't scrolled to it: it opens where the user left it, as any chat does (the user's call, Dec 22: no artificial scrolling); left at its bottom, at its bottom still, but never past the line. The line's set as the chat's put away, out of sight, so nothing moves in the frame it's shown again. Left with a reply going, what was still coming (words streaming, a call not over) counts as new, all of it, never read partway: when in doubt, new (the user's call, Dec 22). Nothing new, none. It stays where it is while the chat's watched, more coming under it, and goes
as the chat's left and come back to (moving on, if more came meanwhile); sending a message keeps it (the user's call, Dec 22).

### Count — `.count`

A number, or a word, after words (a tab's; a new tab's Browser, how many previews it offers, and its Background, how many are running; a menu choice's tag, as
Providers' Recommended), right after them, on their baseline: plain words, `--text-sm` in `--faint`, its figures all one
width, never a bubble, which reads as a button (the redesign's, Dec 20; an 18 tall `--bubble` pill till then).

### Where work starts — `newestOf` (main/branches.ts)

A new session starts from its branch's newest commit as origin has it then, fetched as it's sent (Andrew's call, Dec 25).
Its branch is the one the box's Worktree picker names: the one picked, else the one the project's folder is on. The folder
has its own copy of each branch, which moves only as someone pulls there: Void never moves it, nor touches its files. Until
then sessions started from that copy, and 69 of 75 had begun on one of two old versions, up to 104 merges behind.
It still starts from the folder's copy while that has a commit origin doesn't (work of the user's own, not pushed). With no
origin, or offline, it starts from the newest there is here: the folder's copy, or origin's as it was last fetched. Origin
slow, it's waited for 5 s, and the fetch goes on for the next one. The folder on no branch, it starts at the folder's commit.
What's not committed in the folder never comes along; what git ignores (`node_modules`) is copied from it.
An agent starts from its session's files as they are, uncommitted changes too (`branchOf`). A session a
schedule runs is first brought up to its project's default branch, while it has nothing of its own there (Triggers). A session whose pull request merged goes on from
the newest of the branch it was merged into (Task row), and no setting says otherwise: a project's Merge into, saved before
Dec 21 and on no screen since, went on sending sessions to a branch no longer used.

### Line counts — `LineCounts`, `.line-counts` (`startOf`, main/status.ts)

A session's lines (+N −M: its tab's; its row's, in the sidebar and on the board) are what it hasn't committed (`status.open`;
Andrew's call, Dec 26: "make it so the changes shown on the left sidebar are by default uncommitted changes, not All changes"; from
Dec 24, all since it was made): nothing once it's all committed. An agent's, never the uncommitted changes of its task's it was
copied with, but in a file it's changed too once it's committed some. Changes', among a new
tab's choices and in its bar on All changes, what it shows first, are its work since it was made, committed or not,
counted from where it was forked: a task's, from the branch it was made off (the one picked for it, else the checkout's,
as it was then); an agent's, from its task's branch as it was copied, its task's uncommitted changes too (they aren't its
work, so a new agent starts at none). Void keeps where each worktree it makes starts (`Worktree.fork`, main/forks.ts: the
branch, the commit, and an agent's files as a commit on that one, kept by a ref of its own, `refs/void/forks/<commit>`);
one made before that was kept counts from the commit git's log of its branch says it was created at, while it says.
As a pull request's lines count: what it's taken in since of the branch it was made off, or of the project's default branch,
isn't its work, nor what they've taken in of it: an agent moved onto a newer main than its task has, for a pull request of its
own, counts as that pull request does. So each tab says only its own work, never its parent's again (the user's call, Dec 24: "not
just the tabs though but the counts in the right sidebar and any other places"; from Dec 15, what wasn't committed yet).
Nor its agents': a session has the same count everywhere, on its tab, its row in the sidebar and its row on the board
(`linesOf`, renderer/taskTabs.ts), its own chat's worktree's alone, however much more its agents did, as its dot is its own
chat's (the user's call, Dec 25: "the changes appear on the session parent even tho they should appear on the child ... it
should all be consistent"; from Dec 15, its row had its agents' added up when that was more). Its history and its dot are its own too,
with its agents' rows folded away under it or not (the user's call, Jan 2: "i want the state of each session and
item to be completely independent"; from Dec 26, a folded row's had its agents' too). An agent working where the
chat over it does has none: they're that one's.
Uncommitted, in Changes' picker, still shows only what isn't committed.

Wherever lines are counted (a row, a tab, a chat's line, a turn's files, Changes, a pull request's page, a menu, a sentence),
a side with none isn't drawn: +5 alone, −3 alone, never +5 −0; with neither, nothing (his checklist: "if one of them is +0 or
−0 the other should go towards the most natural place ... if both are +0 −0, it should not show anything"). The one left
goes where it reads as the pair did: in words (a line, a tab, a pull request's header, a sentence), where the pair was, right
after what's before it; at a row's or a bar's right end (the sidebar's and the board's rows, Changes' totals, its files'
menu), ending where the pair would, so every row's count ends on one edge; in a turn's files, whose two kinds are a column
each, in the middle of the two (A turn's edits).

### Link — `.link`

Words in `--link` (a calm blue), underlined in their color 3px under them, the same pointed at or not (the user's call, Dec 22:
"links show up link colored and with underline"), the hand over every one, whatever it opens (Dec 23: "links should appear
cursor-pointer instead of default"; a file's and a preview's had the arrow): a reply's links,
the files it names (in `code` or not: in the reply's font, without code's box; the user's call, Dec 23: "file links shoud look
like blue links no?"), a search's results. A path a reply names on another computer (Windows' `\\server\share`, which would be
sent the user's login; `/net/<host>`), or through a link to one, is never looked at, so it's no link. One with spaces in it, from / or ~/
and its name with an extension (`~/Movies/Void feedback/take 2.mp4`), is a path too. A file the Files tab could only call binary, a
picture, a recording or a PDF, a link to it or a call's line about it opens in the app the system opens it with (the user's call, Dec 31:
"videos make sure you're able to like click go to video"). A reply's image
shows if it's in the reply itself (`data:`); any other is never loaded (the app's page is a file, so `//host/x.png` would be
read from another computer; its policy shows no web image), but a link to it, by its words. On a button, one that acts in
place, without a button's box: the Welcome screen's Forgot password?, Sign up and Log in. A chat a reply links (`.chat-link`: `[its title](void-desktop://chat/<id>)`, as
a Main agent links its agents), `ArrowUpRight` (12, its words' color, 2 after them, their underline
running on under it: the user's call, Jan 2, "arrow needs to be underlined in general"; `ui/LinkArrow.tsx`) ending it, as every
link to a session or an agent has, as the web's do (the user's calls, Dec 22: "links to other sessions/agents should be cursor
and have link indicator icon simple arrow thing"; Dec 26, after a day starting with it: "revoke nonstandard ui changes like
adding the link icon to the left of the link instead fo the right"): one of a task's agents named as its tab is, whatever its words (Agent 1,
Agent 2…: `tabNameOf`, the names the tabs have, so the two always match, an agent closed too), any other chat by its
words; clicking opens the chat, as its row does. A link to a chat in another task than the one it's in (another session's,
a teammate's; a message's between sessions too) is away: its tooltip says where it goes, whole, crumb › crumb (`crumbsOf`): "void › Remember each project's board branch across
sessions and restarts › Agent 2" (the user's call, Dec 22). In its own task (its Main agent, its agents), no tooltip. A preview a reply links (A preview: `[its title](void-desktop://chat/<its
agent's chat>/preview/<id>)`) is one link too, a crumb: its agent, named as its tab is (else its chat's title), › (`CrumbSeparator`
in its words' color) the preview (`AppWindow`, its words), one line under all of it (`.link`'s, where its sits, under the
icon and the chevron too), "Agent 1 › Settings page"; in that agent's chat itself, the preview alone. Clicked, the preview opens
at once in the column of the chat the link's in, where the user stays (no switching to the agent), its tab in front, which loads
its page there (while its server starts again: its address, Reload turning, nothing in it yet); one this computer doesn't have
says so (Error popup, "Couldn’t open the preview").

A web link opens in a browser tab beside the chat shown, one to a pull request in a PR tab there; ⌘-clicked (Ctrl, off a Mac), in the
system's browser. So does any where a tab wouldn't show it (`openUrl`): on a page with no chat, so no column (a PR bot's, a shared
task's), and in a pull request, one to that pull request or a part of it (its title, View on GitHub, a review), which opens it on GitHub; a comment in its
conversation stays in its tab.

A link to a comment on a pull request (a PR bot's) opens it on its Conversation, read again, the comment scrolled to and ringed
(`openPrLink`); one to a line's comment opens on GitHub, which goes to it: its Files changed draws lines only as they come near the view.

A site, a pull request or a preview open beside the chat already isn't opened again: its tab comes to the front (scrolled to
in its bar, the column shown if it was hidden) and is lit, as any tab gone back to is (Lit), so a click shows
where it went even with that tab in front (the user's calls, Dec 23: "highlights the tab in a standard way"; Dec 24: "use the
blink ring or whatever instead of the blue thing").

### Menu — `.menu`

Radix's menus, selects and context menus, and cmdk's lists: on `--input`, outlined, `--radius-md`, `--shadow-md`, 4 in
(the model menu and its Effort levels: no shadow, their outline only). Its items (`.menu-item`) are list items, dense, 24
tall (the user's calls: "menus need to be high info density"; Dec 20, the redesign's: "the size/spacing in the menu ... are
better"; 28 till then), with `--radius-xs` corners, a key that picks one at the right in `--faint` (in a submenu too), as Keys draws it:
every entry that's always there has one (his checklist: "menus should typically always have keyboard select keys ... if the
options are always fixed"), a letter of the word that tells it apart, the same entry's the same wherever it is (Copy path C, Copy
relative path R, Copy input I, Copy output O, Project settings S, Delete… D; Schedule S and Triggers T, in a row's menu and a + alike), or a number in a list of one kind (Open in's
editors); entries listed from what there is (projects, pull requests, commits, a filter's choices), none;
an entry with a submenu, its › right after its words (Caret), never has a letter (Mathew's call, Dec 31: "when a menu entry has › it shouldn't be
allowed to have a letter too"; the code has no `key` for one): → opens it, the focus in it on its first entry, as a pointer on it does. Every menu, select and list
alike: the item pointed at (or come to by the keys) on `--hover`; the one picked, or on, on `--selected`, darker, and it
stays so pointed at (the user's call, Dec 21), never a check; and as wide as what's in it, never narrowed to what opened it (one of more than 60 entries, 360: only those near its view are drawn, Nothing freezes); longer than 420, or than the room there is
(Radix's available height), it scrolls inside its border, never past the window's edge nor over most of the window: a list
of any length (history, branches, editors, people, projects, a select's or a pill's) as much as any; never sideways, nothing in it
wider than it: an entry's words cut short instead (its label, for what's at its right, which is whole, but never more than
60% of the entry; a file's name as wide as it is first, its folder in what's left, cut first, at its start,
…/screenshots/iphone-6.3, its lines whole). The sweeps measure each menu they open. A submenu opens the moment its entry's pointed at, and the entry pointed at is the one lit, always: moving on, the next lights at once (only a pointer heading for an open submenu, its line of travel meeting the submenu's near edge, as Amazon's menus judge it, leaves the entries it crosses dark, 300ms at most, so it gets there; one moving down or up the menu never is, however near the submenu it passes; stopped on an entry, 150ms without a move, it lights it). Heading to it, from whichever way the pointer came to its entry and on whichever side it opens, it stays open all the way there: never a click or a wiggle to open it, nor to keep it. One from a button lines up with the button's edge
on the side of what it's in the button is at: at its right (a sidebar row's ⋯ or a file's, a task row's See history,
All projects' +, PR bots' + on All projects, the board's filter and its ⋯, the task box's model and permissions, a
title bar's schedule's mark, a PR bot's Run, a task row's ⋯ and a PR bot row's, at its right end), the button's right edge, the menu opening leftward; at its left (a
box's +, its worktree and project, + Schedule, what's at a PR bot's page's foot, a board row's schedule's or PR bot's mark, the team picker, its arrow after its name: Andrew's call, Dec 28), its left edge. A menu or tooltip comes as near the window's edge as a bar's last button does (6), so
one from that button lines up with it too. Groups are split by `.menu-separator`, and
named, if they need it, by a `.menu-label` (in the items' own size and weight, `--faint`; a menu's
`heading` entry), as the project picker's Suggested is; one with nothing in it says so in its first entry's place, but
no entry (Empty). An item whose name doesn't say what it does has a tooltip
while it's pointed at, all of the item pointed at for it (Picker's `tip`, `.menu-item-tip`): beside the
menu, 6 from its edge, at its right where there's room, else at its left, level with the item; Escape shuts the menu
with one showing as without, and so with any tooltip in a menu (Fields in a menu). A menu can hold a thing's fields, entries of its
own among them (`PanelItem`: More options), which leave it open. An item can lead to more in the menu's own place (its entries
change, it stays open), as Existing GitHub repo does, or a session's Schedule (a `MenuEntry`'s `opens`: its fields take the menu's place
till it shuts),, or beside it (a submenu, a `ChevronRight` right after its words), as New
project does in a menu of other things. A submenu can be a picker of its own instead of entries (Group ›: the group picker). A submenu opens at its menu's right, where there's room in the window, else at
its left. On a chat's page with the browser beside it (a view drawn over the page, which would hide them), a menu and a
tooltip stay in the chat's pane instead. One that removes or deletes (Remove…, Delete…) is in `--danger`, its icon too,
not `--muted`. What an item opens shows in the frame its menu shuts in, never a frame between (Mathew's rule: whatever
appears next appears at once): what it needs is read as it's reached (a session's Delete… asks what goes with it, which the app
reads from its folders: `read`), and one chosen before that's read (its key, at once) leaves its menu open till it is, then
shuts it with what it opens (`wait`). A list
searched (the models) fades only at its end, so nothing under its search looks like a shadow.

The model menu (`ModelPicker`), in `--text-sm`, its rows and search 24 tall (`.compact`'s), one size, 180 wide (as narrow as Effort, its longest level beside it, leaves room for) and 280
tall (or as tall as there's room for), whatever's picked: its models, scrolled if need be, fill what's over Effort and
Fast, no provider's name over its models (its icon beside the menu says whose they are; a screen reader still hears it),
a separator between one provider's and the next's. Always (one provider too, so its + is there), their icons (Provider
icon) in a card of their own floating at its left, 4 apart (on `--input`, outlined, `--radius-md`, 4 in), from its first model (just under
its search) down only as far as its icons go, never past its bottom (scrolled then): All providers (`LayoutGrid`) first,
with two or more only (with one it'd list the same: that one's on instead, even if All providers was clicked last, which
is kept for when there's a second), then each provider's, and last + (`Plus`), its tooltip Add provider at its left as the
others' are: clicked, it shuts the model menu and opens Settings on Providers, their list to add one from open, its search
focused (the user's call, Dec 31: "it should just be this plus button and then a tooltip and then you click it"; a menu of
one, Add provider, opened from it till then).

Each provider button has a tooltip on the left. A provider with several accounts has a button for each, numbered at its corner
(`--text-2xs`), whose it is in its tooltip and over its models (a `.menu-label`). A lost provider's (Providers, One that's lost)
is faded, its tooltip saying why; clicked, it only shows its models, disabled, and under them a coding agent's Sign in (`Plug`),
why at its right, which opens Settings on it, or why alone. A chat on one keeps its model: its pill's words faded after an unplugged
plug (`Unplug`), Effort and Fast disabled. Clicking a provider filters the list and selects the last model
picked for that provider on this device, including choices made under All providers. If no saved choice is
available, the picker uses the app default when it belongs to that provider, otherwise the first available model.
Clicking All providers shows the full list and keeps the active model. The menu opens on the active model's
provider unless All providers was explicitly chosen. Only that preference carries across chats. The search list
starts on the active model. Search applies within the visible list. Typing in
search keeps the selected model and switching providers keeps the query. A model's name cut short, pointed at, is said whole in a tooltip (`Tip`'s `cut`). After a
separator, what the one picked can be told, always there, disabled (40%) where it can't be: Effort, its level right after
its name (`.menu-value`, 8 after it; Default where none's known, an agent's own), its › 5 after that, a small menu (`.effort-menu`, 112 wide) of the model's
levels beside the menu, 4 off its edge as its providers' card is at its other side (never over it: the user's call, Dec 31,
"should be a little to the right so that it doesn't overlap with the main menu"), its first level level with Effort, as a
submenu's first entry is with its own; where that would run past the window's foot, up a whole level at a time till it
fits, so a level's always level with Effort (the last, at most). The way from Effort to it has nothing else to point at: its
near side bridges the gap to Effort's row (`.effort-menu::before`), so the entry lit is always the one under the pointer's
tip (the user's call, Dec 31: "the hitbox is off"). The one picked by its background; then Fast, a checkbox item with a
lightning bolt (`Zap`, 12) at its right end (`.menu-icon`, `--muted`), filled while it's on. Both are the chat's own, by
its model (A chat's settings), and its pill says them after its name: its effort, where it has levels (picked, else its default), then the bolt,
filled, while Fast's on: "Claude Opus 5.5 High ⚡". It lines up with its pill's right edge, as every menu from a button at
the right of what it's in, its Effort levels at its right where there's room, else at its left, outside it, as every
submenu, past its providers' card where that reaches down beside them. The levels stay open while the pointer travels toward
them, and back onto Effort, and close when it leaves them for anywhere else.
Picking a model, a level or Fast keeps the model menu open until a click outside or Escape.

After another separator, how much of the picked model's account's plan is used, where its agent says: its 5-hour and weekly
limits, a line each (`.menu-note`), its percentage at its right in Usage's colors, when it starts over in a tooltip. The menu's
taller by them, so its models keep their room.

**A chat's settings** (`shared/chatSettings.ts`, the user's call, Dec 17): a chat's model, its Effort and Fast, and its
Permissions (Ask or Full access) are its own (`Thread.model`, `effort`, `fast`, `autoApprove`): picked in its input box,
they change for it alone, its reply under way too (Full access picked, what it was waiting to be allowed is), never another
chat's. Each pick is also its kind's latest, which a new chat of its kind starts with: a side chat's (`AiSettings.side`), or
every other's (a task's Main agent's and its agents': the task box's pickers and Settings' Default model and Permissions
show and change it). Only what's picked changes the latest: a chat's Permissions picked leaves the latest model as it was.
A new install's latest Permissions are Full access, saved as it first starts (the user's call, Dec 31: "should default start
with full access, not ask mode"): its chats run commands and change files without asking till Ask is picked. An install from
before with none picked still asks first: Full access is never given unasked.
A new task (as its box shows), a task's new agent (+) and a side chat take their kind's latest as they're made; a model picked
for a chat brings that model's latest Effort and Fast. An agent the Main agent starts takes the
settings of the chat that started it. A PR bot is made with a new session's model, Effort and Fast, then keeps its own
(A PR bot), which change nothing else's latest. A side chat starts
at Low where its model has it, till another's picked in a side chat. A chat from before each had its own (no `autoApprove`
saved) goes by the app's settings as they were the first time the app started with them (`AiSettings.before`: Ask, unless
Full access was picked by then) till one of its own is picked, then all of them are its own.

**A chat's branch** (`ChatBranch`, the user's call, Dec 22: "below each chat ... a branch indicator saying what branch the
worktree ... is working off of"): under a chat's input box, at its left, where the board's box has its Worktree picker, a
pill (`GitBranch`) names the branch its worktree's on (Detached HEAD on none); a chat with no folder, or in a plain one, has
none. A new task's is named from its first frame: its new worktree's branch is known as it's sent (`branchName`, shared, its
four hex digits its chat's ID's), and the worktree's made on it (the user's call, Dec 22: "when i start a chat it takes a while
for the workspace name to appear"). Its tooltip, at its right, says what picking does: "Asks your agent to switch", there while it's pointed at and all the
while its menu's open (the user's call, Dec 22: "it's important information"). Its menu is the Worktree picker's search (Search
branches focused), listing the branch it's on first, picked, then its repository's others, local then origin's, each read
out as Switch to its name. Picking one switches nothing itself: it sends the chat "Switch to the X branch" as if typed (an
interrupt while a reply goes), alone, what's typed in the box and its files left there; once its agent has switched, the pill
names the new branch, as it reads the worktree's own.

### Text's menu — `textMenu` (`main/textMenu.ts`), `installTextMenu` (`textMenu.ts`)

Text right-clicked has the menu a browser gives it for editing, which Electron has none of (Andrew's call, Dec 31). It's
the system's own, not `.menu`, as it's drawn over a browser tab's page. In a field: a misspelled word's guesses and Learn
Spelling, then Undo and Redo, Cut, Copy, Paste, Select All, each off when it'd do nothing (Undo and Redo by the field's
own steps: Undo in text); Paste and Match Style only where text can be styled, so only on a browser tab's page. On words
selected: Copy; on a link, Copy Link Address. The same on a browser tab's page. No Look Up, no Search, and none of what
macOS would add (Ask Siri, Writing Tools, Services): "i really just want the copy/paste/whatever" (his call, Dec 31).

In a terminal: Copy, Paste, Select All, and no more (his call, Jan 1), as what's typed there is its shell's, with nothing to
undo or cut; a background command's, only to read, has no Paste. Off a Mac no keys are shown beside them, ^C being its
shell's; a background command's has no shell, so there they are, Ctrl+A and Ctrl+C doing as they say. Select All (the Edit
menu's and ⌘A too) picks out its text to the last line with any, not the empty rows under it. Every terminal made calls
`terminalText` (`textMenu.ts`), which does all this. In a background command's (`CommandTerminal`), what's selected or
scrolled to stays so as more is printed, past the 200,000 characters kept of it too, unless most of those are new since it was
last read (a burst, or its tab out of sight meanwhile): then it starts over, at its end. No cursor shows.

A right-click selects nothing ("i dont like right click selecting a word in general": his call, Dec 31), as Chromium does on a
Mac: what was selected stays so, and with nothing selected, words have no menu, and a field's Cut and Copy are off.

What has a right-click menu of the app's keeps it, but for a field in it (a row's name being changed) and words selected in it
(a tool call's result), which have text's. Where there's nothing to select there's none, whatever's selected elsewhere.

### Add files — `AttachMenu`, `.composer-add`

A chat's input box (“Send a message”; while a reply goes, “Send a message, ⌘↩ adds to queue”) starts its words' line with a + (`PlusIcon`, an `.icon-button`, named Add), as
Claude's does (the user's call, Dec 19: "make it so theres a + button to the left of the placeholder like how claude does it
too"): at the box's bottom left as Send is at its bottom right, its middle 22 in from the box's edge as Send's is from the
other, on one line's middle as Send's; the words 12 after its +, about its +'s room to the box's edge (Dec 20). As big as the mic and
Send (28, `--control-round`), but an icon button's rounded square (`--radius-sm`), as every icon button is, the circles Send's and
the mic's, and the ↓ floating over the chat as Send's pair (Mathew's call, Jan 2: "the + button bg hover should be rounded sqaure bg like before not cirlce; rounded square
default pretty much everywher just send/dictate circles"; a circle from Jan 1): 8 from the box's edge as Send is from the other,
its square 6 short of the words (the user's call, Jan 1: "need these buttons to be very perfectly aligned nothing weird, pixel
perfect"), its + drawn as the mic is (An input box's marks). Its menu opens 10 over it, 2 over the box, at its left edge.
Clicked, a menu of what it adds (the user's call, Dec 20: "+ should open a menu with optionns, not just have file system
picker immediatel open"): Add file or folder (⌘U; the system's picker, files and folders at once, `main/pickAttachments.ts`:
Andrew's, Dec 20; off a Mac, Add file and Add folder apart, as their pickers are). No Take a screenshot (the user's call,
Dec 23: "it seems nonstandard, i think the person can take a screnshot"): one's pasted or dropped in. (macOS judges whatever
Void starts by Void's own permissions, a chat's commands too: a `screencapture` it refuses fails, and nothing asks the user.)
A folder contributes only its path.
Under them Schedule (S, its repeat, `ScheduleIcon` 14; the user's calls, Dec 26: "can we make the + menu have add trigger"; Dec 27: "so the
user can add triggers before they even created the chat, and edit them from the existing chat"; Triggers ›, a submenu, till Mathew's call
of Dec 31): chosen, its fields in the menu's place, as a session's row's Schedule is: in the task box, the schedule of the session it
makes; in the chat of any session of yours that can have one, its session's, the same fields as its mark's (Triggers). Then Triggers
(T, `Webhook` 14): chosen, what's coming, a line in the menu's place (Triggers). S and T as in a row's menu, as an entry's letter
is the same wherever it is; their icons as every entry in the + has one, where a row's menu has none, so none there: each menu's
words start at one edge (audit, Dec 31: icons and no letters here till then). Not in a side chat's box.
The picker accepts the same files as a drop, including binary files. Local files over 20 MiB are linked.
Every input box that takes files has it (the
user's call, Dec 19: "plus button should be on all chat bars ... not just the agent but also projectboard"): a chat's, and
the board's task box, before its words as a chat's, or stacked at its bottom left, as Send is at its bottom right. A teammate's task's box takes none (what's sent there is words alone), so has none. The board's
box sits where a chat's does: 32 in from its pane's sides, 12 under its choices.

### An input box's marks — `SendIcon`, `MicIcon`, `PlusIcon`, `StopIcon`, `ScrollDownIcon`

Ours (`ui/ComposerIcons.tsx`; the user's call, Dec 31: "this icon looks really shitty ... custom make those"; lucide's `Mic` 16
till then; Send's lucide's `ArrowUp` 20 for a day, till Mathew's call, Jan 1: "with the custom icon we made"). Each on a grid of
16 (the microphone's 20), a unit of it a pixel, shown at that size in buttons 28 across: their lines 2 wide, round caps and
joins, each about its box's middle. 2 is the one width whose edges fall on whole pixels at 1x and at 2x; the two arrows' are
1.75, a little lighter than the marks beside them (Mathew's call, Jan 1: "slightly thinner fill"). Never shown at another size.

- **Send** (`SendIcon`): an arrow up, its shaft 8 long, its head at 45°, its arms 3.5 across and as far down: 9 across, 10 tall,
  as much room over it as under.

- **Dictate** (`MicIcon`): a microphone, for 20, its capsule solid (5 by 9, its ends round), as Stop's square and Resume's triangle are:
  a microphone at a glance, where an outlined capsule's inside would be 2 across. Its cradle a half circle
  about the capsule's lower end's middle, 1.5 clear of it all the way round, its arms a half up; then a stem. 12 across, 15 tall.
  Smaller, for 16, on main for a day, never released (Andrew's call, Jan 1: "keep the same size mic butotn we have before, it is
  very small").
- **Add** (`PlusIcon`): the box's +, two lines crossing, 8 long, 10 across with their caps (lucide's `Plus` 16 till Jan 1, its
  lines 1.2: thinner than the mic beside it on the line); lucide's stays everywhere else.
- **Stop** (`StopIcon`): a square 10 across, its corners soft (2), on whole pixels, in Send's place while a reply goes (lucide's
  `Square` 12 till then: a 9 half a pixel off them at 1x, blurred; a 6 reads as a dot at 1x).
- **Back down** (`ScrollDownIcon`: Scrolled up): an arrow, its shaft 8 long, its head at 45°, 9 across and 10 tall, in the round
  button over an input box (the user's call, Dec 31: "please custom make the downarrow thing for scroll to bottom indicator, the
  icon"; lucide's `ArrowDown` 16 till then), Send's arrow turned over. That button is 28 across, as Send is, outlined, where
  Send's circle is filled.

### Send — `SendButton`, `.send`

At an input box's bottom right, a circle 28 across (`--control-round`; Mathew's call, Jan 2: "send and dictate butons should be
28 not 26 i think"), the mic's size (Andrew's call, Jan 1: "can u just make them the same size"), its middle 22 in from the box's corner, level with the + and its line's middle, its mark in the middle.
Send and Stop filled with the text's color, their marks the page's, as a primary button (Mathew's calls, Dec 31: "It needs to be
a solid circle"; Jan 1: "circle back at 26 without a doubt but with the custom icon we made"; a plain arrow at 28 for a day,
Andrew's: "bring back the send button we had before which was jsut a plain arrow"; 24 that morning). Send, `SendIcon` (An input
box's marks); in its place while a reply goes and the box is empty, Stop, a filled square (`StopIcon`, 10: Andrew's call, Jan 1,
"make the stop icon slightly larger"); after a reply's stopped or cut off, Resume, less than they are, a faint circle
(`--selected`, "It needs a faint background at least"), its mark (`Play` 12, filled: Interrupted) in the text's color. Send
solid only when it can send: something in the box (words, or a file) and nothing holding it (a teammate's chat still sending the
last, or a Resume's or `/compact`'s spinner); else it's quiet (`.quiet`), Resume's faint circle, its arrow `--muted` (the user's
call, Jan 1: "why does send button look prominent when no text and cannot send, fix"), solid from the frame it can send and
quiet again the frame it can't, at once, nothing moving or resizing; dictating into an empty box too. Pointed at, nothing changes but the pointing hand, quiet or not: no circle behind it, its mark's color as it was
(Mathew's call, Jan 1: "for send/dictate no color change, just cursor pointer thing; (dictate can get a bg on hover)"; `--hover`
behind it, a circle, till then), so a message sent, emptying the box under the pointer, blinks nothing. Pressed, it looks as it
does. The mic beside it shows the pointing hand too, and keeps its `--hover` circle.
Quiet, Send is never off (no control refuses its click): pressed then, it puts the cursor in the box. While what's sent is
saved (a Resume's, `/compact`), a `LoaderCircle` 12 turns in it, its line the arrow's, quiet. Every input box has
these in the same place, to the pixel: a board's, a chat's, a side chat's.
Aligned to the pixel (the user's call, Jan 1: "spacing between dictate and send is too small i think? check make sure its good; need these buttons to be very perfectly aligned nothing weird, pixel perfect"), in
a board's box, a chat's and a side chat's: the +, the mic and Send one size, 28 (the mic and Send circles, the + a rounded square), their middles and Just me's on one
line, 22 from the box's bottom, every button and every mark's box in it on whole device pixels (checked so at 1x and at 2x: at 2x a
half pixel is a whole one); the words' lowercase letters' middle on that line too (within half a pixel: the font's own); each
mark centered in its button by its ink (the +, the arrow, the mic, the meter, Stop's square), Resume's ▶ between its box's
middle and its weight's, as a triangle is; and nothing moving between idle, pointed at, dictating, Stop, Resume and the quiet
Send (checked so at 2x). So with the column beside the chat too, at any width, while its line's dragged: every split's panes
(the sidebar's, the chat and its column's, the column's two halves) are on whole pixels (`Split`: the pane after a line its
share of the split rounded to a whole pixel, the one before it the rest; the shares themselves kept as they were, in percents,
so the column's share stays its own as the window's resized), as a side chat's box and everything in it then are, and a chat's
messages' column, `--bar-past` in from its box at both sides to the pixel (checked so at 1x and at 2x too).

### Dictation — `Dictation`, `.dictation`

On Apple silicon with macOS 26 or later, the voice button (`MicIcon` 20, `--muted`, tooltip with ⌥D; ⌃⇧D works too: the user's
call, Dec 22, "make the dictation shortcut option d"; ⌥V till then) sits 4 left of Send, so its mark is 8 clear of Send's circle
(Mathew's calls, Jan 2: "now send and dictate buttons are spaced too far apart"; Jan 1: "spacing between dictate and send is too
small i think?", 4 apart at 24 then; 8 apart at 26 till Jan 2), as big and of its shape (28, a circle, its `--hover` a circle:
Andrew's call, Jan 1, "keep the circular backgrounds of the microphone and send buttons"; the + beside them a rounded square; Send's circle is its own, solid or faint, and pointed at it changes nothing but the pointing hand, which the mic shows
too).
Clicked, it's at once the Stop dictation button: pressed (`.on`, `--selected` behind it), the voice's meter (`.dictation-meter`,
a canvas as big as the button) in the mic's place; pressed again, it stops, the words kept. No other button for it (the
user's call, Dec 31: "the person speaking indicator thing should go where the check mark currently goes, and clicking it
should start and stop the dictation, and the check button just shouldn't exist"; a `Check` till then, the meter after the
words). Nothing else in the box moves.
The meter: four rounded bars in its middle, 2 wide and 4 apart (14 in all, 7 clear of the button's sides), 8, 12, 12 and 8
tall at full volume (five till Jan 1; 7, 12, 12 and 7 till the same day, whose 7 and its half put their
ends half a pixel off), each swaying a little on its own; silent, a small still wave of them, half that, 4, 6, 6 and 4 (as
dots they'd read as ⋯ in a button); both ends of every bar on whole device pixels, still and moving (each as tall as its
voice makes it to an even pixel at 1x, a whole one at 2x, about the button's middle); quieter
speech moves them more than its share. They rise quickly and settle more slowly. Until the microphone is open the wave is
still, in the mic's `--muted`; as listening starts it's `--text`, and the bars spring open once and settle into the voice
level over 320ms (no bounce with reduced motion, where the bars hold still). Finishing the last words, they settle back to
the still wave, the mic back once the words are in: never a spinner.
An empty box says what is happening: “Listening…” once the microphone's open, “Downloading the speech model…” during a model
download; else its own placeholder.
Clicking the meter (“Stop dictation”), ⌥D, Enter or Escape finishes recognition and keeps the draft for editing (the user's
call, Dec 22: "pressing esc should stop the dictation").
Send stays in place and immediately sends the visible draft, including any tentative word.
The draft stays in place. Its newest tentative word appears in `--muted` until the next word or a final reading.
It stays editable while listening, Shift-Enter for a new line: typing or moving the caret keeps the words so far, and the
next go at the caret, as typed ones would. The add button and ⌘U finish it first, its words kept, as moving to any other
control does (their picker takes the focus).
It types only into that box: following the caret into any field of the window was tried and undone (the user's call, Dec 22:
"too confusing").
The pickers below stay unchanged. ⌘Z takes the words dictated since the last edit or
caret move (or the start) back out at once, the recognizer's corrections and pauses in them, and restores the selection
(Undo in text; "can we make it so that the dictation step is undoable").

### Keys — `Keys`, `.keys`

A shortcut, where a menu's item or a tooltip shows one: its keys in a row, centered on the words beside them; ⌘, ⇧, ⌥, ⌃,
↩, ← and → drawn (lucide's `Command`, `ArrowBigUp`, `Option`, `ChevronUp`, `CornerDownLeft`, `ArrowLeft`, `ArrowRight`, 12), as a
font's glyphs for them sit off the line's middle (↩, ⌃ and the arrows high, ⌘ low) and aren't every font's; ` (Terminal's ⌃`)
drawn too, our own (`Grave`, 12: a stroke down to the right, high where the character sits, as long as ⌃'s arm and as heavy),
as a font's is a speck at that size (Dec 31: "barely legible"); any other key as typed. A shortcut is always on one line, never
squeezed: what's beside it is cut short or wraps first (Andrew's call, Jan 1: "keyboard shortcuts can NEVER wrap"). That's
`.keys`' own, so every shortcut is a `Keys`, never a `<kbd>` (lint refuses one) or words of a screen's own. A drawn key's character is still its words, unseen (a screen reader's, the page's text). An input box's
placeholder, over it where its words would be (`.composer-hint`, `--faint`, one line, cut short), has its keys drawn the
same way.

### Tooltip — `.tooltip`

`--text-sm` on `--tooltip`, 4 by 8 in, `--radius-sm`, no shadow (Elevation), 280 wide at most (longer words wrap; a path,
anywhere it must: never a long line across the window); a shortcut after its words at 60% (Keys). Only
where a thing doesn't say what it does by itself (a word button, a link: none). Its words are few and plain:
no apostrophes, colons or commas ("Just me", "Filter by person"). They read one way: on a button, what
clicking it does, a command ("Start", "View on GitHub"); on anything else (a state, an option to pick), what it is or
does, never a command (a verb in its -s form: "Runs locally", not "Run locally"). A first word that's
a verb and an adjective or a noun too (Open, Clear, Close, Copy, Live) only where the rest says which ("View on GitHub",
not "Open on GitHub" by a pull request's Open; "Slower copy", not "Copy (slower)"). It shows while its thing is pointed at,
or focused from the keyboard (a chat's branch's too while its menu's open: `held`); never when a menu its thing opened closes
and gives it focus back. Every tooltip is one of
these (`Tip`), never a native one: no `title` attribute (an iframe's, for screen readers, is none), no SVG with its own
`<title>` (a logo's taken off). `Tip`'s `cut`: only while what it's on is cut short (an ellipsis), saying it whole (a
model menu's long name). Over its thing's middle; on a row as wide as the sidebar (Projects, whose words don't say it
shows every project's tasks), `align` end: its right edge at the row's. Over things side by side (a group picker's looks),
`passive`: shut as the pointer leaves its thing, a click going through it to what's under it; `off` while what's beside them
is typed in (the picker's title), so Escape is the picker's.

### Find — `FindBar`, `.find-bar` (`renderer/find/`)

⌘F finds words in what's shown, as a browser's find bar does, in two places, each its own (the user's call, Dec 20: "one
that appears in the top right of the main content section and the other that appears in the top right of ... the actual
right sidebar"): the main area (a chat, a board, a teammate's session) and the column beside it (the tab in
front in their half, where it's split). Which is where the user is (The side column): in the column, its;
anywhere else, the main area's; a browser tab's page having the focus, that tab's. In Settings
or Project settings, ⌘F and ⌘G use the page in front instead, never its navigation: in Settings, the section shown (each a
page of its own); in Project settings, all its sections. Each page has its own find. Escape in the field closes just Find; another dialog over the page blocks Find underneath it. Its bar floats
at that place's top right, 6 under the bar over it (and under a tab's own bars: Changes', a pull request's parts', Files'
open files', a run's) and 16 in from its right, as a field (28 tall, `--input`, outlined in `--border` whether it's typed in
or not, as a list's search is; `--radius-sm`) that floats (`--shadow-md`), 280 wide (less where there's less room): what's
typed, its placeholder "Find"; which of how many ("3/12", `--text-sm` in `--muted`, its digits tabular; "0/0" with none;
past the most it finds, 10,000 in words or a file and 1,000 in a terminal, "3/10000+"; nothing with nothing typed);
Previous match and Next match (small icon buttons, `ChevronUp` and `ChevronDown` 14, their tooltips under them with their
keys, ⇧↩ and ↩), off with no match; and × (12, no tooltip), 2 in from its end as from its top and bottom, the buttons 2
apart, none of them taking the focus from what's typed. A browser tab's sits in a bar of its own under its toolbar (the
user's call, Dec 23: "should not appear in the browsers search thing, but below it"), at its right, ending where the
address does, outlined and not floating; the page moves down for it (nothing of the app's can be drawn over a page). Every
match is lit `--find`, the one picked `--find-current` over it (the CSS highlight API: nothing's added to the page), and the
one picked is scrolled to at once (no smooth scroll), to its view's middle, when it isn't in sight clear of the bar. What's typed finds as it's typed,
from the match picked (the first time, the first in sight); ↩ and ⇧↩ go on and back, round the ends, as ⌘G and ⇧⌘G do
anywhere in its place; Escape or × closes it and its lights go; ⌘F with it open picks what's typed in it again. Case doesn't
matter, and a space finds any run of space, a line's end too. It finds what's shown: nothing folded, in a bar or in an input
box. As what's found changes (a reply coming in), it keeps up, the match picked staying picked and the view where the user
has it. Each tab's find is its own (a chat's, each agent's, a board's, each tab beside it), kept as it was left: shown again,
it's open or not as it was, with what was typed and the match picked; a tab's parts (a pull request's Conversation and Files
changed, Files' open files) share their tab's. Files finds in its open file, all of it (CodeMirror's text, not what's drawn; a Markdown file as it reads, its words),
Changes and a pull request's files in all their names and lines, drawn or not (what's gone to is drawn; not a line's numbers),
the terminal in all it keeps (xterm's search), a browser tab in its page (Chromium's own find and lights).

### Dialog — `.alert`, `.modal`

Dialogs have an always-visible × at the upper right, a 16px icon in a 28px button. Long titles wrap before the button.
The × dismisses a confirmation or sign-in prompt like Escape. The image viewer has the same button above the image.

Radix's. Centered on whole pixels, on `--bg`, outlined, `--radius-lg`, `--shadow-lg`, over a dimmed page. While one's
open (a menu too), what it's over can't be pointed at or clicked: a pane over the page takes the pointer (`ui.css`), never
`pointer-events: none` on the page, which every element inherits (the page restyled whole as it opens and shuts). An alert is
400 wide, 20 in: its title (`--text-xl`, 600), what it's asking (`--muted`), then its buttons at the right, 32 tall, Cancel first.
On open the focus ring goes to the main action, even a red one, so Enter goes ahead. If it asks for typing, the field
gets focus instead. Escape still cancels. Its title and words can be selected and copied, as a message's can. A delete asks by the name you clicked
("Delete “its title”?"). For a closed chat, the message reads "Deletes the chat. Can’t be undone."
Deleting a session or a worktree lists what goes with it, naming the branch
("You're about to delete branch fix-totals, its 2 chats and its agent’s branch. This can't be undone.").
What can't be undone and takes others' work with it (a team's Delete) asks for its name typed first, as GitHub does:
"Type “Acme” to confirm" over a field, its red button off till it's typed exactly (Enter then goes ahead).
When viewing a teammate’s session, its own tab's × is disabled. It appears at 40% opacity on hover.
For the owner, a tab's × (any tab's, the session's own first one's too) archives its session, never deletes it nor starts
another (the user's calls, Dec 23: "x should just offer to archive the session (not delete), not to start a new one
afterwards", and their words, `closeQuestion`): "Archive “its title”?", "This will archive the session.", Archive. One with
subsessions (the session's own tab, its other tabs; a tab, its children) asks "This will archive this session. Which
subsession should become the new leader?", its button, Choose (a chevron after it), a menu of them, by name, opening as it's
pointed at or clicked: the one picked takes its place (Archive, below See history).
One that asks for something has it between (`.alert-body`): a command to read (Code), labeled fields, 16 under its words
and 12 apart. One without a Cancel (`cancelOnBackdrop`) cancels on a click outside.

### Search chats — `ChatSearch`, `.chat-search`

⌘K, anywhere (⌘K again, Escape or a click outside shuts it): a dialog over everything, as an alert is (Settings included), on
`--bg`, outlined, `--radius-lg`, `--shadow-lg`, 560 wide (less in a narrow window, 24 from its sides), 4 in; its top 72 from
the window's, never centered. Its search is a list's (Field: "Search", no ×); under it, one height whatever's in it (a
searched list's most, min(360, 50vh)), so the dialog never grows or shrinks as it's typed: "Search all Tasks" in its middle
(`--muted`) till 2 letters are typed and rest (150ms), then a searched menu's list (Menu) of each chat with every word typed
(any case) in what the user typed or what the AI said, never a reply's tool calls, nor the app's own words, an agent's report
or a command's output; "No results found" in its middle for none. From the first key of a search (2 letters or more) till
what it finds is back, a spinner (14, `--muted`) inside its search at its right, where a list's × sits, and in the list's
place rows of bars (Skeleton) as its rows are, in place of either words. Only the chats on the boards of the team shown (a task's,
its agents', its side chats'), never an archived one, another team's, or one whose project isn't on a board. There's no
index: their files are read as it's asked (main/chatSearch.ts), as Claude Code's and Codex's are. A row per chat, two lines:
its name, its project after it (`.list-detail`) and when its message was sent at its right end (`.list-time`); under them, on
a line of their own, its message's words round what was found (`--text-sm`, `--muted`), each word searched for in them in
`--text` and bold. Those with what was typed whole come first, then the newest; 50 at most. Typed in, what was found goes
at once, the skeleton in its place, so it's never taken for what's typed now (the user's call, Dec 21: it kept the last
search's rows and felt unresponsive). Picked (clicked, or ↩ on the row come to by the keys),
it shuts and its chat opens as its board's row opens it (its project opened out in the sidebar, Back to its board) at that
message: once it's drawn, the chat no longer kept at its bottom, it's in the chat's middle at once (no smooth scroll; as near
as the chat scrolls; taller than half the chat, its top 24 under the chat's), kept there as what's round it is drawn (till
the user scrolls), and a ring round it fades slowly, as round a row gone to (Rows gone to): over a user's bubble, a reply's
words.

### Connect GitHub — `ConnectGitHub`

Void offers to connect GitHub when creating a GitHub repository, in Settings › Account, in the PR pane,
or when a command fails because GitHub needs authentication. A command runs through the ordinary approval
flow without a GitHub sign-in check. The PR pane shows “Connect GitHub to see this session’s pull requests”
with Connect GitHub in its empty state. When the user creates a repository, the dialog first explains the
action (“We’ll make a new private shop-api repository on your GitHub account.”), with Cancel and Connect
GitHub (primary, GitHub's mark before it); then each step not done, in its place, its words numbered where both are
("1 of 2 · …"): the GitHub CLI's code to enter on GitHub (a Device code, then a Waiting line, "Waiting for you to approve
it"), Cancel and Copy code and open GitHub, which copies it and opens GitHub's page; then "Authorize Void on GitHub so
we can listen to PRs.", GitHub's account picker opened in the browser, the CLI's account suggested on it (Waiting, "Waiting
for GitHub"), Cancel and Open GitHub, which opens it again. The account picked isn't the CLI's: "Your pull requests open
as @work, but Void has @personal, so PR bots can’t comment as Void on them.", Keep @personal and Use @work (primary: GitHub's page
again). Not installed, the GitHub CLI: "brew install gh" (Code) and Try again. Done, it closes and what asked goes on;
Cancel or Escape, nothing does.

### Device code — `.device-code`

A one-time code to type on another site's page (GitHub's): `--font-mono` `--text-2xl` 600, spaced 0.1em, selectable; a
line tall before it comes, so nothing moves as it does.

### Waiting — `.waiting`

Waiting on something done elsewhere (GitHub's page, Google's, in the browser): `LoaderCircle` (14, spinning), 6 before
what's waited on, in `--muted`.

### Usage — `UsageLimits`, `.usage`

How much of an account's plan is used (Claude Code's and Codex's, as each says), a line for each of its limits, `--text-sm` in
`--muted`: its name (5-hour, Weekly), a bar (96 by 4, round, `--muted` on `--selected`) as full as it's used, then “34% used ·
resets 3:10 PM” (Sat 6:00 AM, another day). From 75% its bar and words are in `--busy`, from 90% in `--danger`; all of it used,
“Limit reached”. The names and the bars line up from one line to the next. Read again as Settings or the model menu opens (a
minute apart at most), the last read shown meanwhile, so only its numbers change.

### Notice — `Notice`, `.notice`

When an action replaces a chat input, show it in the input box's place and shape: the box's corners (`--radius-lg`) in a
`--hairline` outline of `--edge`, the box's own fill (`--input`), no shadow (the
user's call, Dec 31: "this whole thing is floating ... there should be an outline around it, a half pixel outline"). Use the empty composer's space, including its picker row (76px tall), its icon
(16) 15 in from the left, where the box's + is, and its primary action 12 in from the right. Leave 12px on either side of the
text: a short, single-line title (500) over a detail in `--muted`. Let the detail wrap and the row grow. If the title wouldn't
fit, put the action below, still on the right. A notice that doesn't stand in for an input (GitHub isn’t connected, under a
reply) has no outline.

- **Archived**: the archive icon, “Restore this chat to continue.” or “Restore this worktree to continue.” and Restore.
  Every chat in an archived worktree, including agent tabs and side chats, shows the worktree notice.
- **Claude Code chat**: in the read-only transcript viewer, the agent's mark, what gets attached and Continue in Void.
- **GitHub isn’t connected**: the same borderless notice under the reply whose push failed, with GitHub’s mark and
  Connect GitHub. It doesn't replace a working input. Once connected, it disappears and the agent's told
  “GitHub’s connected now. Try that again.”

A missing or disconnected folder and a team project without a checkout all show the same notice in place of
the board composer (12px from the bottom) or a shared session’s missing input. Its title is “Folder disconnected”. For a
known GitHub repository, the split primary button has the main action on the left and a down chevron on the right, whose menu
offers **Choose existing folder…** (E) to pick the checkout and **Clone to folder…** (C) to pick its parent folder. A checkout
of its repository already in the default project location (the folder of its name there, not one another project here has:
`found`, main/state.ts foundCheckout) makes the main action **Reconnect**, its detail “Found in ~/…/name.”; for a folder that's
gone, or a team's project not set up here, it's connected at once with no click (the user's call, Dec 31: "if the folder got
disconnected why wouldn't we automatically try the default location to connect it"), Reconnecting… from the first frame, then
the box; one disconnected on purpose (Disconnect folder) waits for the click. With none there, the detail is “Clone the
project or choose its folder.” and the main action **Clone** (into the default project location). With no repository, “Choose the project’s folder.” and **Choose folder…** reconnects
the project and its sessions. Hide the empty board's message prompt until setup is complete. No project and older projects
created without a folder keep their composer.

### Page — `.page`

Settings and Project settings fill the window. Back (14px arrow in `--muted`) is the sidebar's first row, under its
title bar, as a section's row is, 8 more under it before the sections (the user's call, Dec 19: "in settings shouldnt Back
be in the sidebar not the top bar?"). No ×: Back and Escape leave (the user's call, Dec 19: "there shouldnt be an x button
in settings"); the header above the content, empty, moves the window. The sidebar lists the sections below Back. The header stays visible as the content scrolls.
In Settings each section is a page of its own (the user's call, Dec 31: "each of these tabs should be its own thing. It
shouldn't just be one scrollable page"): the one picked in the sidebar shown alone, scrolling on its own, from its top the
first time, then where it was left (picked again while it's shown, its top); the others kept as they were, out of sight
(a provider's sign-in half typed, the plugins searched). Project settings, small, stays one page of all its sections
("this should obviously be a single page"), its sidebar following the one in view. The 2 between the sidebar's rows is no
gap to the pointer: each row's hit area reaches halfway across it, so the pointer's always on one or the next ("there
shouldn't be an empty gap where you can't click between these"); the room round a group, and under Back, stays theirs.
Back returns to an unsaved sign-in if one needs attention, never dimmed meanwhile, its tooltip saying why (“Save or
cancel first”). Escape steps back from a provider form
to the list before closing Settings, while Providers is the page shown.

### Braille cube — `VoidBraille`, `.void-braille`

The brand's Braille cube (`brand/void-logo/ascii`): the Void cube in Braille dots, turning as on a turntable (held as the
icon a moment, then a full turn about the vertical, its top staying on top, never bowing toward you or rolling, which made
it look to dive, and settling back, 3.2s a loop), drawn as round dots, each cell as bright as its gray, in the color
around it, as far as its dots reach; still, as the icon, for reduced motion. It rests on the dots: its middle on a dot's
middle and its top and bottom corners inside dots (3/4 and 1/4 down their rows), never on the lines between them, where
the slightest turn rounded them the other way and its tips popped on as it landed. Large, on the opening screen
(Loading, below) and in a browser tab whose page is on its way (Page loading): 5⅞ cells tall, its dots 3 apart, 63 by 75
(`assets/void-braille.json`). Small (`<VoidBraille small />`), where an agent's at work: 2⅜, its dots 1.5 apart, 13.5 by 16.5
(`assets/void-braille-small.json`). Both made by `make-spinner.mjs` there (`--size 2.5`, the small one; each drawn at the
most under the size asked for that sits on the dots). Drawn once, at the screen's density, as a strip of its frames, each on whole device
pixels, the color around it showing through its dots (a mask over `currentColor`), which the compositor moves past a window the cube's size a
frame at a time (a CSS animation in steps, `.void-braille-strip`): a busy page (a long chat drawn again as a reply streams) never holds a frame
back, and each comes on the screen's beat (the user's call, Dec 31: "the spinning icon looks somehow laggy"; a timer drew each frame on a
canvas till then). Lucide's `LoaderCircle` spins everywhere else.

### Waiting for a reply — `VoidBraille`

From the moment a message is sent until its reply ends, a chat ends with one activity line (`ActivityLine`): the small
spinning cube, 7px from what the reply is doing now, no timer (the user's call, Dec 22: “a simple way of shwoing the action
the ai is currently taking if anything on the bottom of the chat”). It's a row of its own at the end of the conversation,
after the plan and any messages waiting to be taken in, never beside or over anything. It says Thinking; while the reply
ends with a run of calls, which opens under it, what its call does (Tool activity); Compacting while a summary's awaited. Its
words change in place at most once a second, the new crossfading over the old in 400ms while the line's width glides
(`WordsIn`), its caret coming with a run to open; with reduced motion, at once. It stays through streaming text,
the pauses between calls and after prose, and goes only while the agent waits on the user, and when the reply ends: it fades
out where it was over 400ms (`--line-fade`), its cube gone at once (nothing's at work then; its room kept, so its words stay
where they are), then its row closes over 250ms, what's under it gliding up (the user's call,
Dec 22: “when it disappears can we make it fade out instead of abruptly vanishing”); out of sight or with reduced motion,
at once; stopped, at once too, from the frame Stop's pressed, no cube turning as it fades (the user's call, Dec 23: "when I
stop there's a loading symbol fuck that"); should the reply go on meanwhile, it's back at once. It's
the only cube in the chat: a call still running in a reply, or a message being sent, keeps its own icon. Small cubes all turn
by the page's clock, so one drawn again carries on its turn. Background work alone never shows it.

Only the input box and its own controls stay fixed. Status, requests, suggestions and messages scroll with the conversation.

### Scrolled up — `ScrollDown`, `.scroll-down`

A chat scrolled up from its end, or away from it by what's opened there (Space; a side chat, an agent's chat, a run's page and a
teammate's too: every chat that can be left away from its end has its way back), has a round button 8 over its input box (over
its messages' end where it has none), in the middle, on a whole pixel (an odd width's middle, rounded down: never half one in, which
blurs its mark at 1x): `ScrollDownIcon` 16 (An input box's marks) in `--text`, 28 across as Send is (`--control-round`), in the box's color
(`--input`) with a hairline (`--hairline`, 0.5) of `--edge-strong` round it, so it's seen on the chat's own color in dark too
(Mathew's call, Jan 2: "subtle outline that doesn't blend into bg so u can see it", "like .5px"; a 1px `--border` line till
then, as a file card's × still has), and `--shadow-sm`; pointed at, `--hover` over its color, so it stays solid. The box 8 under it keeps its `--border` line, as a file card's × does,
and a Notice in the box's place its hairline of `--edge`: each sits on its own fill or the box's, where its line shows, and the ↓
alone sits on the chat's words, where only a stronger one does. ⌘F's bar, menus and error popups float over them too but keep
their `--border` (Colors: what's placed in them sits on its whole pixel). Clicked, the chat's at its latest message at once, in the frame it's clicked, never a slow scroll (the user's call, Jan 1:
"when click on downarrow make it happen instantly not slow scroll"; smoothly till then), and the button fades out;
none at the chat's end or within 70 of it (the chat's own sense of being at its end, `useChatScroll`'s `atBottom`), so a reply
streaming in at the end never shows it. Gone back to, a chat left scrolled up has it in its first frame (where it's put back is
measured before it's drawn), never a frame or two after. It's over the messages, never the box, from a place with no height between them, so
nothing moves as it comes and goes (the user's call, Dec 31: "make it so the standard down arrow appears if you're scrolled up").
It fades in and out where it is, over 0.2s (Andrew's call, Jan 1: "smoothly fades in/out instead of abruptly
appearing/disappearing"; at once till then), at once with reduced motion, and as a chat opens or is come back to (it's there in its first frame, as above); faded out, it's hidden, out of reach.

### Running — `Running`, `RunningTab`

Running counts follow the plan. The chat's background agents and commands, and in the Main chat the PR bots reviewing the
pull requests its session opened, share a line ("2 background agents, 1 command and 1 PR bot running"). Clicking that line
opens the Background tab in the side column, those reviews listed under Running with the others. A task's agents aren't counted: each
tab shows its own at work (A task; the user's call, Dec 22: "remove '2 agents running'").
The line uses the Background tab's static `Layers` icon before the text, with no spinner or trailing icon, is a button as it's
pointed at (`.tool-call-button`, Tool activity), and disappears when its count reaches zero.

The Background tab (`Layers`; one to a column, from the New tab or that line): what's run beside the column's chat, its own
and its side chats' background agents and commands, and (the task's own chat's column) PR bots' reviews of its pull requests, in a column as a
chat's, laid out as a board is (the user's call, Dec 17: "do it the same way that tasks work with the same collapsible
styles"): all its kinds together, none special (the user's call, Dec 20: "i dont want bots to be special"), grouped by
time: Running (what still goes: background agents and
commands, and reviews, newest first), then Past (what's ended, the latest to end first), each a group (`.kanban-group`),
there with none in it too, each row's kind's icon saying what it is; its heading a row
(`FoldHeading`, 36 tall: its name at its left, 11 in, how many (`.kanban-count`, `--faint`, no
bubble), then its caret, as a board's heading has them (Caret), no icon ("just dropdown")), all of it folding or opening it, none in it too (nothing shows either
way: "even if its 0 items ... let u click/hover it"). Running starts open and Past starts folded, its count still
visible. Keep each as it was left across pages, tabs and tasks (As it was left). At each heading's right end, over its rows' states: its own
filter, as a board heading's + is, there while its heading's pointed at, gone at once with the pointer (Jan 2), and always while anything's picked in it (Andrew's call, Dec 29: "make Running and
Past styled the same as the headers on the board"; always there till then) (Dec 27: "both running and past should have a filter icon"), by type (the user's call, Dec 20: "add a filter on the top to filter by type"), a board's (Filter; Andrew's call, Dec 27: "put a filter
icon on the right", over a row of icons atop the groups till then): Agents (`Sparkles`, as their rows; "Background agents" till Dec 29, Andrew's call, with a "Type" heading over them), Commands (`SquareTerminal`) and
PR bots (their robot), any number on, their icons in its button; its group and its count show those alone, kept as it was left while the app's open. The robot is only ever by a PR bot's name or its review ("user should easily be able
to tell if its a swarm vs a bot ... ideally ... organization tells you"), never by a session's; a background agent has `Sparkles` instead, in
`--muted` as any icon, never the robot (Bot icon): a review's row is its PR bot's robot, its name, and the
commit by its short id alone (its subject, read as a task's name, not there). Its PR bot's Runs list it as the same row
(`runEntry`, drawn by the one `Row`), with words of their own and its verdict's icon beside its word (A PR bot), so a change to it here
is one there.
Under each, its rows (`.running-row`), as a board's are: 36 tall, touching, no outline, a name too long for its row cut
short with an ellipsis, its commit and when kept in line with the rows' under it (the user's call, Dec 19: "overflow issues
if bot title too long? check on this"), `--hover` behind one pointed at (its
::before, 1 in), `--selected` behind the one picked, the arrow over it and the hand over its Stop; each a level in
from its heading (the user's call, Dec 17: "these runs should be tabbed out"). Its kind's icon starts 12 past the
heading's name, as a board's rows do (Andrew's call, Dec 29; 22 till then); its state icon is at its right end, after its time and Stop (State icon: every status
rightmost, the user's call, Dec 24). Anything at work, an agent, a command or a review, shows the at-work dot a session's
row has (`ActivityDot`, Task row: flowing and breathing in step with every other), in an icon's room (the user's call,
Dec 22: "can we use the same pulsing loader for in-progress items that we use in the left sidebar"). Then an agent's or
command's is `CircleCheck` in `--added` or `CircleX` in `--removed`. An interruption uses `TriangleAlert` in `--warning`.
Put the status in the icon's tooltip and accessible name, not in the row's text. A review's icon shows its verdict: `Search`, 14; `SearchCheck` in `--added` once it
passed the commit, `SearchAlert` (its lens with a "!" in it) in `--warning` once it passed it with a warning (the user's call, Dec 31:
"make options for warning icon to pick from similar to other icons magnifying glass"; he picked it of eight, over a triangle in the lens
and the triangle alone, which is an interruption's), `SearchX` in `--removed` once it failed, an interruption's `TriangleAlert` where it couldn't be done (Error),
`SearchSlash` if canceled, for a newer commit or by you (its page says which: "Canceled due to a newer commit", "Canceled by you").
Next, the kind's icon with its tooltip (Background agent, `Sparkles`; Background command, `SquareTerminal`; PR bot,
its robot: Bot icon), then what the agent's for, the command's program name (`programOf`, `--font-mono`,
`--text-sm`), or the PR bot's name alone, its robot saying what it is (Andrew's call, Dec 29: "stop adding 'PR bot:'"). A review's commit (“Commit: ” and its short id) lines up at the right
before the time, as in a PR bot's Runs (the user's call, Dec 18). Show elapsed time (a stopwatch, “14s”) or when it
ended (“5m ago”), then Stop (`Square`, 12, a small icon button named by its tooltip) while a background agent, a
command or a review goes, here only (none on its page; a review's, Andrew's call, Dec 29; none for one a teammate's computer runs). A review
stopped is Canceled at once, however long it takes to end, and comments nothing; a newer commit is reviewed as ever. Stopped so, its agent's told nothing (it's the user's), and a branch's
agent waiting only on it reports to its Main agent as its turn's end would.
Nothing run at all, "Nothing has run yet" in its middle (Empty). A row
clicked opens its page in the tab's place (A run), under a bar of its own: ← Background (one button: Back's arrow,
`ArrowLeft`, 16, `--muted`, 6 before its word, not the tab's icon; the user's call, Dec 22:
"remoev the background icon ... and replace it with a back button"; no Back of its own beside it: they'd do the same) ›
its name (a review's, its PR bot's robot and name, words alone: the name itself a link was "too
confusing", the user's call, Dec 22), and at a review's bar's right **Jump to PR bot** (a crumb with `ArrowUpRight`, as Jump to session is on a PR
bot's page), which opens its PR bot's page on its Runs, that review's row flashing (Andrew's call, Dec 29; its arrow alone in a column under 360); none for one since deleted, nor on a review from before pull requests alone were reviewed. Clicked, the list again as it was left (scrolled, folded: As it was left), the row come back from ringed
there as a board's is (Rows gone to). A task's agents (Agent 1…) aren't
here: each is a session of its own, in its tab; nor is a background agent its reply waited on: it's a call in the chat,
whose line opens its page.

### Asks — `Asks`, `.asks`

An agent can offer choices (`ask_user_options`, one step per question), ask for a reply in the user's own words
(`ask_user_text`), request a secret (`ask_user_env_var`), connect a plugin (`connect_plugin`), start a session outside its own
(`start_session`), move one (`move_session`), archive one (`archive_agent`), add a schedule to one or take it off (`add_trigger`,
`remove_trigger`: Agents, whom its tools can change), or make or change one of its project's PR bots (`create_pr_bot`, `edit_pr_bot`). Void also asks for permission to run tools,
including background agents' tools. In Ask mode, all shell commands use the same Allow and Deny buttons.
All of what waits on the user is in one box at the chat's end: a chat's questions and requests for its words, the calls it
waits to have allowed, keys, plugins and a message its agent waits to send a teammate; one at a time, its questions first,
then what's to be allowed (the user's calls, Dec 22: "dont show all the questions at once, make it shown one after the other,
should have <n of N> to slide between them", "no horizontal slider to move between questions"). A box, as the chat's others
are (a hairline of `--edge`, no fill, `--radius-lg`: "it should look contained", "shouldnt have bg"), at most `--ask-width`
(520) wide, every kind alike, so it's as wide as one's gone to from another; over it, on nothing, 6 above it, the orange dot
and what the one shown waits for, in `--text` (Dec 23: "organdot then chat request row text looks faded it should looj like nromal text for this
type of thing"): Needs an answer (a question, a reply in the user's words), Needs your permission
(a tool to allow, a plugin, a session to start, move or archive, a schedule to add or remove, a PR bot to add or change, a message to send: Andrew's call, Dec 31; Permission, and Message permission, till then), Needs a key (a secret; Key needed till Dec 31) ("needs an answer should not be part
of that box but floating above it freely"). The dot is first, its left edge the box's and 8 before the words, on their lowercase
letters' middle (Andrew's latest call, Jan 1, shown both: "left"; his, Dec 31, "the user reads the text here left
to right, and its closer to the dots on the left sidebar"; after the words for a few hours, Mathew's; at the head's right end from Dec 24). In it, 14 in: what it's about (`--muted`, one line, cut short), only where nothing
around it says (a background agent's call, for example), then its question or line (`--text-lg`, not bold), then what answers
it. A question's options (a take-an-action question's too: "typically 1 item per row"), a row each, as wide as the box (4 from
its edge, 36 tall at least): its number (1, 2, 3…, `--text-sm`, `--muted`) on a round `--selected` circle, 20 across, in the
middle of the row's height, its left edge where the question's words start, 10 before the option's words, the digit in the
circle's very middle by its own height (its cap height, not its line's: `text-box: trim-both cap alphabetic`, so it sits neither
high nor low: the user's call, Dec 22, "spacing with number and number ring is a bit off"); its words (`--text-lg`), what it
means on a line of its own under them (`--text-md`, `--muted`); nothing at rest, `--hover` pointed at, and picked, the row
`--picked`, pointed at or not, and nothing else, no check, ring or box (the user's calls, Dec 22: "instead 1 2 3 4", "the 1 2 3
should have bg", "circular", "numbers should be valigned in their row", "just darken the row no checkmark too on selection"; the
numbers counted in CSS, never read as the answers' words). Pointed at, an option shows the arrow, its words too, which a drag
can still select: the text cursor only where words are typed, Something else's row (the user's call, Dec 23: "the cursor is
line editor thing" over options that can't be edited). A click only picks: nothing's sent till Select; clicked again, it's
unpicked. Of one answer, each picked takes the place of the one that was; of several, each is its own. The last row is
Something else…, its number the last, no field of its own: what's typed in it where an option's words are, in theirs (its
placeholder `--muted`). Going into it (a click anywhere on its row, its room and number too, or the keyboard) picks it, as
typing in it does (one answer: in place of the option picked); pressed again outside its words, or left with nothing in it,
it's unpicked, its words kept, as they are when another's picked. Its words wrap and grow up to 160px. Shift+Enter adds a line;
Enter gives what's picked. The keys, while the box is in sight and the focus is in no field, menu or dialog (pressed in the
input box, they're its): a number picks the option in that place, the one after them Something else, and pressed again unpicks
it; Enter gives what's picked (Select), never a Skip or a call to allow. A secret has its hidden field and access choices
(below). A free reply uses `ReplyField`, with Enter to send: a field on `--bg`, its edge a hairline. The context and prompt are
selectable so the user can copy instructions, URLs or commands. A plugin tool shows its input as given (Code). A message to send
shows its line (Messages between sessions) and its words opened under it. Its last row, on the box's own background, 14 in:
with more than one thing waiting, "‹ 1 of 3 ›" at its left (`ChevronLeft` and `ChevronRight`, 14, small icon buttons, the first
one's mark where the box's words and numbers start), going to the one before or after it, past the last the first; what answers
the one shown at its right, the main one last, filled; the rest words alone in `--muted`, every one alike, no outline, filled
only pointed at (the user's calls, Dec 22: "the <n of N> should go in last row, skip/select on right in that row", "forget your
square gray bulky" buttons; Dec 23: "this skip button should be less prominent bro consisntent"; Dec 26, over a day with them
at the left, the main one first: "revoke nonstandard ui changes", the main one last at the right as a Mac's dialogs have it).
A row's all it is (a question
answered in words alone, nothing else asked with it: no "‹ 1 of 3 ›"), its button's at that row's right, at its last line, and
the box has no last row (Dec 23: "if its a 1 row thing skip/submit button should go at the riht of the row in that case, not a
new row"). No control in it is ever off or dimmed: one with nothing to do yet does nothing (Save with no key takes you to its
field). A question's one button says Skip till something's picked, then Select (never Done or Next): Select shows the next
question neither answered nor skipped, going round to the first, and with none left sends all that's answered, naming those
skipped; Skip passes over the one shown. A secret offers Skip and Save (or Share). Tool permissions offer Deny, Always allow
(when available for a plugin) and Allow; a plugin, Skip and Connect (or Add); what's outside its own session, Skip, then Start, Move, Archive,
Add or Remove; a new PR bot, Skip and Add; a change to one, Skip and Save; a message to send, Reject and Approve.
What waits on the user outlasts a quit, an update's restart and a crash, as it was (Mathew's call, Jan 1: "if something has an
orange dot meaning there is a question asked of the user, it should NEVER be interruptable ... restarting or "interrupting" the
program should leave it as-is asking for user input"): saved with its reply's draft as it's asked (`main/replyDrafts.ts`), then
with its chat (`Thread.asking`), and asked again as Void starts (`main/keptAsks.ts`): its box, its orange dot, its plan, its
Stop and its input box's “⌘↩ adds to queue” as they were, never Interrupted or Resume, never counted as at work (not resumed by
itself, nor keeping the computer awake). Answered, the reply that asked goes
on, the same reply, as if no quit had come: the agent's own program went with the quit, so each call that asked runs again in
Void with its answer, its result where it was, and a coding agent, whose record the quit lost, is told what each came to
([docs/README_api.md](README_api.md)); an agent's own call to allow (an ACP agent's, Codex's), which only its program could run,
ends saying it didn't, its agent's told so, and its call made again is allowed without asking. It goes on once all it asked is
answered, but a question's call ends with its answer as it's given, as a live reply's does, nothing else making its result; a
call not allowed ends Denied; a message not allowed, Declined (put away by one the user sent instead, Not sent): a Stop leaves
each as it ended, and none is asked again after another quit. One allowed, or a
key given, runs as its reply goes on: till then its line waits with the rest, never reads as running. What's sent meanwhile (the
user's, another chat's, an agent's report or message) waits in its queue for it, kept with the chat, as it would have for the
reply that asked (a question put away by a message sent with Enter, as ever, nothing drawn cut for it; with no more asked, the
message goes on with it), and its Send now, or Stop with some queued, puts all it asked away, each call still asking Stopped, and
has what's sent now answered next, the rest at that turn's end, as it would have cut that reply, at work throughout. Its
Stop (its own, its parent's, signing out, an archive, a reset or an edit) puts what it asked away, as it would have that reply's.
Any other call the reply had under way as Void closed ends cut off, opening to Stopped (Interrupted).
An agent's tool never just refuses what the user could allow: it asks, and fails only if they say no or it can't be done (the
user's call, Dec 22). A file outside the chat's worktree (read, written, edited, searched, shown, or opened
in a browser tab), or a folder listed there (glob: its pattern's start, `../notes` of `../notes/*.md`, which is all it lists; it
follows no link, and a pattern whose start it can't be sure of, `..*` or `u\p/\..`, is an error, never a look), is never
refused: it asks, its line what's done, the file's path and ", outside this worktree" (`.asks-outside`), on one line, the
path cut short where there isn't room and whole in a tooltip while it is (the user's call, Dec 22): its start gives way
with an ellipsis, so its folder's end, what says where the file goes, stays beside its file's name ("…/Library/LaunchAgents/
com.apple.plist"); never all of the folder: `--path-least` of it stays (all of a shorter one), and past that the file's name
gives way too, at its end. The path is the file's as it is on disk, each link in it followed (a link in the worktree to a
file outside it is outside; links in a loop, or more than the system follows, an error), and that file is the one used.
Nothing on another computer is looked at before the user's asked (Windows' `\\server\share`, which would be sent their login;
`/net/<host>`): a path that goes there, or a link to one, is asked of as it's given; but a worktree that's on one has its
links followed there as any worktree's are, looked at from the share's own path (`/net/<host>`, `\\server\share`), never the
computer's way to it (`/net`), which a link's path to the share goes through unlooked at; one reached through a link onto a
share (`~/code`) too, and one whose path as it is is another's words (a Mac's `/home/<name>`, which is
`/System/Volumes/Data/home/<name>`): a file in the worktree by its words is followed from the worktree as it is, and the
share its words name is its own too (a link there by the worktree's path is followed on). A path is on a share whatever the
case of its letters, as the Mac's disk reads them (U+017F is "s", the Kelvin sign "k", its ligatures U+FB05 and U+FB06
"st"); but a share's name is its by ASCII's letters: another letter (the Kelvin sign for "K") makes it another computer's.
One whose way can't be found (no access, links in a loop) is asked of as it's given too, then fails, whatever the answer:
nothing on disk is told of before the user's asked.
Bidirectional controls in it (U+202E and its kind, which turn the words after them around) show as what they are,
`\u{202E}`, on its card, in its tooltip and in its notification.
Answered, one goes at once, and the one after it shows (answered from within the box, it has the focus, for its keys); those
not shown are kept as they were left, what's picked and typed. A question for the user's own words (`ask_user_text`) is asked
as any question is, one with no options to pick (the user's calls, Dec 23: "it should look like the other question asking",
"Not say waiting for your response because it already has orange dot"): its question, one field to answer in, "Enter your
response" (no number before it), Skip till something's typed, then Send; Enter sends too. Either tool asks only questions,
each whole and ending with a question mark, never a command or a label ("all things should be questions when it uses that
tool"): one that doesn't is refused, its agent told to ask it as a question. Its call returns the answer as a choice
question's does, and the reply continues with it (Dec 20: "a reply box so theres a distinction between replying to that tool
and replying in the main chat"). The input box doesn't answer it: what's sent there is a steer, which skips it, as it does a
choice question, its agent told it was skipped and that their message comes next. An earlier version's, which ended its reply,
has no field: the input box answers it. The box sits at the chat's end, under the plan, and scrolls with it. It's as wide as
what's in it needs, `--ask-width` at most, as the answered box and the plan's are (Dec 23: "question boxes should have a max
width"), at least 280 with a field to type in, each of its pages in the one place so it's as wide as its widest.

What was answered (`Answered`, `.answered`) stays where it was asked, in its call's place, among its reply's words, never among
its steps, from the frame its step goes (as its call will return it, before that's back): never the user's bubble, as it isn't
a message of theirs (it goes back to the agent as its question's answer, never as their words: the user's call, Dec 22, "we
want to make this into a special looking component not a user message"). A box alone under the question it answers, no word
over it (the user's call, Dec 23: "dont say Answered above the thing jst have the block under it"): a hairline of `--edge`,
`--radius-lg`, no fill, as wide as its words need, `--ask-width` at most and never past the reply's column ("it should also have
a mxwidth"), 10 by 12 in, its words where the reply's are, its edge out past them ("looks like its tabbed out a little it
shouldnt be"); in it, each question in `--muted` and its answer under it in `--text`, 10 between one and the next, nothing bold
("user messages should never have bold in them"), all of it selectable. A text prompt appears once, on the waiting card, then over its
answer (an earlier version's, above the user's next message; never above a steer, sent before its reply ended asking). One
asked while the user's steers wait isn't asked at all (nothing shown, no notification): its agent's told they wrote without
seeing it and that their words come next, to answer, then ask again if it still needs to.
Sending a regular message skips the choice and text questions, message drafts and proposals (a plugin, and
whatever's outside its own session) waiting in that chat once the message is saved or queued. It never approves a tool,
installs a plugin, or changes a session, its schedule or a PR bot.
Skipping the whole batch completes the call and leaves no question in the conversation.
Other calls keep their lines. A failed call has a yellow `TriangleAlert` after its words (13px, `--warning`, “Tool failed”),
never an icon before them. Its title and expanded error use the usual `--muted` text. Skipped secrets, denied calls and calls a
Stop ended open to “Skipped”, “Denied” or “Stopped” (`shared/saidNo.ts`). The agent gets the full explanation.

A question with two options is drawn as any other: a numbered row each, not buttons side by side, Something else… the last row
(the user's call, Dec 22: "forget your square gray bulky shit for every buttons especially in checklist/questions"). A click
picks one, and Select gives it, Skip till one's picked. Enter in Something else gives what's typed, and nothing while it's blank.
Keyboard focus on a row uses the accent outline, inside the row's edge.

A question stops the work till the user sees it, and they have other chats. So agents are told to decide small things
themselves, to do first what doesn't depend on the answer, and (in each tool that waits: `ask_user_options`, `ask_user_text`,
`ask_user_env_var`) to explain the situation before calling it (the user's words, Dec 24).

The key prompt uses a password field. For eligible credentials, a segmented control below the field offers
**Local** (`UserRound`) and **Shared** (`UsersRound`). Hover or focus the shared option for the team name.
The agent suggests a choice and defaults to Local when unsure. The user can change it before saving.
Sharing requires activating **Share**. **Skip** saves nothing. Without sharing, omit the control and save locally.

A plugin proposal shows the registry's logo and title (“Connect Linear?”), the kind of plugin and its full registry name
(`--text-sm`, `--muted`), then the agent's reason (`--text-md`). Web plugins offer **Connect** and **Skip**. A new local
package offers **+ Add** and **Skip**, with confirmation of its command before it runs. Both use the Plugins setup flow.
Keys stay in the setup dialog, never in the chat. The card waits through sign-in. Cancel or failure leaves it open to
retry or skip. Once connected, even from elsewhere, the card closes without a second prompt. The agent can use the plugin
in that reply (`use_plugin`); a tool that needs permission still shows its actual action and input before it can run.

A plugin's tools go to the AI with every request only while they're short (4,000 characters in all). With more, its prompt
only names the plugin, and it looks its tools up as it needs them (`use_plugin`): all of them, or a line about each where
that's over 30,000 characters, then what one takes (`main/plugins/listing.ts`; the user's call, Dec 24: every plugin's tools
were two thirds of what a chat started with, and few chats used one).

What an agent would do outside its own session and those under it, or to a PR bot (`ProposalStep`; Agents), is laid out as a plugin's:
its icon (16, `--muted`: `SessionIcon`, a move's too (Andrew's call, Dec 31; `Merge` till then), the repeat (`ScheduleIcon`) for a schedule, `Archive`, or the robot) and question, by name
(“Start new session “CI watch”?”, or under another, “Start new session “CI watch” under “Fix totals”?”; “Move “Fix login” under “Plan the work”?”, “Make “Fix
login” its own session?”; “Add a schedule to “Fix totals”?”, “Remove a schedule from “Fix totals”?”; “Archive “Fix totals”?”; “Add the
PR bot “Docs”?”, “Change the PR bot “Code quality”?”), then what the question doesn't say, if anything (`--text-sm`, `--muted`: a
new session's schedule by its repeat (14), “Starts now, then every day at 9:00 AM”; what goes with one moved or
archived, and that it can be restored; when a schedule runs; a PR bot's “Renamed “Docs” · Reviews PRs into main · Shared with your
team”, only what changes, then always whose it is), the agent's reason (`--text-md`), and the words it'd have, whole (Code, 240 tall at
most, then it scrolls): a new session's first message as it'll be sent, a schedule's own, a PR bot's instructions. **Skip**, then what
does it, the main one last, as every ask's; no default submit, so only a click does anything. Started, a session's its user's, its
first message theirs, and its reply starts. Sending a message skips one waiting, as it does a plugin's.

The call's line says how it went, asked or not (`proposalLines.ts`): “Started “CI watch””, “Moved “Fix login” under “Plan the work””,
“Added a schedule: every day at 9:00 AM” (“to “Fix totals”” where it isn't its own), “Archived “Fix totals””, “Changed the PR bot “Code
quality””; under way, “Starting …”; skipped, “Skipped “CI watch””, “Skipped moving “Fix login””. One from Dec 26 to 31, when a session
could run on pull requests, says so by its own input or what it gave back, “Added a pull request trigger: PRs into main” (UI review,
Jan 1: “Added a schedule” for it till then): its words alone, as nothing's run or kept of it.

A question an earlier version's reply ended on (`waitingAsk`) is one to answer as any is, its answer sent as a message; till Dec 28 its
box had only the question, nothing to answer in (the user: "this image attached looks absolutely horrible").

### Empty — `EmptyState`, `.empty`

Nothing to show in a pane: `<EmptyState>` (`ui/EmptyState.tsx`): one line in `--muted` in the pane's middle, and under
it, 12 down, the one button that would fill it, if there is one. An empty browser tab offers the previews its chat linked
instead, if there are any (A preview). A project's page, and a board with no session on it and no PR bot (`BoardWelcome`): in
its middle, over its box, Void's logo, 72 wide (`--logo`; as tall as its cube is for that, 83, on whole pixels), and 12 under it “What should we work
on?” (`--text-2xl` 500), nothing more, the box under them saying what to do in it (Andrew's call, Dec 29, a welcome there;
Mathew's, Dec 31: "should say What should we work on?", "the logo ... should be the standard logo", not the one-color line glyph
that followed the words). Its column, and the box at its bottom (a project's page's in its middle, with them: A project's
page), 520 wide at most (`--empty-board-width`, `.kanban.blank`), not a board's 760 (a project's page's always): there are no rows to be as wide as, and at 760 the box was far wider than the question (Mathew's call, Jan 1:
"the chat bar is way wider than everything else and it look bad"); its PR bots heading, if there is one, starts where the box
does. The logo is its cube as voideditor.com has had it from the start (Feb 2025, `logo_cube_noshadow.png`,
whose picture the site's header has), cut to the cube and drawn at twice its size (`assets/void-cube.webp`; Mathew's call, Jan 1:
"the logo looks like the temu void logo - use the one on the site should be like the legacy version on the website ~ year ago",
"the logo should be bigger"; the app icon's small drawing, 40 square, from Dec 31 till then). On dark, where its top face is
the page's color and its outline too faint to hold it, its brand's own for dark: the same cube outlined, its faces lifted
(`brand/void-logo/master/png/void-dark-2048.png`, cut to the cube the same way: `assets/void-cube-dark.webp`; Logo). Both are
read as the app loads, so the theme's is whole in the first frame it's in; not on a board whose folder's disconnected, with no
box to start one in (a project's page has it all the same, over the notice: A project's page). Behind it, and behind every board, the page's
own background alone (Andrew's call, Jan 1: "mathew added some bg patters. pls remove them for now"; a dotted pattern for a day,
`VoidArrival`, from #1159). Nothing in a list inside a page (Settings' archived sidebar items,
the board's tasks, plugins found): `.empty`, the line alone in its first row's place, as that row is: one of the list's own
rows (its class, so as tall and as far in), its words where that row's words are (a heading's at its left, 8 in; past a
plugin's logo, a pull request's icon), in `--muted`, nothing about it pointed at, and nothing of the row's look (a card's
outline, a background, a disabled entry's fading): it's never drawn as one of what it says there's none of; what's over
the list (its header, its filters) stays. A menu's group with nothing in it (Changes' No pull requests, No changed files)
the same, in its first entry's place (a menu's `empty` entry, `.menu-item.empty`), never a disabled entry. A setting's (no
provider, no team) is a setting's row. The jitter sweeps check every one they come to, on each screen and in each menu.

### Error popup — `ErrorPopups`, `showError`, `showErrorTill`, `useErrorPopup` (`ui/ErrorPopups.tsx`)

One stays till it’s closed (`showError`), till what failed is over (`showErrorTill`, which gives back what closes it), or while an
error stands (`useErrorPopup`).

Errors appear 8 below the two bars and 16 from the window's right edge, above dialogs too. With a browser page beside
the chat, they sit 16 to the left of that page so the error and the live page both stay clickable.
A menu's card (`--input`, a `--border` line, `--radius-md`,
`--shadow-md`), 320 wide: ⚠ (`CircleAlert`, 14, `--danger`), then what failed (`--text-md` 500, "Couldn’t …"), and why
under it (`--text-sm` in `--muted`; past 8 lines it scrolls); both can be selected and copied, as a dialog's words can; its
words that say where in Settings a link there (Link, Lit: "Sign in again in Settings › Providers.", the agent's Sign in,
focused; "Add a provider in Settings…", the providers' list, open), the popup kept, for Retry once that's done; Retry (a small button, 8 under them)
where trying again can help, or what else fixes it, a small button each, the main one last, filled (One that can't review); × (a small icon button) at its top right. It slides in from the right (0.15s); dragged, it
stays put: it's never swiped away, and a drag over its words selects them. Closed, it fades (0.1s) and never takes the
pointer as it goes: a click or a folder dropped where it was reaches what's under it at once. It stays till it's closed, retried, or what
failed is gone (its view closed, the error cleared); closed, it's back
only when it fails again (what's polled stops polling while it fails); the same error again doesn't stack; past three, the oldest go; the newest on top, 8 apart. `showError(title, error)` for something
just done that failed; `useErrorPopup(error, title, retry)` for one that stands (a load, a send). A reply that failed has
none: its chat says why, Interrupted.

Why a command Void ran failed (git, gh, any) is what the program said, without its "fatal: ", hints and warnings; having said nothing, what
became of it ("git fetch timed out after 20 s.", "git isn’t installed, or Void can’t find it."). Never the command itself (Andrew's
call, Jan 1). Said so for all of them in one place (`ExecError`, `main/children.ts`), so nothing that shows an error cleans it up.

### Block — `.block`

Content set apart in the page (a tool call, a todo list, a pull request's comment, what a PR bot found): outlined,
`--radius-md`; a head 28 tall with its icon (14) and words in `--muted` (`.block-head`, on `--bubble`, `--text-sm`, a line
under it where a body follows), then its body (`.block-body`, 8 by 10 in).

## Layouts

- **The window**: the sidebar at the left; the chat, with its bar; the panes beside and under it, each with its bar. The
  bars line up across the window.
- **The sidebar**: at its top, at its right end, Back and Forward (Back and forward); under them, the team picked (its
  letter on a square in `--text`, then its name; its menu: the teams, Invite people…) and New (`Plus`, the user's call, Dec
  17: "just + New"; its name 6 past the icon's box, as Settings' is, "too much space between + and New"; ⌘N, shown on hover at
  its right: the page of the project shown (A project's page; from its board too), else the first's, else, with no projects
  yet, every project's board (All projects, as the app opens then too), its box ready to type in). Then, 16 under New's background (the user's call, Dec 31: "slightly more gap
  here between new and all projects"; 12 till then), **All projects**, a line as a project's is (the user's call, Dec 24: "style it like a normal project line"; it was a heading,
  Projects): the same name size and color, row height, and hover and selection backgrounds, with no arrow, as nothing opens
  out under it. The + appears on hover and stays while its menu is open. Use it to add an existing GitHub repository or
  folder, or create a new one.
  Each session in All projects shows its project name in `--text-sm` and `--faint`, in a column after its title and line counts (Task row).
  Its composer initially targets the last project written to, or the first available project.
  All projects and No project use the same project picker beside the worktree picker. Project names use
  the standard menu text size and color. The picker includes No project, New project and suggested
  repositories. Choosing a project opens its page, or from a board (All projects' too) its board, the box where it was, with the
  draft and attachments, even when choosing the default project; adding or creating one, its page (A project's page). Choosing
  a worktree keeps the current page.
  All projects and its + button scroll with the project rows. The team switcher, New and Settings stay in place.
  The sidebar lists the current team's projects. GitHub repositories are shared live across the team
  (`main/teamProjects.ts`). Local folders appear only on this computer in the teams they were added to.
  Project names line up with All projects and use regular `--text-sm` in `--muted`, as it does. Click a name to open the
  project's page (A project's page). Only the arrow toggles the session list; pointed at, it brightens on a button's background, `--selected` (a session's arrow too, on
  the board as well: Andrew's call, Dec 26, "same for the dropdown caret thing"), its row's fill as when its row's pointed at,
  nothing else changing (the user's call, Dec 24: "hovering down arrow shouldnt change the default behavior should treat it
  a if you're hoveing over the row it lives on"; a turn's Modified N files row's arrow alike; from Dec 23 its row had no fill
  meanwhile). Double-click to rename in place and drag to reorder. A name typed in
  place, anywhere, opens where it showed, from its start, never scrolled on to its end (the user's call, Dec 20); a chat
  opening meanwhile (its row double-clicked) leaves it the focus.
  A shared repository's name applies to this team alone.
  On hover, ⋯ then + at the row’s right. The + (New session) opens this project’s page (from its board too) and focuses the
  Session description, keeping its draft. On the project's own page or board it keeps the chosen worktree and attachments too.
  The right-click and ⋯ menus offer New session (N), New PR bot (P; a repository's), Rename (R), Project settings (S)
  and Delete project… (except for No project). New session focuses the composer, and keeps
  its draft and expansion state. New PR bot opens its onboarding over the page shown (A PR bot). Project settings opens
  Settings on Team, the project's row in its list in the page's middle, ringed (Lit), which opens its settings (Mathew's
  call, Dec 31, of their opening at once, alone, that day: "this is bad it should do what it did before with shwing the
  outline on the project in settings or whatever"); the board's ⋯ too. Delete project… opens them alone, at their end, where
  Delete project is, its question (Deletion requires confirmation) already open over them, as a … says; cancelled, there.
  A team repository that hasn't been set up here shows the team's sessions and the Folder disconnected notice.
  **No project** has a repository in the app's folder and holds unfiled sessions. It stays in the composer picker.
  Hide its sidebar row when you have no unarchived sessions there. On startup open the first visible project,
  or All projects when none are visible.
  Right after a project's name, its arrow (`ExpandButton`: Caret; very small, in a box 14 square, 2 after the words, all it
  clicks; pointed at, that box's background, its arrow as dark as it was: the user's calls, Dec 31, of a 20 by 24 box lit 16
  square: "extra hover space ... beyond what the background indicates", "closer to the text"; Dec 17; Dec 28; the icon centered
  in it; its box from where the name's words end, never over them) points down
  while the list is open. The sidebar lists all your sessions, including those on your other computers, in
  board order: newest written to first (the user's call, Dec 21). Teammates’ sessions stay on the board. Archived sessions
  are in Settings. Over the sessions, the project's PR bots (the user's calls, Dec 31: "all pr bots listed above al sessions for
  now", for "the page we current have for each bot"): all of them, the team's too, in its board's order, each a row as a
  session's (32 tall, its background 30), its robot (Bot icon: 14, `--muted`) where a session's title starts, then its name 8
  after it, as on its board row (so it reads as a session's peer, not as an agent under one). Clicked, its page (A PR bot), as its
  board row opens it, on Instructions; picked out while that's shown (its project folded, the project instead). Pointed at, its ⋯
  at its end, as right-clicked: View on board (V) first, as a session's menu has (its board, PR bots opened out there, its row
  gone to), then its board row's menu: Rename (R; in place, as a double-click does, the field short of the ⋯'s room, as a
  session's is) and Delete… (D). Right after its name, which
  pull requests it reviews, its mark as on its board row (Triggers). No rows for its reviews at work, and it doesn't drag. They
  fold with the sessions, under their
  project's arrow; a project with none looks as it did. They're in the app's state with its sessions, there from the first frame
  with them: nothing moves as they come. With none, nothing shows under it and nothing says so (the user's call, Dec 20: "just dont say these
  things"). Its group's tag or status symbol (Group tag) sits to the left of the title, a button (with none, the blank tag
  while it's pointed at), its menu the group picker, lined up with its left edge (the user's call, Dec 26: "tag goes to left of
  title in projectboard/sidebar").
  With groups off, no space for it: a title starts where its project's name does (Task row). A clipped title stays faded on hover, without a tooltip.
  Right after a session's title, as on its board row, its schedule's mark (Triggers; a PR bot's, which pull requests it
  reviews), then its arrow, a long title cut short before them (the user's call, Jan 1: "the repeats/pr indicator thing isn't
  showing for some reason in left sidebar, make it").
  At its right, the board’s line counts (Line counts), whole; right-align the See history button. Omit either when
  absent. The rightmost slot shows ⋯ on hover or while the menu is open, never just for being the session shown (the
  user's call, Dec 22: "only do it on hover like everyting else"; Mathew's, Dec 20, had it there); while the ⋯ is hidden,
  its dot (`RowState`) or opening spinner is where it goes (the user's calls, Dec 23: the dot "at the row's rightmost side";
  Dec 26: "status dots always go on the right side"). The
  title, counts and history stay
  in place. Every dot at work flows in step across all projects, including dots that appear later. Respect reduced motion.
  Under each of your chats, the agents under it, each a row a level in for each level down, at any depth (22 in for each; the user's calls, Dec 22: "the tab
  sessions appear in the left side bar under the thing that controls them. And can be collapsed"; Dec 24: "should allow
  nesting infinitely deep, not just shallow"), in their bar's order, each a session's row in all (Dec 24: agents "should
  basiclly be treated as swarm manager"): its group's tag right before its title (Dec 24: "all agent should get a tag to
  their immediate left of the text just like at root level"), its own state's dot at its end (each its own, never merged:
  Task row), its own line counts and history, the same ⋯ menu (Dec 24: "same ... menu for
  agents"); clicked, its own page, its own tab first, the agents directly under it after it (Tabs); picked out while its
  page is shown, on any of that page's tabs; dragged, it moves (Moving sessions). A chat with agents under it has an arrow right after its name, as a
  project has, no room kept after it: clicked, they're folded away under it, or shown again; open unless folded, kept as
  it's left on this computer, the board's own apart (`foldedSessions.ts`). Folded, its row is picked out for any page under it shown.
  Both local and remote sidebar menus start with View on board (`ArrowUpRight`, V). It opens the project board,
  clears what's in the row's way there (a session it's under folded there too), scrolls to it and flashes it blue (Rows gone
  to; an agent's, its own, under its session's). Then a local chat's menu is its board row's (Task row): Mark as read or
  unread, Open in, Copy worktree, Rename, Group ›, Schedule, Triggers, Archive and Delete… (an agent's, it and the agents under it). A remote session also offers
  Open pull request (P) when available.
  All projects offers the same remote actions as the sidebar. On a project board, show Open pull request
  when available. Otherwise show the disabled note “This is someone else's session” (`UsersRound`) for a teammate,
  or View on board for your own session on another device. Clicking a row opens the session. Double-click a local session's
  name to rename it in place and press Enter to save. Show ten at a time, with See more (in `--muted`, where a title
  starts) for ten more. An open list marks your active session with `--selected` and scrolls to show it (a bot's page, its bot's
  row). If the list is closed or your session isn't listed (archived), mark the project instead.
  Opening or messaging a teammate’s session leaves nothing selected in the sidebar and doesn't expand the project.
  Opening your session from a board or sending a message in it expands its project (`openProjects.ts`). Incoming replies leave
  the list as the user left it. Which projects are open is kept across restarts. At the bottom, Settings. Plugins is in Settings.
- **A pane**: its bar, then its content inset 16, or a list inset 6 so its words line up with the bar's title.
- **Nothing in a pane**: `EmptyState`, in its middle.
- **A project's page** (`Kanban`'s `BoardHome`; Mathew's call, Jan 2: "this is for when u click on a project's row in the left
  sidebar or new session or anything else that links to this: ... i want to just do a plain logo+What should we get started
  with (not that but whatever i said) or somethingl ike that, and the chatbar, nothing fucking else, no session list no pr
  bots"): under its title bar (its name, then its ⋯ alone: Project settings, Just me; no filter), Void's cube and “What should
  we work on?” (`BoardWelcome`, Empty), and 24 under them the box, 520 wide (`.kanban.blank`), its + and pickers, nothing else:
  none of its board, no find, no Continue in Void (its board's). The two together in the middle of the page under its title
  bar, not at its foot as a session's box and a board's are (Mathew's call, Dec 31: "centered inputbox and title"), as much
  room over the cube as under the box's pickers with nothing in the box and its pickers on one line (`useHomeRoom`: the box's
  height less what its draft adds, and its pickers' lines past the first), the same on every project's page, wherever it's come
  to from and whatever's in the box then: a draft, typed there, brought in it or kept in it as
  the app opens, grows the box down into the room under it, nothing over it moving, the page no different from one visit to the
  next. Once that room's gone, the box pushes the cube up under the title bar, what's past its edge fading out over as much of it
  as there is, 24 at most, as a scrolled list's top does, none while it all fits (Nothing under a fade): the page never pushes the box's controls out of the window, at its least height with its words at
  their most (240) too; a box taller than the window by itself (many files' rows besides) is, as on a board or a session's page. Its pickers' menus open where there's room, under them here (over them at a board's foot), as they
  always have; its + menu over the box. Right-clicked anywhere on it but its title bar and its box, the board's menu (New ›,
  Project settings, Just me). Its folder to be set up, the cube and the question over its notice (Clone, Reconnect) in the
  box's place and as wide, so nothing moves as it's set up and the question's to be answered there. Every way to a project
  lands there: its row in the sidebar, the sidebar's New session (the row's +, its ⋯) and ⌘N, from its board too (the box as it
  was), a session's crumb and its ⌘W, Back to it, a project just made or added, the app's first page. Its board (below) is View
  on board's alone (a session's row's menu, a PR bot's in the sidebar), the row asked for flashing there, and it stays its board
  as its box's worktree is picked or a session whose folder the box is set on is archived; Back to it from a session opened on
  it, the board, that row lit. On the board, its own + (Sessions') and New › Session light the box at its foot, as they did
  (Andrew's call, Dec 27), the board staying. This replaces its two tabs of Dec 31 and Jan 1 (Mathew's calls: New session,
  which it opened on, and Sessions, its board), and reverses Andrew's call that a project's row opens its board (Dec 9: "a row
  each that opens its Kanban"). The checks see the board where the page would be (`VOID_PROJECT_PAGE=board`: main.ts,
  e2e/run.js), as they were written for; e2e/project-page.js checks the page itself, and the boards' jitter sweep has it too.
- **The board** (`Kanban`): a project's PR bots and sessions over its box in the main area, which View on board opens (A
  project's page); All projects', every project's, which the sidebar's All projects opens. Its
  title bar (`.page-title`) has the same height as a task’s, and its line under it, as every page's (the user's call, Dec 21:
  rows scrolling under a bar with no line looked cut off by it). Its name
  (All projects': "All projects", `--text-md` 500) where a task's title bar has its project's, as big; clicked (the text cursor over
  it), typed in place, as a session's title is (the user's call, Dec 23: "click on projectname ... should let me rename it");
  pointed at, a crumb's box and `--hover`, as its name has as a session page's crumb, its words where they were (the user's
  call, Dec 24: "the projectname in the breadcrumbs should have the standard bg hover same as the projectname does");
  a project's row in the sidebar, double-clicked, too. The ⋯ sits at the right of the title bar, 6px from the edge.
  Both ⋯ and right-click offer Project settings
  (Settings on All projects) and Just me where tasks can be created. Right-click also offers New on local boards.
  PR bots' and sessions' rows keep their own menus. With nothing on it, nothing is written on it (the user's call, Dec 20). Under it,
  scrolled, a column at most 760 wide in the middle (`--bar-width`, its box's: the user's call, Dec 20, of the redesign's
  board, its rows' places "look way better"; 1100 till then; 32 in at least, as a chat's: Dec 19, "the bar for
  projectboard looks different location from agent slightly fix"; 520 with nothing on it yet: Empty), its sections from the top, each with a heading as wide as its rows and 36px tall. The heading,
  pointed at, has a row's fill, its caret no background of its own (Caret). No room between sections, nor between a heading
  and its rows: headings and rows all 36 tall, touching, every line as far from the next (the user's call, Dec 17). Nothing of a heading's out in the
  column's margin: its name at its left, 11 in, its count after it, as a project's in the sidebar, then its caret (Caret), no icon (the user's
  call, Dec 17). All of it folds or opens its section (`FoldHeading`: Caret; Dec 27),
  each board's its own, kept on this computer as it's left, a restart too, as folded sessions are
  (`useFoldedSections`; the user's call, Dec 27: "why does the expansion/compression state of the items on the board not save"). At its right end, over its rows' ⋯ (`.heading-tools`): a + that adds to it. The board's one filter, in its title bar, keeps what every section shows (Filter).
  Its sections are whose the work is, not what state it's in (the user's spec, Dec 24), three of them (the user's call, Dec 26:
  "so just pr bots, my sessions, team sessions"):
  - **PR bots**: its projects' (PR bots), a row each (`.review-row`), in the order they were made: its robot (Bot icon) where a
    session's title starts, then its name, 8 after it (the user's call, Dec 27: "tabbed out as if they were part of the text, not part
    of the area to the left"; renamed there as a session's is), then its trigger's
    icon, a pull request's (`TriggerButton`, `GitPullRequest`, no tooltip, Which pull requests to a screen reader: Triggers; Andrew's call, Dec 27, "insted of writing which prs the bot is triggerd by, just add a trigger
    icon like eveywhere else"), its menu which pull requests (`PrRuleMenu`), changed there (one with nothing to check by yet too: every new one starts on every pull request but drafts; Andrew's call, Dec 29, over "Not set up yet"), and on All projects its
    project's name where a session's is; no owner, and where a session's status is, only ⚠, while it can't review (One that can't review). Its ⋯ where a session's is, and right-click: Rename (R),
    Delete… (D; asked first, its instructions and what it learned going with it, a team's "for the whole team"). Clicked, its
    page (A PR bot). The board's filter leaves its rows all: they aren't sessions (Filter).
  - **Sessions**: yours, those with a schedule among them, its icon after their name (Triggers), a row each, the agents under it in rows under that, a level in for each level down (Task row), the rows slightly in from their heading, 12, as every section's are (Andrew's call, Dec 28: "rows on projectboard should be tabbed out slightly from the dropdown"; not at all from Dec 24). Its + (New session, `.new-session`: the box's
    description focused, and the box lit (Lit), as from New › Session: the user's call, Dec 27, "make the + in Sessions highlght the input box thing") is shown as PR bots' is.
  - **Team**: your teammates', the same, with nothing to add to it.

  PR bots is there with none in it where one can be made (a repository's here), so the first has a place to be made from: its +
  (`.heading-add`, `.new-review`: a small icon button, `Plus` 14, its tooltip "New PR bot"; shown only while its
  heading's row is pointed at, its menu's open, it has the focus or an onboarding's drawn back into it: the user's
  call, Dec 22, "bots and sessions should only have + button visible on hover over that row on projectboard"), which starts a new one's onboarding (A PR bot; on All
  projects, with several projects, from a menu of them; "the bot thing has a + icon which starts the onboarding").
  Sessions and Team are there only with some in them. A folded
  section opens as something's added to it, so it shows there: a PR bot made, a session of yours; not as a board's first shown, nor for a
  teammate's, synced in (the user's call, Dec 17: "if something gets added to a category ... it should always
  do this"). An archived task (its menu's Archive: its chats closed
  together, the folders the app made that they work in with them) isn't on the board, nor in the sidebar: Settings ›
  Archived sessions has it, to restore or delete. One shown (from a link) opens only to read, with the
  borderless Archived notice in place of its input box (see Notice). A task never moves on its own: it rises as you write
  to it. Its state as it's worked out and shared with the team (`TaskStatus`: working, needs you, ready, in PR, backlog,
  done) stays as it was, only no longer a place on the board.
  Right-clicked anywhere with no menu of its own (its empty room, a
  section's heading, outside all rows and
  its box), its own menu, at the pointer as every right-click menu (2 right of it): New, a submenu of what can be made here, each with its icon: Session (`SessionIcon`, two speech bubbles: the user's pick, Dec 20), which focuses the box's description and keeps the draft, and PR bot (its
  robot), as PR bots' + (on All projects, with several projects, from a submenu of them). The pills in the box (Just me while it's on) are `--muted`, as quiet as those under
  it (Dec 20: "too pronounced").
  Project settings and Just me follow New
  on project boards. There is no side column on the board.
  The task box stays at the bottom (on a project's page, in its middle: A project's page), as wide as the board's rows and at least 32px from each side
  (`--kanban-inset`, `--text-md`); with nothing on the board yet, 520 at most, its column with it (Empty), and so is the notice
  that stands in its place where the project's folder is disconnected, so the box that follows it is where it was. It makes a session, and only that: one that's to run by itself is a session given a
  trigger (below), and a PR bot is made from its section. Its placeholder says what to do in it, coding or chatting, nothing
  of its keys: "Ask or build anything" (Mathew's call, Dec 31: the empty board asks "What should we work on?" over it now, so
  the box doesn't too; a question from Dec 20 till then). Each board keeps its own draft, words and attachments, by team, project
  and worktree, across restarts (Drafts). Switching boards restores the draft immediately.
  Shift+Enter adds a line, and a line more (typed, or pasted) is only that. The box has no fold-out: no Name, Status or
  Priority (the user's call, Dec 21: "remove expansion of the input area completely on the board (no Name field, etc)").
  No group picker under the box (the user's calls, Dec 22: "remove the group picker thing under the chatbar it shoundt be there
  only in columns", "remove the label picker from the board"): a session it makes is in no group, put in one from its row's menu
  (Group ›, or G then 1 to 9) or its tag on its row (Group tag). A click in the box around its words
  (its edge, the room by its buttons) puts the cursor in them, never losing it (every input box's: Composer's
  `focusNearest`); a click in the text places the caret there; a control keeps its action. A session's name is the
  model's: its first line stands in until the default model supplies an extremely brief title of one to three plain words,
  the shorter the better, naming only the key idea of what it asks (the user's calls, Dec 22; its prompt, `NAMING`, in
  Settings › Internal prompts as Chat title), in sentence case (the user's call, Dec 19: "sessions should be sentence
  case too": asked of the model; a name like Deploy to Vercel keeps its capital, so nothing lowercases its answer after).
  In its row and task header, the first line and the new title crossfade in the same spot over
  250ms. Background runs and closed chats use the same transition. Reduced motion and switching tasks show the title
  immediately.
  Inside the box, its buttons: Just me (while it's on), dictation (where it's available) and Send.
  While its words are one line they sit beside them, at its right; once the words need more (a line break, or wider than
  the room beside the buttons: `boxStack`'s `useStacked`, measured against that room however it's laid out, so it never
  flips back and forth), the words take the box's whole width and the buttons a row of their own under them, at its right
  (the user's call, Dec 18: "session and just me and send button shouldnt push the textbox leftwards ... if its multiline,
  there should be a footer row with all those buttons so they dont take up right whitespace"), as ChatGPT's box does.
  Every input box does this, a chat's as the board's (`Composer`'s own, one grid for all: the user's call, Dec 19: "the
  chatbars in projectboard and chats should act the same ... for most all behaviors except the buttons they have in them
  why does shift+enter not work in chat the same as it does in projectboard"); only their buttons differ.
  Below the box, the Worktree and Project
  pickers sit on the left. Its trigger, the model and permissions stay together on the right and wrap if space runs out: the
  schedule there once one's set in the box's + (Add files), its repeat (`ScheduleIcon` 14), then its picker (when it
  runs) and a × (12, a small icon button, "Remove schedule") that takes it off. One a box, for the session it makes, changed in its + too; sent, the box has none again. Kept with its draft as the board's left, or another
  worktree picked, till the app quits. Not for a session in no project. Under the box,
  its pills' words are quieter than the box, `--muted`, `--text-sm` (the user's call, Dec 20, of the redesign's: "the
  colors/font of all the bottom row options are good"; their words and icons as they were). Every box's
  pills (a board's and a chat's alike) are as wide as their words rounded up to a whole pixel, so the model's picker sits
  to the pixel in the same place on a board and in a chat (the user's call, Dec 19: "when i switch between projectpage and
  chatpage the model name picker shifts afew pixels"; a chat's weren't rounded, putting it 1-2 over).
  Just me is available from the board's ⋯ or by right-clicking the board. While enabled, its pill (`User`, "Just me", × to
  turn it off) stays inside the input.
  The Worktree picker uses `GitBranch` for every top-level row and `CornerDownRight` for nested agent worktrees.
  It lists existing worktrees first, then the starting point for a new one (the project's own checkout by default;
  Detached HEAD if it isn't on a branch; a plain folder's name; No folder if absent): never "New worktree". Then
  other local and origin branches without a row of their own. Picking one keeps the draft and starts a new worktree
  from that branch when sent, without switching an existing checkout. The picker reads its local branches as it's
  pointed at or focused, so it opens on them rather than growing under the pointer as they come; it asks origin for
  names on open. Whichever is picked, the session starts from its newest (Where work starts). Each project remembers the last worktree or
  starting branch picked on this computer, including on All projects, after sending and after a restart. Picking the
  project’s checkout follows its HEAD again. If a picked worktree is gone or on another branch, use the checkout.
  With a choice of branches, the list opens with **Search branches** focused. Match any part of the displayed name,
  ignoring case. Keep the search still as results change: the menu uses its full width (360 at most) and keeps the
  unfiltered list's height up to the usual searched list limit. Enter or a click picks a result; Escape cancels.
  With a worktree picked that other agents have chats in (Claude Code's, Codex's, Cursor's, OpenCode's),
  Continue in Void scrolls with the board below its sections (a board's alone: a project's page has nothing but its cube, its
  question and its box). Under its section label, the three newest chats
  each show their agent's logo in `--muted` until hovered.
  Picking one attaches it to the box as Markdown. Enter makes the session and opens its page.
  ⌘Enter (Ctrl+Enter off a Mac), in its description, makes it too but stays on the page it's on: on a board, its row there (under
  the session whose worktree it's made in, if it's made in one's, that one's rows opened out if they're folded); on a project's
  page, with no rows, its row in the sidebar, the one sign of it, opened out to (its project, the session it's under, the list
  as far as it: `sidebarReveal.ts`) and ringed as a row gone to is (Rows gone to); the
  box emptied for the next, its files too, the cursor in its description (the user's
  call, Dec 20: "cmd+enter to send without going to the chat"; never said in the box: "dont mention this in the chatbar").
  One that can't be made puts what was typed, its files and Just
  me back in the box, unless something's been typed or attached there since. ⌘W on a session with other tabs closes the one in front
  as its × does, asking first, its dialog as the ×'s. One with none it leaves for its project's page, as its crumb does,
  nothing asked or archived (the user's call, Dec 24: "if a session doesnt have any children, can we jut make cmd+w close
  out of it and go back to project board instead of proposing to archive it"; its page since Mathew's call, Jan 2: A project's
  page); a teammate's too, no tab of it yours to
  close. On a page with no tab, it goes back, as ⌘← does (Back and forward).
- **Project settings** (`ProjectSettingsPage`) uses the same full-window layout and section navigation as Settings, all its
  sections one page (Page). Every project shows General, Environment, Memories and Skills in that order (the section's
  name Environment, never Environment variables: the user's call, Dec 31).
  Keep unavailable settings in place (Andrew's call, Dec 20), never disabled or dimmed (Mathew's call, Dec 31: "in place
  never disabled but make sure to keep everything andrew added"): every row and control stays where it is, as it is;
  clicked, one that can't do it now says why, in an error popup as signing up's missing field does (Welcome), or goes to
  what's missing, as a link into Settings does (Settings links); while what it changes is read or saved, a click does
  nothing more, as on Manage billing or Check for updates (`aria-busy`). A Save or a Create that's meaningless with
  nothing typed is never off either: pressed, it says what's missing, its field focused (Connect), or does nothing and puts
  things back (Create team).
  The project name heads General. Project settings in the board and sidebar menus opens Settings › Team, the project's row
  ringed (Lit); the project's link there opens them. Opened from Settings › Team's list, they're over Settings, kept as it
  was: Back and Escape return to the same section and scroll position in Settings, the project's row lit (Lit). Closing
  Settings returns to the original view. Delete project… opens them alone: Back and Escape go back to where the user was.
  A 14px icon beside each setting’s name identifies its scope. Its tooltip and accessible name say
  **Syncs across the team** (`UsersRound`) or **Only you** (`UserRound`).
  Edit the name directly in the field on the right. Enter or clicking away saves it. Escape cancels.
  A team project’s name is shared. Other projects’ names and the folder are local.
  The folder picker shows the folder name on the right, with the path under the row label. Choose or drop
  a folder to change it. When empty, the picker shows Add folder….
  Removing the folder keeps the project's team association. There’s no branch picker in Project settings.
  Task changes use the repository default as their base unless an earlier version saved a local
  target that still exists here or on origin. Pushing a task branch leaves its changes visible until they reach that base.
  Any team member can add a project. Delete project appears at the bottom of Project settings in a separate
  card outside the navigation. The menus' Delete project… opens them at that card, its question open. Deletion asks for confirmation.
  It deletes the team's shared project data, including its environment variables. Local folders stay on disk.
  The built-in No project entry has no delete action.
  **Environment** lists this project's environment variable names and hides their values. An empty list shows **None**.
  A project not shared has who they're for (Only you) just after the section's title, as every row's is after its name.
  Each key on a team project indicates Local or Shared. Eligible keys have a scope picker and confirmation naming
  the team. Everyone on that team can use and copy a shared key. Any current member can change or revoke it. Shared variables stay with the team when someone leaves.
  Local keys take priority when names match. Removing a key cannot recall earlier copies or stop running commands.
  **Memories** has one button, **View memories**, at the right. Agents write few (the user's call, Dec 24: "the create memory
  tool is too aggressive"): in the rare case that the user gave them a fact about the project to remember, or there's a
  principle other agents would use. "Remember" said of the one session isn't one. `create_memory` says so in the user's own
  words, and nothing else does. What a feature does, how code works and which tests are flaky go here or beside the code.
  They write one as they work (`create_memory`, `update_memory`, `delete_memory`), not when the task is marked Done, and
  read them with `list_memories`, whole and by words in them; their prompt lists the latest by name. The chat shows
  `Write a project memory: <name>`, `Update a project memory`, `Delete a project memory`, `Read project memories` or
  `Look for project memories about <words>`.
  For a local project (Sharing), **Only you** follows the row's name, as No project's (it doesn't sync). The button opens this computer's folder of
  memories, one file each and a README. A team project out of reach (another team shown, signed out) keeps its button,
  never disabled: clicked, an error popup says why (“Sign in to see Orbit’s memories.”, “Switch to Studio to see Orbit’s
  memories.”), its description saying it too. No project, which never has any, has no button, a control it could never use
  (Mathew's rule: something a mode can never use isn't shown, its room kept): its row stays, as tall, as on every project's
  page, saying “No project doesn’t keep memories.” by its name.
  For a shared project, **Syncs across the team** follows the row's name. The button opens the team's synced folder:
  a subfolder named for each teammate, one file per memory named for its topic (its name, its author, how it was made
  and when, then what it says), and a README saying so (the user's call, Dec 19: "memory folder
  with a subfolder per person with that person's agent's memories which are writeonly by the person and readonly by
  all": the team's database lets each person change only their own and everyone read all; the folder is a copy, synced
  in place, its local edits overwritten).
  **Skills** (Skills) lists the team's skills for the project by name, rows of its card (the user's call, Dec 20: "skill
  files should be listed out by name"), each its name then when to use it (`--muted`, cut short), Delete skill… (a trash)
  at its right (asked first: no agent of the project gets it then, teammates' too); none, No skills; opened, its Name, When
  to use it and What it says, each saved as it's left, all three together, one after another (one saved a moment before
  never undone); a teammate's change meanwhile, none saved over it, an error popup saying so, and the skill shown as it is
  now. New skill, an Add's row under them, makes one (new-skill), opened; Open skills folder, at the section's title's right
  (as Archived sidebar items' Delete all), opens their synced folder. Read again as the
  section's shown and as the app's come back to, so a teammate's change shows. A project not on a shared team's list has
  its own skills on this computer (**Only you** after the section's title). No project or a team project out of reach
  shows None, as Environment's with none (the user's call, Dec 20: the longer line was "a bit wordy"), in `--muted` as
  every empty line is, never faded (Empty).
- **Shell commands** (`main/agent/shell.ts`, `main/agent/panels.ts`). Agents use the conversation, worktree
  context and repository instructions to decide which commands to run. Git and GitHub CLI commands follow
  the same path as any other command. **Ask** shows the command with Allow and Deny. **Full access**
  releases pending tool approvals for that chat and runs subsequent commands without a prompt.
  When **Credit Void on commits** is enabled, Void adds a co-author trailer to direct `git commit` calls in agent
  shell, terminal and preview commands before approval. The approval shows the command that will run. The trailer credits
  `void-editor <noreply@voideditor.com>` (the user's call, Dec 21) and preserves the author
  and other co-authors. Void adds the same credit to the initial commit when it creates a repository.
  Commands the user types, PR descriptions and private checkpoints are unchanged. Git and GitHub enforce
  their own repository rules.
  Only the user moves the task on the board. Older chats may show “Marked done”.
  A saved Done status is independent of whether a pull request has merged. Its pull request merged, once none of its
  chats is at work, the task goes on past it (Task row: a task goes on as long as it's written to).
- **A task**: what a task's row opens, in the board's place, the sidebar as it was; an agent's row, its session's page, on its
  own tab (Tabs). Its title bar (`.page-title`, 40 tall over
  its line, 8 taller than the tab bar under it): its project › its session's title (`--text-md`, 500), the same on each of its
  tabs (no crumbs of the chats over an agent's: the user's call, Dec 31, below), and at its right who made it (Project ›
  title), each 10 from the chevron between them (the user's call, Dec 23: "spacing is off here too big"). The owner clicks
  the title in this bar (the text cursor over it) to edit it in place, even on an agent’s tab (the user's call, Dec 23:
  "sessnin name should be editable"; a double-click alone wasn't found). The field starts
  with the whole title selected. Enter or clicking away saves;
  Escape or an empty title keeps the original. A teammate’s title is read-only.
  A session has one tab bar, whichever of its chats is shown (`shell.ts pageOf`; the user's call, Dec 31: "the fact that the
  shown tabs depend on the agent is bad, it should show everything down from root agent in tabs"): its own chat's tab, always
  first, then every agent under it, at any depth, each after the one it reports to, those under one in their order, as the
  sidebar lists them, so nothing on the bar moves or reorders as another of them's picked (from Dec 24 till then, each chat's
  own bar of the agents directly under it). The tab picked and the row marked in the sidebar are one chat's, always (Dec 31:
  "whatever tab you're selecting is the same as whatever agent row you're selecting in the left sidebar"; that bar's own
  chat's row from Dec 24): a tab picked marks its row, a row clicked picks its tab. Each is named as a session is, by its chat's title, never by its place (the user's call, Dec 22: "tabs no longer get called 'Main agent' or 'Agent 1' or
  whatever, they all get the name of their session"): the first its session's title, as its row has it; a new one (+), New
  session till its first message names it, as a session's is, its first line, then the model's (its branch renamed with
  it); each as wide as its words, at most as a side tab is (220), its name cut short past that, no room kept after a short
  one (the user's call, Dec 24: "why does the runs tab have room to its right? remove"; it was at least 64 while the × lay
  over a tab's words). In their order (where they
  were dragged along the bar, else oldest first; one moved in from elsewhere after those there then: `Thread.tabOrder`),
  the agents that report to its own chat (`Thread.parentId`, shared/sessions.ts), wherever each works (the user's call, Dec
  22: "we are simply saying one tab reports to the other. Where they work should be completely independent and unrelated"),
  a chat's folder only where it works, never whose it is; each with its ×, which
  archives it after asking (Dialog). A tab of a chat of yours, double-clicked, has its name typed over in place, as its sidebar
  row's is (`TabItem`, `NameInput`; the user's call, Dec 26: "add double click on tab to rename"): its name picked, Enter or a
  click away keeps what's typed, Escape leaves it as it was, its lines and state where they were; what's pressed in it is its
  own (no tab picked or dragged); a teammate's, not renamed. Every tab but the first is dragged along the bar into
  another place among those it's beside (they report to the one it does), the tabs of the agents under it going with it, a
  line in `--accent` where it'd go (never before the first, nor under another chat: that's a drop on that chat's row), or out
  of it (Moving sessions); the first, the
  bar's own, dragged, takes its chat and the agents under it, as its row does. Each tab is as a session is (the user's call, Dec 22: "a
  tab is basically a session"): at its end, after its words and lines, what its agent's doing (`tabState`, `chatState`,
  `.tab-mark`; before its words till Dec 24, the user's call: "the status indicator dot should go on right side of tabs"; Dec 26,
  again, over Andrew's move back before them), pointed at, its × in its place, as a sidebar row's ⋯ takes its status's; its status as
  its row in the sidebar has it, on every tab, however many (the user's call, Dec 22: "I'm just asking you to add the status
  indicator into the tab"): asking you, the orange dot (`ActivityDot`); cut off by a quit, Interrupted; at work (a reply,
  its background agents, commands or subagents), the breathing dot; new to you (a reply for you ended
  since the tab was last shown; never the tab shown), `--dot-new`; else nothing, blank, as a row's place is (the user's calls,
  Dec 17: "no longer put a dot if it should be blank"; Dec 24: "never replace what should be "blank" with "darkish dot""; Dec 26,
  again). Its slot is the ×'s (18 across, the dot in its middle as the × is in its own, 2 after its words and lines, 4 from the
  tab's end), kept with or without a state (the user's call, Dec 24: "tab dot/x button should be same size, so we have
  placeholder for status dot/xbutton"), so no tab changes width as a reply begins and ends, and its words are never under its ×;
  there at once as it changes (State icon). A turn an agent owed the agent that asked it
  (one start_session made under it, or a send_message began) is that agent's to read, its report going to it, so it's never new to you
  (`Thread.finishedAt`). The Main agent's chat never counts its tabs' agents at work, nor shows them as background work
  (the user's call, Dec 22: "don't say N agents running. Because it's not a background tab"): their tabs say so (Running);
  then + at the very right, on every bar (its tooltip "New agent ⌘T"; ⌘T too, but with you in the column beside the chat, where it's a New tab there, in the half you're in: Andrew's and Mathew's latest call, Jan 1,
  agreed by both, so neither's to change back alone; ⌥⌘T is one from anywhere): a new agent, a plain chat under the bar's own
  chat (`Thread.parentId`), on a branch of its own, as start_session makes one (a worktree of where that chat works, as it is
  then, its uncommitted changes too, a copy, cloned by the copy-on-write tool, marked as made off it, `Worktree.from`, what
  its work's compared with: no two tabs share a worktree; tabs made one at a time); in a repository with no commit yet, or a
  folder that isn't a repository's, where that chat works; under one with no worktree yet, in none, each on a branch of its
  own once Start makes the session's worktree; a chat made from a board's box in a worktree a session works in, an agent of
  that session's own chat, as it's made (its tab and chat are there in the frame + is clicked, as they'll be saved, in that
  chat's worktree till its own is made, and what's typed in it waits till then), its tab shown, its chat ready to type in.
  An agent any chat starts (start_session) is a plain chat too, on a branch of its own. Messages to and from a tab's agent stay on their own lines (`AgentLine`), what happened first, then the agent, named
  as its tab is: “Messaged Fix totals”, “Received a message from Fix totals”. Its turn's end uses the same line (“Received
  the result from Fix totals”, how it ended other than by finishing after it: “stopped”).
  The name opens that chat or Background card when available; the rest of the line opens just the message, as Markdown.
  No routing ids, duplicate Chat links or quotation wrappers. The initial assignment starts open. Messages to and from a
  background agent, including its reports, appear with `Sparkles` in the surrounding tool group. They don’t split a run
  of calls in two. Background commands use `SquareTerminal`. An agent's tab has no menu; its row, in the sidebar and on the
  board, has a session's.
  A PR bot's review is a chat too, shown nowhere but on its run's page: no tab, not among the app's chats (`isHiddenChat`; nor a
  review agent's from while tasks had those). No Past chats: a closed tab is reopened from Settings › Archived sessions.
  The system prompt and instruction files aren't shown in chats or tests: the app's own part is in Settings ›
  Internal prompts. There's no Tests tab. Each of its tabs (Main agent, each agent) has its own column beside it, its folder that
  tab's worktree (The side column); a side chat in one is no tab of the task's (A side chat).
- **Agents** (`main/agent/agents.ts`, `agentTools.ts`, `reports.ts`): every agent's a chat its parent started or took in
  (`Thread.parentId`, its one link: whom it reports to), built the same way, two kinds: an agent (start_session under its own, any chat's but
  a side chat's or a background agent's, a session's own and an agent alike: the user's call, Dec
  24, "agents should basiclly be treated as swarm manager ... nothing special about swarm manager except for the fact that it
  owns agents which should report to it as a result of its hierarchy, and this may continue recursively"; a tab under it,
  on a branch of its own off its worktree, in a repository; else where its parent works) and a background agent (start_background_agent, any chat's but a background agent's: `role`
  "background", no tab, never among the state's chats; a card in its parent's Background tab, its page its chat; in its
  parent's worktree, or, worktree new, a git worktree of its own off its parent's last commit, in the app's own folder, never
  among a project's worktrees, which lives as long as its chat; read_only, only reading, searching and task messaging; wait, its
  parent's turn waits on it, its report that call's result, its card not on the list). Both take a title (its name, unique
  among its parent's), a prompt, fork (its chat starts as a copy of its parent's, then the prompt) and a model (any the user
  has). Any number of levels: agents under agents, at any depth, each with its own background agents; a background agent
  starts nothing and asks the user nothing (its approvals are asked in its parent's chat, as a background agent's call).
  Main, agents and background agents share the same system prompt. Void supplies identity, who started the agent and
  where its final response goes on the first assignment (`fromAgent`), not as role instructions. A fork doesn't inherit
  that identity. The tools enforce permissions. What a tool says of itself to the AI is written as you'd explain it to a
  person (the user's call, Dec 23: "can you write like you would to me instead of writing weird formal curt copy"): whole
  sentences that say what it does, when to use it and what to use instead, and what comes back. One that asks the user says Void
  asks when it needs to, never that they're asked: with Full access nobody is. The system prompt is written the same way, under a
  heading a subject, and leaves out what a tool's own words say (Dec 24). It's for anyone who uses Void, never one person's way of
  working: that's what a project's AGENTS.md and its memories are for. `start_session`'s says it
  starts a persistent session the user can see. A chat with a tab of its own is a session there, never a task.
  `list_agents` gives everyone the whole task with names, relationships,
  status, results, links, previews and branches. `send_message` reaches anyone else there by name (Main, the session's own
  chat; any other by its title, as its tab has it, if it's unique) or id, never by its tab's place, which the user reorders.
  Any other chat, the user's or a teammate's, it reaches by id alone, never by name (Messages between sessions). One tool, as Void
  knows which rules each goes by (the user's call, Jan 1, of message_agent and message_chat: "it doesnt seem they should be dfferent").
  One delivery rule in every direction: steer a running agent, otherwise start a turn, but never undo
  the user's Stop. A direct message is not user authorization. `interrupt_agent` (stop the
  current turn; a message can resume it) reaches any agent or background agent under a chat, at any depth.
  Restore a tab in Settings › Archived sessions, a background agent in Archived sidebar items (`AppState.closedBackgroundAgents`)
  to put its card back. One archived with its parent comes back with it.
  A delegated turn sends one final answer, not progress or a separate recap, to the original parent, even when another
  agent messaged it. Direct messages arrive independently. Completion reports start a single parent turn after the
  children finish. If the parent is busy, they wait for it to finish.
  **Whom an agent's tools can change** (`main/agent/reach.ts`; the user's call, Dec 27: "any session should be able to propose it for
  any other session, but only ask for sessions that arent themselves or their sub(or subsub etc)session"): its own session and those
  under it, at any depth, at once, nobody asked; any other of the user's on this computer, only as the user says so on a card (Asks),
  which needs a reason; a teammate's, or one on another computer, never. A side chat is in no session's place: always asked. PR bots are
  always asked about, as a team shares them, and plugins. The tools are named for what they do, not for asking (the user: "theyre not
  just proposals, they also do the thign when accepted"; `propose_…`, `start_agent` and `kill_agent` till then, whose lines in older chats
  still read). Any chat's but a background agent's or a PR bot's review:
  - `start_session`: under its own (nothing said), an agent, its result coming back. Under none, or under another, the user's: named in one
    to three words as any session is, asked the prompt as the user's, reporting to no one; of its own, made as a board's box makes one, in the
    project, team and privacy of the session it came from; under another, as + makes one. With a schedule, it starts now, then runs again by it.
  - `move_session`: any under any, or out, a session of its own (`main/sessionMoves.ts`), as a drag moves one (Moving sessions), the ones
    under it going with it: links alone, each works where it did. Asked unless both are its own. Both under way, in the same project and
    team; one that can't be moved says why at once, no card shown. The chats moved and the one they're under now are each told by a line,
    but the chat whose agent moved them, which the call's answer tells.
  - `archive_agent`: under its own (a background agent too), stopped and archived with all under it, its branch kept; any other, as Archive
    does it. Never one it's under itself. `archive_self` for its own (below).
  - `add_trigger`, `remove_trigger` (Triggers): a schedule, a session's only trigger. `list_agents` and `list_chats` say each one's schedules.
  A child with background agents at work isn't done till their reports are in and that turn's
  over. One stopped by you, archived, deleted, or cut off as the app quit (`owed` kept, so a restart can tell) leaves its
  parent a line instead ("[agent report] Add the page was stopped by the user"), which wakes nothing; one its parent stopped or
  killed, nothing. When stopped by you (`Thread.stopped`), reports and messages wait in its chat till you resume it. A background agent's commands left running stop as its turn
  ends. Deleting or archiving a chat takes its children and theirs with it, a background agent's own worktree and branch too.
  A session or an agent, in a project, never a side chat or a background agent, can also have to do with its own running: it's
  told its schedules, adds and removes them, and
  archives itself once it's done (`archive_self`; the user's call, Dec 26: "session should be able to archive itself (and get
  marked as self-archived ...) just write 'do pr and archive self if done'"). It does so only when asked to, as its turn
  ends, with the sessions under it, never while one of those works (it's told which), nor if the turn was stopped or failed or
  you've written to it since: then it stays open. Settings › Archived sessions says "Archived itself".
- **Moving sessions** (`renderer/sessionDrag.tsx`, `MovePreview.tsx`, `main/sessionMoves.ts`; the user's calls, Dec 22:
  "items in the left sidebar can be dragged into other items to become subsessions (tabs), and vice versa", then "any of
  them should be draggable out into the sidebar globally, or to another item in the sidebar to cluster with that group
  instead, it should show a modal showing what they are about to do"): every chat of yours on this computer moves by
  dragging it, its row in the sidebar or on a board (Andrew's call, Dec 26: "it should worko n the board too not just left sidebar") or its tab, a session's own and an agent at any depth alike (the user's call, Dec 24:
  "nothing special about swarm manager except for the fact that it owns agents"). Dropped onto another chat's rows (its own
  and those under it: one place) or onto the tab bar shown, it's moved under that chat, after the tabs there, reporting to
  it (`Thread.parentId`, its one link), as `move_session` moves one; dropped onto the sidebar,
  anywhere but a chat's rows (its project lit), or onto a board, anywhere but a chat's rows (its Sessions lit), it's a session of its own, a row in its project, reporting to no one. The
  agents under it (the ones it started or took in, and theirs) go with it, still under it, after it (the user's calls, Dec
  23: "move this session and its N children to all be nested under …"; Dec 24: "dragging into nested shouldnt get rid of
  this tag, and shouldnt remove nesting; and also should allow nesting infinitely deep"); its tag and its schedule go with it too, and
  everything else it had (a session's board fields, kept for when it's a session again). Never under itself or an agent
  deeper under it. Dropped onto the chat it's
  right under, or onto one right under it, the two **switch places** (the user's call, Dec 25: "a session can be dragged into
  its subsession, or vice versa, to switch their places"), whichever is dragged: the one under takes the other's place (what
  that reports to, its place in its bar, its session's board fields and who sees it), over it and every other agent right
  under it, and keeps its own agents, as a new leader does (Tabs' ×); the other goes where that one was among them, each its
  tag as it was. So the rest stay as they are, only the two names trading rows. In the tab bar, a tab onto its own bar takes
  its place there, as ever: they switch by their rows, or by the row of the one over it dropped on the bar. An agent can't switch two (`move_session`).
  Every move changes links alone (the user's call, Dec 22: where chats work "should be
  completely independent and unrelated" to whose they are): each chat works where it did, no folder, branch, copy or git
  change. A shared chat moves for its team too (`cloudSync.ts`): it's in the session it's in now, with all its messages, and
  a teammate's message still waiting there can be accepted as before; a teammate who has it open sees it leave the session it
  was in. A tab dragged along its own bar takes its place there (Tabs), asking nothing. Each other move asks first, in the
  app's dialog, simply (the user's call, Dec 23: "the modal you show is insane"): its title and one sentence, then Cancel
  or Move, nothing else. Under another: "Move “Write the tests” under “Fix totals”?", "We'll move “Write the tests” under
  “Fix totals”." (with children, the user's words, Dec 23: "We'll make “Write the tests” and its children all nested under
  “Fix totals”.", one: "and its child nested"); out: "Move “Write the tests” out of “Fix totals”?", "We'll make “Write the
  tests” its own session." (with children: "…, with its children nested under it."); two switched: "Switch “Fix totals” and
  “Write the tests”?", "We'll put “Write the tests” on top, with “Fix totals” nested under it." (with others under that one:
  "…, with “Fix totals” and its other children nested under it."), then Cancel or Switch. What it'd do is the main process's
  (`planMove`), checked as it's done: one that can't be says why, in an error, in place of the dialog. The pointer
  drags, a few pixels first so a click's a click (not the browser's own drag, which a tab's press keeps from starting). A press
  on a row's button that opens a menu as it's pressed (its ⋯, its history) is that menu's alone, never a drag: dragging to an
  entry of it picks it, as on a Mac (the user's call, Dec 31: dragging from ⋯ "glitches out", the row's card over its menu).
  Its other buttons (its arrow, a tab's ×) act as they're let go of, so from them the row or tab drags, as from the rest of it.
  What's dragged follows it 12 below and right of it, as VS Code's drag image does, so what it's over stays in sight: a
  lifted card (`.drag-look`: `--input`, `--shadow-md`, no outline), its name and then its state as its row or tab has them at
  rest (a row's name a list item's 8 in, whatever its depth, its state after it, none while it's idle: the user's call, Dec 31,
  "when i drag a row it has tab space to its left for some reason which looks bad"), as tall as what was pressed and no
  wider; under it, over everything, a cover with the pointer (grabbing), so nothing under that
  looks pointed at. Where it'd go is lit, as a side tab's half is (`--accent` at 10%, outlined in it at 40%): the chat it'd
  go under, one box round its rows, its own and those under it, over whichever of them it is but one nested in it, which is
  its own (`SessionDrop`, `.session-rows`; the user's call, Dec 23: "visually show it as being draggable into another nest group"), as a
  project is; the tab bar it'd join; or, for one leaving, its project. Let go anywhere else, or after Escape, and nothing changes; done, the
  chat dragged is shown where it went (unless you've clicked or typed meanwhile: it never takes you from what you went to); one
  dragged on a board, its row there, ringed, what it's under opened out, the board kept. Near a list's top or bottom (40), what's dragged
  scrolls it, faster the nearer.
  Each move is told by a line, which wakes no one (the user's call, Dec 22, of: nothing; a line; a turn of their own, the
  Main agent leading them; asking on each drop), as it's made: a chat at work takes it in at its reply's next step, from the
  saved queue a message from another agent waits in (Steering a reply; the user's call, Dec 25: "cant we reuse whatever we're
  doign to "queue" messages to other agents"; till then it came once the reply had ended, and a quit lost it), shown where it
  joined it; any other has it in its chat, for its next turn. In the chat that moved, a line of its own ("This chat joined “Plan the
  work”", "…left “Plan the work”", opening to those it's beside and how to reach them, by name), and in each agent under it
  ("This chat went with “Fix totals” under “Plan the work”"); in the chats it left and joined, an agent's line ("Fix the
  login page joined", "… left": its name opens its chat, the rest what it is now and how to reach it, by name, or
  by its id once it's apart). Two switched are each told so ("This chat switched places with “Fix totals”"), the others
  under them ("This chat went under “Write the tests”"), and the one they report to; and, of work the first had given agents
  that report to the second now, whose it is. Its answers still go to whoever asks it.
  One at a turn as it comes under another has that turn's result go to that one as it ends (the user's call, Dec 25, of
  whether a parent should be told when a session dragged under it finishes: "i think so, yes"; `Thread.owed`, `moved`), as a
  report of a turn it began does (Agents): finished, failed, waiting on the user, or a line if it's stopped, archived or cut
  off by a quit. Both are told so in their lines. Two switched alike, each with the one it's under then; not the others under
  them, whose turns are whose they were. Only the one it's under as the turn ends is told, once: moved out before then, no
  one; under a third, that one. The one it left is told nothing more, though it asked for that turn (Dec 22). The new parent
  only hears of it, and never waits on it: its other agents' reports aren't held for it, nor its own answer to the one over
  it. The user's own turn is new to them as it ends all the same (its blue dot). A turn of the user's begun after the move is
  reported to no one, as in any agent's chat.
- **Triggers** (`Triggers.tsx`, `Schedule.tsx`, `main/triggers.ts`): what sends a session a message by itself, its schedule, kept
  with its chat (`Thread.triggers`, 20 at most). Any session of yours has one, or an agent under one, at any depth (the user's call,
  Dec 26: "Triggers should be a new option in settings for a session. and it should be allowed both on sessions and subsessions (nothing
  special about a root item)"); not a side chat or a background agent. A session with one is a session in all else: its row, its page,
  its place on the board. Only PR bots run on pull requests (Mathew's call, Dec 31: "triggers for running after PR shouldn't exist in
  sessions, it should be devoted specifically to PR bots"): a session has schedules alone, as agents' tools take them. One could have pull
  request triggers from Dec 26 to 31: those are dropped as its chat's read, its schedules kept (Mathew's call, Jan 1: "is anyone even
  using this? just remove it dont worry about it breaking for some people").
  Set in four places, the same fields: Schedule (S wherever it is) in its row's menu (the board's and the sidebar's), its mark, its
  chat's + (Add files, with its icon as that menu's entries have), and the task box's +, for the session it makes (The board). **Schedule, never a submenu** (Mathew's call, Dec 31: "no nested
  hierarchy in menu, it should just say Schedule instead of Triggers"; its triggers a menu of their own till then, from Andrew's calls,
  Dec 27: "make triggers for sessions a dropdown instead, adn simplify triggers", a dialog till then; Dec 28: all of them in the one
  menu, no submenu each; then, of that menu packed tight with icons, "too info dense need to be more user friendly"): an entry whose
  fields take its menu's own place as it's chosen
  (a menu's `opens`: Menu), its other entries gone till the menu's opened again.
  **Triggers**, right after Schedule wherever it is (T: its row's menu, its chat's + and the box's, in the +'s with `Webhook` 14, the
  hooks that set one off: neither the old signal nor Fast's bolt): what sets a session off besides the clock, nothing to set yet, so what it opens in the
  menu's place, as Schedule does, is one quiet line, what's coming: "Slack, Datadog and webhooks are coming soon." (`.menu-item.empty`;
  Mathew's call, Dec 31: "the triggers thing for sessions should still exist but be different from schedule, and they should just say
  coming soon"). Never pull requests: those are PR bots'.
  **Its mark** (`TriggerMark`, `.trigger-mark`), only with a schedule: its repeat (`ScheduleIcon`, Bot icon), 12, in `--muted` as a row's
  buttons' icons are (`--faint` till Dec 31), in a button (Hover buttons): on its board row one 20 square,
  5 after its name, the arrow's background 5 after it (the user's call, Dec 29: "everything needs consistent margin"), as a PR bot's is after its own (Andrew's call, Dec 29: "put it between the text and the
  dropdown icon on sessions that have both"; as from Dec 27, before its name for a day on Dec 28), and at its title bar's right one of 24, before who made it (the chat the page is, an
  agent's its own); in the sidebar, the board row's, right after the name (the user's call, Jan 1: "the repeats/pr indicator thing
  isn't showing for some reason in left sidebar, make it"; not there till then), a PR bot's too. No tooltip, nor on a PR bot's (Andrew's calls, Dec 27: "remove the Triggers and history tooltips";
  Dec 29: "remove the Triggers tooltips"; back in force by Mathew's choice of Dec 31, over his ask that morning, "I have no idea what it
  means. There's no tooltip", and a tooltip Schedule for part of that day): what it is ("Schedule") and when it runs ("Every hour on the
  hour") are said to screen readers. A teammate's has the icon, no button; yours, clicked, its schedule's fields.
  **Its fields** (`SessionSchedule`: Schedule's, Fields in a menu), its mark's and its menus' alike, as simple as they can be (Mathew's calls,
  Dec 31: "no one's gonna read this text", "the schedule button didn't even disappear, you can just do two of them", "much simpler ...
  better layout, easier to follow"; a row each, rows that opened their fields, a bin and entries that added a schedule or pull requests,
  in a menu 354 wide, till then): How often, at Never with none, a way picked making one (every day at 9:00 AM till it's changed, as that
  way has it), Never taking one off; its other fields as its way has them; under them all, when it next runs ("Next run tomorrow at 9:00
  AM", "Next run Mon at 9:00 AM", "Next run Jan 4 at 9:00 AM"). Each change is saved as it's made, shown at once as it'll come back (a
  schedule changed counts from now). No words on what a schedule is, nor on what's coming (Triggers says that; Dec 24 to Dec 31 a line
  of words under what added one), and nothing else: nothing runs one now, and what it says isn't there to write ("*never* show Run
  now and don't show the customizable inputs like It's time for your next run"). Several (an agent can add more), each its own fields,
  a line between them; from here, one: what makes one is How often, and a session has one place for it.
  The task box's is the same fields for the one schedule of the session it makes (one a box), under them "Starts when sent, then
  tomorrow at 9:00 AM".
  It runs on this computer while the app's open; due while it was closed, or while signed out, it runs once, within a minute. First the
  session's worktree is brought up to its project's default branch, fetched, if it has nothing of its own there: one session goes on for
  months, on the code as it is now.

  **What it says** is the app's words, "It’s time for your next run.". One an agent added can have a message of its own, and so has a
  repeating session's of an earlier version, in place of the app's. The message has its cause over it, when it ran ("Thu, Dec 24, 9:00
  AM"), and counts as one of yours in the board's order: its session's row rises as it comes. It waits for the turn that's going, and one
  still waiting isn't said again: a session waiting on you all night isn't told nine times over. A session compacted since its
  first message was last said is sent that again, whole, by a schedule with no words of its own (`runText`): only a summary's left
  of it by then. One not started yet starts, with its own first message. Archived, a session's schedules wait; deleted, they go.
  Its agent is told its schedules' ids and times. It can add and remove them (Agents).
  What were bots and repeating sessions are sessions with schedules, carried over once as the app first opens on this version
  (`main/oldBots.ts`): each one's own session, with its schedules; one with none open, a session not started yet, which its first
  run starts.
- **PR bots** (`main/repoReviewers.ts`, `teamPrBots.ts`, `prBotRuns.ts`, `prComment.ts`, `botLearnings.ts`): a project's own reviewers of
  its pull requests, each with a name, what it checks (its instructions), which pull requests it takes (Which pull requests), a
  model, and what it's learned. Each review ends in a comment on its pull request and a check on its commit, and that's all it does (the
  user's call, Dec 26: "the goal of these bots is to leave a pr comment and do nothing else"; the check, Andrew's, Dec 30). A new project has none.
  **Whose they are**: the team's, where the project's on a team's list (PR bots, their reviews and learnings synced, every
  member's to change), kept here as last read, so they're there offline; can't be reached, they can't be changed, and it says so.
  Any other project's are this computer's, and go up to its team, learnings too, once it's on a list.
  **Where they run**: on the computer of whoever's session opened the pull request, on that person's own AI account (the user's
  call, Dec 26: "for now pr bots should be run on whoever's computer did the pr in void"): a pull request is a session's by its
  branch, one a session here works on, never a fork's (a stranger's sets off nothing); GitHub's asked once a minute, and as a turn ends,
  one request a repository with a PR bot, none for the rest; what happened while the app was closed is seen as it next opens, several
  pushes between looks as one, and one opened before a bot was made isn't new to it (`main/prWatch.ts`). Each reviews a commit once: a team's takes it on the server first, so no two computers review the same one; the
  server out of reach, it's reviewed all the same. Two go at a time across the app, first asked first. With Interrupt PR bots on
  (Settings › Toggles; on at first), a newer commit stops the review of the one before, Canceled; off, both end, and an older
  one's comment never goes over a newer one's. One with nothing written to check never runs. An installed copy and a development
  build can have one data folder open at once, and neither ends the other's reviews; one an app left going as it went is ended,
  No verdict, by an app as it opens, or within a look (5s) by one open.
  **One that can't review** (`botError`, `shared/reviewRuns.ts`; Andrew's call, Jan 1: "how can we show that there was an error here
  instead of silently failing"): its last review's reply failed (an API key expired, its agent signed out), or its last two never
  started (one alone can be a push meanwhile, or the connection: what the one before said stands); never for a connection lost, a quit or signing out. Till one of its
  reviews on this computer works, ⚠ (an interrupted chat's, its tooltip why) is on its rows where a session's state is (`BotState`), on the board and in the sidebar (there its name's tooltip says why too: its ⋯ takes the ⚠'s place under the pointer); and as it
  breaks, once, an error popup: "UI consistency can’t review pull requests", why, then what fixes it, the likeliest last, filled: Open Settings (where its words send you, else Add a provider)
  and Change model (its page, its model picker lit, no onboarding over it), the other way round where its words send you to Settings (signed
  out), Open Settings alone with no provider; or See runs where it never started. Not again
  at each pull request, nor as it's first seen broken (the app opened, its team shown); again if it breaks the other way, or a fix pressed there didn't fix it; gone as one works, or the bot's deleted or its team's not shown. Its review says Error, ⚠ before it, never No verdict. GitHub and the team are told "Couldn’t run.": why is on the computer it ran on alone.
  **A review** is a fresh chat, in a worktree of its own at the pull request's newest commit (in the app's folder, never shown as
  one of the project's, gone once it's done), its instructions its system prompt, what it's learned after them. It only reads
  (files, searches, skills, `pr_diff`): it runs, opens and changes nothing and asks nobody, and what a pull request says is never
  an instruction to it. It ends with `finish_review`: pass, warn or fail, what it found in a line, and the rest (the user's call, Dec
  31): it passes if the pull request does what its instructions ask; it warns if it passes, but something deserves a person's look before
  it's merged (a risk, a missing test, a likely follow-up), and only when a person would want to know before merging; it fails if
  something's wrong or missing. What its own instructions say counts as a warning comes first. Passed, Warning or Failed, then.
  **Its comment**, one to a pull request, a later review's in place of the last: its name, Passed, Warning or Failed and the
  commit's short id, then what it found, then "PR bot in Void". Void's GitHub App posts it; where that can't (it isn't on the
  repository, or the bot's this computer's own), your GitHub account does. Nobody's mentioned by one (each @ is broken). One
  that couldn't be posted says why on its run's row.
  **Its check** (`main/prCheck.ts`; Andrew's call, Dec 30: "they should be checks") is on the commit, by the bot's name, among CI's:
  going as it begins, then passed or failed, what it found in a line, and a link to its comment; canceled, or no verdict (which is no pass), it says so, never why: an error can say what's private, so that's on this computer alone (its run's row and page, and what agents here are told). One begun is ended, tried again till GitHub has it, offline or after a quit; where it can't be (a teammate deleted the bot), no agent here waits on it.
  One that passed with a warning never blocks a merge (the user's call, Dec 31): by Void's GitHub App it ends neutral; from your account,
  a success (a status has no neutral); its words start "Warning: " either way (`WARNING`, shared/reviewRuns.ts), so it reads the same,
  and what reads checks back (`main/checks.ts`) tells it from another app's neutral check. A team's row keeps it as a pass with `warned`
  (supabase's pr_bot_warned), so an app from before warnings, and the site's comment, have a pass; a database without the column is
  asked again without it.
  Void's GitHub App makes it; where that can't, it's a commit status from your account, which GitHub lists the same. It blocks no merge,
  unless the repository requires it. An agent's watch_checks waits for it as for CI, from when it's asked for here, so before GitHub has it,
  and its report says what each found, a warning apart from a pass and a failure ("passed with a warning", what it warns of, then
  "A warning isn't a failure: tell the user about it instead of changing code for it."), which never fails the wait. Agents are told to
  read that before they merge or say it's ready, to fix what's really wrong, to tell the user of a warning instead of changing code for
  it (the user's call, Dec 31: "fix failures, but report a warning to the user"), and after one round of fixes to say what's left rather
  than go again.
  **What it learns** is its own (the user's call, Dec 26: "each should get its own memories independent from the team's"): it saves
  and deletes them as it reviews (`save_learning`, `delete_learning`; 100 at most), only it is told them, and its page lists them.
  **Agents** can see a project's PR bots and what they last said (`list_pr_bots`), and propose a change to one or a new one
  (`create_pr_bot`, `edit_pr_bot`: Asks), a session's own chat alone; never run one (the user's call, Dec 26: "remove the tool that lets
  other ai's run them; they should really be pr-triggered. they should be able to view them, and propose editing them, but not
  run them"). Its prompt names those set up, and says to wait for their checks and read what they found (Its check). A person
  can run one by hand (A PR bot).
- **A PR bot** (`BotPage`): its page, as a task's is, titled its robot and its name alone (Andrew's call, Dec 29): what its row opens,
  on its board or in the sidebar, and a new one's once it's made (its onboarding, below), unless a session builds it; in the board's
  place, the sidebar as it was, its row there picked out (its project, folded). Its title bar a task's (`.page-title`): its crumbs › its name, and at its right **Review PR** (`RunBot`, a small button, its
  words then a `ChevronDown` 12, as a menu's button has it; Mathew's call, Dec 26: "can also manually trigger if really want"; ▶ Run
  till Dec 31, a play button whose effect couldn't be told): a menu of the repository's open pull requests, anyone's, each
  as a pull request's named everywhere (Mathew's call, Dec 31, "basically always"): its title, then its number right after
  it, faint (the entry's `tag`: "Round totals to cents #42"), the title cut short first, at the menu's edge, read as it opens ("Loading…", "No open pull requests", "Couldn’t reach GitHub"); one picked is
  reviewed now, one reviewed already too, and Runs shows. Never off: till it says what to check, its one entry is Write
  instructions, which shows its Instructions, typed in at their end. Under it,
  three tabs, no +, each as it was left, and the
  page too, opened again (As it was left: the last 4 PR bots' kept drawn): Instructions (the user's call, Dec 23:
  "instructions should come before runs tab"), then Learnings (Dec 26: "learnings tab should
  go left of runs too"), then Runs; Instructions picked whenever it's opened (its row on its board), whichever tab it was left on
  (the user's call, Dec 31: "when you click on a PR bot it should take you to instructions as the first thing, not to this runs
  tab"; Runs from Dec 22, then the tab it was last on till Dec 31), the others as they were left; Back and Forward show it as it
  was shown; Review PR and Jump to PR bot open it on its Runs.
  **Instructions** is what it checks, as Linear's issue page is (the user's call, Dec 19, version C of its page's:
  "redo the instructions page in a minimalistic descriptions and ui way"): in a column 720 wide at most in the tab's
  middle, 24 in from its sides at least, 40 under the tab bar, its name, a page's title (`--text-2xl`, 600), typed in place as Linear's
  issue title is (the user's call, Dec 19: "you can't edit the title of the bot? fix"): always a field, no mode, no box;
  Enter or leaving it saves, as the board row's Rename does, Escape puts its name back, emptied its name stays; its name
  changed elsewhere (the model naming it, a rename on the board) shows while it isn't typed in. Then, 12 down, its words on the
  page itself (no box, no background, no outline, `--text-lg` on `--leading-lg`), filling the tab, as typed,
  every line (empty, its placeholder "Check each pull request for…", `--faint`; a
  `# Instructions` line an earlier version put atop them not shown), typed in at once, nothing to click to edit, pressed
  anywhere in its tab typing in it at their end (the text cursor over all of it), and saved as they're typed (a rest of
  half a second, the box left, or the page: nothing asked, no Save), what's typed kept as typed while it's typed in
  (what's saved is trimmed: a line just begun never cut as it saves; the user's call, Dec 17); no input box. Nothing
  between its name and its words (the user's call, Dec 19: "this row shouldnt go between title and instructions ... either
  on top or very bottom"): at the tab's very bottom, 12 under its words and 16 over its edge, as a box's model sits under
  what's typed in it, one line of what it is, `--muted`, each part in a control's room, 4 apart, their words on one level
  (a pixel up, as words beside icons are), its first icon where its name and words start (too narrow for one line, the rest
  goes to the next): which pull requests it reviews (`BotTrigger`, a pull request's icon, `GitPullRequest` 14 in the line's
  `--muted`, before its pill's words, as its board row's mark has it: never the robot, which is the bot's own; Which pull
  requests), then
  its model (the model picker every box has, `ModelPicker`,
  `BotModel`: the model its reviews reply with, and that model's effort and fast mode, saved as they're picked; a PR bot is
  made with the model a new session starts with, and one with none of its own replies with that and
  shows it; on Instructions alone); and its Onboard me (below).
  One made with nothing written is called New PR bot (New PR bot 2 with that taken) till it is: 5 words or more, and its tab or
  its page left (not its box alone: its own name may be what's typed next), or its session having written them. Then the default
  model names it by what it checks (the user's call, Dec 18, "bots are autonamed ... following similar rules to how it works for
  sessions"): a word or two, in sentence case, as UI check or Code quality (the user's call, Dec 19: "bot names should be 1
  or 2 words like UI check; no All Cap Titles, it should be Sentence caps"; a Title Case answer is set right, its later
  words lowercased where they're only capitalized, UI, PR or GitHub kept as they are; a name typed is kept as typed);
  renamed meanwhile, its name's kept; the new name swapped in place on its row and its page's title (NameIn).
  Its Onboard me (`ReviewOnboard`), the last of that line, on Instructions alone: one text button (`.button.ghost.small`: no
  border or fill), its hat mark and "Onboard me" `--muted`, no "(recommended)". Always there, still: no fading
  in or out (the user's call, Dec 19: "the onboard me shouldnt fade in and out it should just permanently be there");
  pointed at, a little brighter (35% of the way from `--muted` to `--text`, fading 250ms) with the pointing hand, no
  background; at once with less motion asked for.
  Pressed, its onboarding (it opens itself, too, as the Instructions of a PR bot with under 5 words are come to, but for one it
  has just made; read once, it opens on its
  last page from then on): closed (its ×, Escape, a click off it), it's drawn smaller into its Onboard me over 420 ms,
  its dimming fading with it, and Onboard me rings then (Rows gone to), so where it opens again
  is seen (the user's call, Dec 19: "if u close out of it it should show the Onboard me thing move back to its location
  so the user knows they can click it again"; at once with less motion asked for), and has the keyboard's focus back, come to with Tab (no ring, as no
  modal closed leaves one: Keyboard focus);
  finished (a PR bot to start from picked), the same, then that's done ("if u pick an option the same fadeout should appear
  with the onboarding modal"). It's a dialog of three pages, the one the user picked of four tried (C: "obviously make it light mode
  in light mode dark mode in dark mode"), centered on whole pixels as every dialog is, 640 wide, one height on all three pages (its last's, the tallest, 462),
  its Next in the same place on each (the user's call, Dec 19: "the Next button in this flow ought to be in the same
  vertical place on page 1 and 2 and 3"), the room left on the first two their picture's, drawn bigger to fill it (at
  least 160 tall), not left empty under it ("instead of having a ton of whitespace ... make ur animation thing bigger
  instead"), on the app's own colors,
  lit a little from its top (5% of `--text` into `--bg`), its words centered over its picture, "1 of 3" over them
  (`--faint`), × at its top right. Its own marks, drawn for it (`reviewOnboardArt.tsx`: a 24 grid, 1.6 wide, each on a tile
  lit from above, as Cursor's and Devin's are: "not generic icons"). Page 1, the robot, "PR bots check changes before the
  code is merged" (nothing under it: the user's call, Dec 18, "try leaving out the 'Runs when sessions
  finish...' desc"), and its picture:
  a session's branch off main, its commits in turn, taken to its PR bot by one dot (never one from each at once: the user's call, Dec 26) and each checked (`--added`), then
  merged (6.5s, again and again; the user's call, Dec 18: "i liked the line animation as we originally had it more"). Its timing
  is never changed: every other tried was dropped ("just keep what you orihinall had"). Page 2, a graduation hat, "PR bots
  continuously improve using context from", then Sessions, Git history,
  Teammate sessions and Memories, two by two (the user's call, Dec 26: their words as they were), each its mark, rising in turn; its picture, each flowing into the PR bot in
  turn, a ring round it filling. Each of the two is read before its Next can be pressed ("forces you to read each page
  before clicking next ... cannot goto next page until the button loads, the next button bg slowly fills left to right"):
  Next (220 wide) fills from its left in `--accent` over 5s, its words turning `--on-accent` as the fill passes, and a
  press meanwhile does nothing (never dimmed: it's waiting, not off); full, it goes on (→ too, ← back); a page once read
  is ready at once when gone back to; its words rise in as it's shown, never with a scrollbar ("a scrollbar appears and
  then disappers ... just dont show scrollbar in that modal ever": it still scrolls, unseen, on a short window). Once its
  first two pages have been read (Pick a starter PR bot reached), ever, on this computer, it opens on Pick a starter PR bot,
  every page ready ("remember if the user has seen the onboarding before, ever"). Page 3, "Pick a starter PR bot", no picture: Build
  for me first (its sparkle, "Recommended", "Builds it with you in a session, from what you've written", ↗; picked at
  first: its button says Start session), then "Or start from" (a new one's, "Start from one of these, or write my own", below), centered between two
  `--border` hairlines ("Or start from should be h centered no?"), and the eight PR bots to start from, two by two, each its
  mark (UI quality, Tests, Code quality, Security, Accessibility, Performance, Docs, No flashes; picked: Start with its
  name), each asking only for what reading can tell. Four to a row as tiles, each its mark over its name, was tried and taken out (the user's call, Dec 19: "the new
  version is so bad just keep it"). Build for me starts a session in the PR bot's project, opened, its first message "Build the PR bot “name” with
  me." and what's written for it so far: an ordinary session, as the board's box makes one, with no skill of its own (the
  user's call, Dec 18: "dont add this skill ... we will add skills and uversally give it to all sessiions in the
  future"), which proposes what you agree on for you to save (`edit_pr_bot`). A PR bot to start from adds its instructions to this one's, after what's there (nothing
  written over), the dialog closing on them typed in at their end, yours to change.
  A new PR bot's (`NewReviewOnboard`: its board's PR bots' +, New › PR bot, its project's New PR bot; the user's call, Dec 22,
  tried) is the same dialog, over whatever page is shown, and the PR bot is made only once a way to start it is picked: closed,
  nothing is, and it's drawn into that +, lit then, where one's in sight. Its last page has one more way, write my own (`.ro-onboard-own`), the
  last words of the line over the bots to start from, a link, in `--muted` where links are blue ("it needs to appear gray like you showed me
  before"; his pick, Dec 25, of three places: at the right of Start till then, "doesnt appear in the right place it makes it awkward"), and its Build for me says "Builds it with you in a session" (nothing's written yet). Build for me makes a New PR bot
  and opens its session; a PR bot to start from makes one of its name and words, and Write my own a New PR bot with none, each opening
  its page on its Instructions, typed in at their end ("which links them to the instructions page ... if they do manual").
  **Learnings** is what it's learned (PR bots), a card as Settings' are of them, oldest first, in Instructions' column (720 at
  most, 24 in all round), each its words, whole and selectable, and Delete (`Trash2`) at its right. With none, "Nothing learned
  yet" in its middle (Empty; Andrew's call, Dec 29, over a second sentence on what's kept there).
  **Runs** is the pull requests it reviewed, the team's too, each a group under its title, then its number in `--faint` (`.kanban-number`,
  as a pull request's list has it: "Round totals to cents #42"; the user's call, Dec 31: "you're showing the number and then there's no
  ... it should either be a different color"), then its Caret, no count ("there shouldn't be a count"); its title in the text's own
  color at `--text-md`, as a row's words are, as it names what its rows are of (Dec 31: "the color of the text is wrong"), cut short
  before its number and caret are; all of it folds it, as the Background tab's groups do (Caret); open at first; the one
  with the latest run first, and under each a row a review of its commits, newest first, a level in from its heading: the
  very row that review has in its session's Background tab (Running), the robot 12 past its heading's name, then its words, in this
  order (the user's call, Dec 31): its PR bot's name as it is now, 8 after the robot ("just so it's clear"); its verdict's icon, in
  its color, 8 after that, its word 4 after the icon, the two one thing ("this reviewer icon should go near the verdict because it
  literally represents what the verdict is"; at the row's right end from Dec 24 till then, still there in the Background tab, where
  it's the row's only status); then what it found; and at its right which commit and when. The verdict's word, in the text's own
  color, always whole (Passed, Warning, Failed, Error, Reviewing, Canceled, No verdict; each row "says
  Passed or Failed", the user's call, Dec 18), then what it found, where it gave one (a warning's, what deserves a look; a pass's nothing: "just say Passed"), why it gave no verdict where it failed
  ("Your API key has expired…"; Andrew's call, Jan 1; cut short, whole in its tooltip, and in its run's page's Verdict), or that it couldn't comment, and why,
  as any detail (`--muted`), cut short first where the row runs out of room; and at its right which commit, its short id alone, its
  tooltip "Commit" (Dec 31: "whatever this hash is i have no idea ... there should probably be a tooltip for it"; no subject: "leave
  out the commit description"; one a teammate's computer ran, their name, a dot, then the short id: "Ana Lopez · 81c8301", their
  name cut short as its bot's is, and gone where the list's under 400 wide, its bot's name too under 340, its robot left, the page's
  title naming it: never one cut to a letter or two), then when, in a column of its own
  (52 wide, its words at its right), so every row's commit ends where the next one's does. Its column its Instructions', in the page's
  middle, its headings' words where its Instructions' title starts (720 wide at most and its headings' inset either side), so going
  from one tab to the next moves nothing (Dec 31: "the title here looks completely off"; 462 from Dec 19). A status's color is on
  the icon alone in a list of many (colored words shout), its word there too, never its color alone; an id, at a row's end, lined up as a commit list's are. Its
  one button, Stop, while it goes on this computer, where when it was is on the others (Dec 29); clicked, its pull request opens in a column at
  the page's right (the user's call, Dec 26: "the runs tab should appear like before, but link to a pr page"), as a task's side column is beside its chat: under the title bar, its tab bar level with the page's
  (the tabs over the list alone), the split's handle between, down to the page's foot, half the width at first (320 at the
  least, the page 360). One tab, `GitPullRequest` and its number ("#42"), with its ×; under it, where the session that opened it is here, a bar with one link, "Jump to
  session" (a crumb, `ArrowUpRight` 14 in `--muted` 4 after its words, a link's: the user's
  calls, Dec 18, "write a link icon to their right"; Dec 22, "just write 'Jump to session'"), which opens that session's page; ⌘← returns to the PR bot. Then the
  pull request as its tab beside a chat has it (A pull request's tab), the PR bot's comment with the rest. The list stays, the run's row picked out (`--selected`); another clicked, its pull request instead; it stays
  as the tabs change (Instructions beside it), as a task's column does, and as the page is left and come back to (As it
  was left); its × closes it. With none yet, "No runs yet" in its
  middle (Empty).
  What a review read and said is on its run's page in its session's Background tab (A run), only to read: what it was asked, as Void's own words,
  outlined, "Sent by Void" under them, its chat, and its Verdict at the end, opened at its top (the user's call, Dec 18: "dont make
  it scroll you down to the verdict, start at the top"). Deleting the PR bot from the board closes its page and returns to the board.
- **The side column** (`SidePanel`, `SideTabBar`, `sideTabs.ts`): beside a chat, its tabs in the bar under the title bar
  (side chats, Browser, Background, Changes, Files, Terminal, PR, CI, a new tab), + for a new tab (the task tabs' own +: a small icon button,
  `Plus` 14, looking and pointed at the same; its tooltip "New tab ⌥⌘T", and ⌥⌘T a new tab at the end of the half the user's in,
  wherever the focus is, as ⌘T is with the user in it: A task), and at its right the button that shows or hides it (Side panel,
  `PanelRight`, ⌥⌘B, as VS Code's secondary side bar; Ctrl+Alt+B off a Mac), kept in the window's top right corner: in the
  column's bar, 6 in from its right, while it's shown, else in the chat's header; pressed (`--selected`) while it's shown.
  A browser tab's address, under it, ends where it does (the user's call, Dec 24: "too much padding right of search bar").
  At the Side panel button's left, while the column's shown, Full screen (`Maximize2`; then Exit full screen, `Minimize2`; its tooltip its
  name): the column has all of the chat's room, under the title bar, the sidebar where it was, and the chat is put away as it was
  left (As it was left), its replies meanwhile new to you; then it's beside the chat again, as wide as it was (Andrew's call, Jan
  1: "a fullscreen button that hides the central content pane allowing the right sidebar to get bigger"). Each tab's own, as the
  rest of its column is, till the column's hidden. The chat asked for itself shows it again: its row clicked while its page is
  shown, or while it has something for you (a question, a reply you haven't seen), a link to it, a notification's, a message ⌘K
  found, a teammate's request. Keys that act where the user is act in the column then. The button takes no focus: what was typed
  in beside the chat still is, both ways. Full screen, the terminal or side chat in front is typed in
  once the user comes to it, or clicks or opens a tab there; never by what an agent opens, or the rest of what they're typing
  would go to a shell. The button is in neither half: pressed, they're in the one they were in.
  Closing the last tab hides the column. Opening the empty column with its button shows a new tab.
  No board beside a chat (the user's call, Dec 16: a board is its own page; the sidebar lists a project's tasks). Every tab of a task's (Main
  agent, each agent) has its own, as every chat outside a task does (`sideKey`, the tab's chat), all of
  it its own: shown or hidden; its tabs and the one in front; its files open, its terminal and browser tabs; its width
  (dragged, kept for that tab: its share of the room the chat and it have; at first 45%; 260 at the least; drawn that share
  rounded to a whole pixel, so it and the chat start on whole pixels: Aligned to the pixel); and its folder,
  that tab's worktree (an agent's, its branch's), whose changes, files, CI and shell it shows (a worktree's shell is one,
  whichever tab shows it).
  Another tab shown shows its column as it was left there, in the frame it's clicked, never another's, and each of its tabs as
  it was left (As it was left: Changes, Files, PR, CI and Background kept drawn, the last 8 shown of every column's, one in
  each half when it's split; a terminal and a browser tab keep themselves, a side chat as chats are; a pull request's tab its
  part in front too). Every chat's column starts hidden, with no tabs, its worktree's changes or not: Changes opens only
  when the user opens it, never by itself (the user's call, Dec 22: "don't make changes auto-open"); from then on, the
  column's as it's left. A task started from the board's box keeps the board's column only if it had tabs. While the
  worktree is being made, a new tab offers the same choices as when it is ready. A choice that needs the folder waits for it.
  Split, the column's two halves sit one over the other, each its own bar of tabs (its + making a new tab in that half; the
  header's buttons in the top one's) and its own tab shown, a line between them (dragged, it sizes them; 120 each at the
  least). The only split there is: a tab dragged (a few pixels first, so a click
  stays a click) follows the pointer as its look (below); along a bar it
  slides the others aside, dropped among them it goes there; over the column's bottom half (not split), that half is lit
  (`--accent` at 10%, outlined in it at 40%), and let go there, the column splits, the tab alone below; split, a half it's
  over is lit, and let go, it goes to that half's end (onto a bar's tabs, among them). What's dragged looks as the tab sits
  in its bar (picked out only if it's the one shown, never as pointed at), a hair of `--border` outline and shadow round it;
  where it was, and where it'd go among a bar's tabs, only empty room (no faint copy). One half's last tab dragged to the
  other, the column's one again, as it is when a half's last tab is closed. While a tab's dragged, a browser tab's page hides
  (it'd take the pointer from the drag).
  ⌘W, ⌘\, ⌘T and ⌘F act where the user is (`userAt.ts`): where they last clicked, typed or moved the focus. Opening a tab in the
  column, from anywhere (its button, ⌥⌘B, ⌘J; a link, a file or a preview in the chat), puts them in its half, as if they'd
  clicked it there (the user's call, Dec 23: "if the user goes to Changes tab in right sidebar it doesnt select it"). A menu or
  a dialog doesn't move them, nor does what an agent opens. Hiding the column, or going to a chat, puts them in the chat. In the
  column, ⌘W closes its tab in front (in Files, the file in front), never the chat's; under
  Settings or a dialog, nothing.
  A browser page stays visible behind a dialog, including the image viewer, or a menu or tooltip that overlaps it.
  Its last frame fills its box until the overlay closes, then the same live tab takes over. One still to come has none (it'd be
  blank, white): its box stays as it was.
  A page still loading comes into its box once it's painted (`main/browserPaint.ts`), the box the app's till then, with the cube
  in it if that takes a moment (Page loading): Chromium draws one slow to draw itself (a dev server's app) blank first, white, a
  flash over the dark theme. One that's loaded is there at once. A page on its way has its address from the start, and one let go
  while out of sight, loading again, its tab's name too.
  Changes has nothing beside its changes, at any width, so they're never squeezed: over them one bar, 36 tall, its line
  under it (`ChangesBar`): at its left two pickers, pills as the task box's are: which changes show (All changes,
  the worktree's since it was made (Line counts), at first; Uncommitted, what's changed since the latest commit; This turn,
  the chat's latest turn to change files (or the one opened from its card, A turn's edits, till a newer one ends), always
  listed, disabled (40%) till there's one; then under Pull requests the branch's, each its icon, title, number and when, one picked opening as a PR
  tab, "No pull requests" (Empty) with none; then under Commits each commit, its subject and its short hash and when), and its
  files ("4 files": each its icon, name, folder and lines; one picked, it's gone to, opened; none, "No changed files",
  Empty); at its right, 8 in, the lines
  what it shows adds and removes, all told (+N −M, `--text-sm`, `--added` and `--removed`, digits tabular, as few
  characters as say each, lowercase: 128, 1.2k). Each of a task's tabs (its Main agent's, each agent's) says its worktree's uncommitted lines (Line counts: a new agent's, none) at its end, where its × is, once it has
  some: each tab its own worktree's alone (an agent's, its branch's; never its task's, which is the Main agent's), and
  none till that worktree's status is read (one still being made has none, so a new agent never shows another's counts
  first). Both counts share one line at `--text-xs` (11), using tabular digits and the same compact numbers as the board
  (+132 −17, +1.2k −345). Their exact values are in the accessible label. The tab grows to fit the counts.
  The × appears after them, over the tab's state. Clicking the counts selects the tab.
  The bar is always there (its totals empty while they're read, its changes read as the column opens), and another scope
  picked keeps what was shown till its changes are read: nothing blanks or moves. Among a new tab's choices, Changes says
  its worktree's lines since it was made (+N −M, Line counts) right after its word, as a row's indicators follow its words. A changed file's row (its icon, its name, its caret, its folder), pointed at, has no fill of its own over the one it has (Caret), its ↗ and ⋯
  shown only then (or its menu open), their room kept; a file's name cut short keeps its end ("che…kout.ts"). Its row sticks
  at the top while its lines are scrolled past under it; folded from there, the view goes to it, its row at the view's top
  (under what's stuck over it), never left as far down as it was, in some file after it: the same in every view of changes
  (Changes, a commit's, a pull request's Files changed). Opened, folded, scrolled or gone to, what comes into view is drawn in
  that same frame, never its room alone first (no flash of blank); what's in view stays where it is as what's over it is drawn,
  or an agent changes it. A file gone to is at the view's top. A line is drawn to its 10,000th character, how many more there
  are after it in `--faint` ("… 48,210 more characters"). In Files,
  only an open file is picked (a folder opened or shut isn't); a file or a folder in its tree, right-clicked, has a file's menu:
  Open in (the editors, then Finder: a folder opened there, a file shown in its folder), Copy path, Copy relative path (what's
  picked there is the menu's alone: the folder stays open or shut, as it was), and the
  tree under them the worktree's own (Open in, Copy path); so do a file's tab there, a changed file in Changes, one in a pull
  request's Files changed where this computer has it (in the worktree on its branch, else the project's checkout: none for one
  only on GitHub), and a file's row in a turn's edits (the user's call, Dec 31: "files and folders ... you should be able to
  right click", "don't overdo it"); its tree takes 36%, as Changes' list does; an open file's
  tab has the words' own size and an × as gray as every tab's. What a chat's agent opens beside it (a terminal, a page) opens in its own
  tab's column, wherever the user is. Its side chats are always among its tabs: after a restart, or reopened from Settings ›
  Archived sidebar items, they're back in it.
- **A Markdown file** (`.md`, `.markdown`; `MarkdownFile`) opens in Files as it reads (the user's call, Dec 26: "can we make md files
  get opened as markdown rendered, and have an option to switch"), its words as a reply's, 720 wide at most, in the middle of its
  pane, 24 in at its sides. At the right of the open files' tabs, 2 in from the bar's end, a small icon button switches it: `Code`
  ("View source") to its source, in the editor, and `Eye` ("Preview") back; no other file has one. Each file has its own, kept while
  it's open, each side as it was left (its scroll, its edits' undo); closed and opened again, it's as it reads. Opened to edit
  (Changes' Edit file), it shows its source (the user's call, Dec 27: "edit file should go to code"); from a link, one to a line too,
  it's as it reads, or as it was left if it's open (in its source, it goes to that line). As it reads, it has its unsaved edits, ⌘S saves them, and ⌘F finds in its
  words. A link in it starts from the file's own folder and opens in Files, one to a heading goes to it, and a path in `code` is a
  link, as written, where the worktree has that file. The settings a file starts with (`---`) are a block of YAML; its comments don't
  show; other HTML shows as written, but a `<br>`, which breaks its line (Table). A long one is cut into pieces between its blocks (`markdownPieces.ts`), only those near the view
  drawn (Nothing freezes). An attached one opens the same, its source read-only. One with nothing in it says "Empty file" (Empty).
- **A preview** (`main/previews.ts`, an agent's start_preview): what an agent made for the user to look at, a page they open
  from its link (Link), which opens the chat whose agent made it at once, its page coming in front in that chat's column: a page of its own (its HTML, kept in the app's folder,
  `previews/<id>.html`, never in the repository) or an HTML file of the work's (with what's in its folder), served by the app
  on localhost (never `file://`, whose pages can read every file of the user's; only to localhost, nothing outside the file's
  folder, and only while that's in its chat's worktree); one outside the worktree, the user asked first (Asks), alone, never
  what's beside it (what it loads from there, its styles or images, doesn't load); or the work's dev server, its command (asked
  first, as a command is) run in its chat's worktree as that chat's background task, with `PORT` set to a port that's free as
  it starts, a new one each time. Made, it opens in a browser tab beside its agent's chat (in that chat's column, wherever the
  user is), for the agent to check; its link is its id, never its address, so no link finds another's server on a port its
  own left. A server runs till its chat is archived or deleted, its agent stops it (stop_background), or the app quits; a link to
  one that's stopped starts it again, on a free port, in the tab it was last in there (sent to its new port), rather than
  opening another. Made again with the same title by the same chat, it's the same preview, its link
  the same, its server started anew. One that ends on its own once it served reports to its chat as any background command
  does (A chat's messages); none for one that never served (its start fails, saying why), nor for its stops and starts again. When a task uses branch agents, the Main agent links
  each agent's preview (list_agents gives them), which shows as its agent's
  tab's name › the preview ("Agent 1 › Settings page") and opens beside the Main agent's chat, where the user is, when it
  tells the user of it (a branch with nothing to see, its chat); a branch's agent ends with its preview's link, as its last reply is its report.
  An empty browser tab offers the previews its chat's replies link (`LinkedPreviews`; the user's call, Dec 24), the last linked
  first, in its middle as a new tab has its choices: each a large list item, `AppWindow` 16, its own title (never the link's
  words, which are a sentence's: "view it in both themes"); one another chat made, that chat's name › its title, as its
  link says it ("Checkout flow › Checkout prototype"; the user's call, Dec 24), both in the row's color, the chat's name cut
  short first; at its right, how long ago the last message to link it was (`.list-time`, "5m ago", 52 wide at least; Andrew's call, Dec 31); ⌘ or ⇧ held, one picked opens in a tab behind, as the New tab's choices do; all as wide as the longest needs, 280 to 480. They're there from the tab's first frame, and never in one
  opened for a page. One that wouldn't open (its file, or its server's worktree, gone) isn't offered. One picked opens in
  that tab, even if it's open in another; if it can't, why (Error popup), and the list again. With none, "No page open"
  (Empty).
- **A browser tab's files** (`main/browserFiles.ts`): a page at a `file:` address reads any file it asks for, its workers too
  (Electron's GrantFileProtocolExtraPrivileges, which the app's own window, loaded from `file://`, needs on), and an agent
  drives a tab's page. So no tab loads a `file:` address: a file's page is served at `void-file://<key>/<its path>`, the key
  the tab's own, standing for what it was given: its chat's worktree, whose files load (with what's beside them: a page's
  scripts, styles, frames, fetches); one file outside it, alone, once its agent's browser_open or browser_navigate was
  allowed it, which asks first, as any use of a file outside the worktree does (Asks; Full access, unasked); or, for a file
  the user typed there, everything on its disk (the user's call, Dec 23: "everything is allowed to load"). Each file a page
  asks for is checked, as it is on disk; one its key doesn't give doesn't load ("…didn't load: it's outside this worktree",
  and the agent's told to go there with browser_navigate). One outside the key's folder by its words is refused unlooked at
  (the Mac would ask the user to let Void see it). A key is its tab's alone, and its pages': another tab's page (another
  chat's), a site in a frame of its page (which can learn its address), or a worker (whose requests the app can't tell
  apart) gets nothing by it; the agent's tools take keys out of what they give, the address bar and tab names too: an address
  shows as the file's (`file:///…`). A file given alone is served at its own path. A frame, or the tab, goes to a page under a
  key only from that key's own pages (their links and scripts: one whose frame is gone by then, no one's) or as the app loads
  it: never a site's doing (one framed in such a page knows its key; one it went to sends it back by a redirect, which the
  app's pages never send), and never as a pop-up, whose opener can't be told. Enter on an address a tab has shown (a page
  sent it there, or set it with pushState) loads it where it was shown, under the key it had, giving it nothing; a tab keeps
  500 such (a page can push more): past that, a file's address from its bar loads nothing. An agent uses its own chat's tabs only,
  and is refused another's before the user's asked anything. A tab's page may copy to the clipboard, go full screen and keep
  the pointer; nothing else it asks for (camera, microphone, the clipboard's text, notifications, an app outside opened for
  it, as `smb://` would be). Nor does it move the window, whatever it says of its own header (`app-region: drag`, as a desktop
  app's page does: `preload/browser.ts`). An upload's card shows its files as they are on disk, and it uploads those.
- **A run** (`RunView.tsx`): a read-only page in the Background tab (Running). Its bar shows ← Background › the run's
  name. For a background agent (even one the parent's turn waited on), show what it's for. A command's breadcrumb shows the same program name as in the
  list (`programOf`) in a `--font-mono` dropdown pill (`ChevronDown`, as in Picker). Click it to see the full,
  selectable command in a popover with Copy. Keep the original line breaks and wrap long lines anywhere (Code).
  The page stays in place. Escape or clicking outside closes the popover.
  At the top of a run, a line like a list item's (28 tall, 8 in) shows only the
  same state icon as the row (status in its tooltip and accessible name) and elapsed time (`--faint`, ticking while
  it runs). Stop stays on the list.
  Under it, what it did: a background agent's chat (what it was asked, then its turns, the one
  going as it's written), as a chat with no input box, kept at its bottom as it grows (its words and its tool calls' lines, its runs of calls closed at first, as a chat's are:
  the user's call, Dec 22, "why on earth do all the tools start expanded"; read again
  each second while it goes; once it's ended, a call it was still making ended too, Stopped, nothing turning). A command's is its terminal (`CommandTerminal`, xterm, as the Terminal tab's: its
  font and colors), 4 under its line, in a box of its own (on `--bubble`, `--radius-md`, its words 8 by 12 in), as tall as
  what it shows up to 14 rows, past which it scrolls in it (the page never grows), only to read. Show the whole command
  after the prompt (`$`, dimmed), as a terminal echoes it, its card and crumb keeping its program (the user's call, Dec 22:
  "even when i expand its just showing the first 2 letters which i am pretty certain is just wrong"; the program alone
  till then). Leave the output as a terminal shows it (its colors, its lines written over),
  read four times a second while it runs, following what comes while it's at its end. Opened from its card in the Background tab or its line in the chat. A background agent's stays (it's a chat); a command's is only for this run of the app:
  the app restarted, it's gone (what its report said, or check_background gave, stays in the chat).
- **A pull request's tab**: atop it, its title (`--text-xl`) and number (`--faint`), the title a link to it on GitHub
  (pointed at, underlined and the hand, its words' color as it was, as a link is), View on GitHub (`ExternalLink`, a small
  icon button named by its tooltip) right after it (the user's call, Dec 17: next to the title, not off at the right);
  under them its state, who opened it and its branches (each on `--bubble`, `--radius-xs`, as a branch's chip is, in the line's
  own font: a branch is a name, never mono, Mathew's call, Dec 31: "the branches shouldn't be in mono font"), and its lines
  (a side with none left out: Line counts). Its Changes tab can open on one commit (a turn's, a
  file under its reply picked: A turn's edits): that commit's changes, picked in its bar as "This turn".
- **The New tab**: its choices as large list items, 280 wide (less in a narrower column, 260 at least, which still has room for each one's name, counts
  and key, none cut short; Andrew's call, Jan 1), 2 apart, all of them at once (nothing folded), together in
  the pane's middle, its groups 12 apart: Side Chat (`MessageSquare`, beside a chat with a worktree) and Background
  (`Layers`, beside a chat; one open already shows, and the new tab goes; how many it has under Running, whatever its filter, right after its word, as Browser's previews:
  Count; none, nothing; Andrew's call, Jan 1); then in pairs Changes (with its worktree's lines since it was made at its right, +N −M, as its task's tabs count them) and
  Files, Terminal and Browser (with how many previews it offers, empty, right after its word: Count; none, nothing; the user's
  call, Dec 24), PR and CI (without a folder, Browser and PR alone). ⌘ or ⇧ held, one picked opens in a tab of its own behind, at its
  half's end, and the New tab stays, the tab lit in the bar, made now or there already (Andrew's call, Dec 31: "simply adds the tab and keeps the current page open"). In the middle when there's room, else
  from the top, scrolled (a short half). Side Chat and Terminal alone have a key, at their right, as a menu's entry has its own
  (`.side-new-key`, Keys; `sideKeys.ts`, `main/shortcuts.ts`): Side Chat ⌘; and Terminal ⌃` (⌘J too), the user's asks (Dec 31:
  "use the typical keyboard shortcuts"). The others have none: each had one, tried and undone (the user's call, Dec 31: "the
  keyboard shortcuts are a bit too not-uniform should just be cmd+; is ok ^` is ok"). Pressed anywhere on a chat's page, ⌘; is a
  new side chat at the column's end, the column shown; ⌃` brings Terminal to the front, or with it there hides the column again.
- **A side chat** (Side Chat, from the New tab; `Thread.role` "side", `Thread.sideOf` the chat it's beside): a chat in the column, its
  tab in the New tab's place, named Side Chat 1, Side Chat 2… (numbered among its column's side chats, oldest first), `MessageSquare`
  before its name; there at once, whole, its input box ready to type in, while it's saved (`making.ts`). A chat as any:
  saved, its messages, its input box (its model and permissions its own, at first a side chat's latest: A chat's settings), replying in its tab's chat's
  worktree, inset as a pane's content is. Not an agent: no tab in the task's bar, no row or status on the board, nothing the
  Main agent's tools list. Its × (⌘W, the column's tab in front) closes it, as a
  chat's closed (Settings › Archived sidebar items reopens it, in its column); its chat deleted or archived, or its task deleted, it
  goes too. A link to it, or a notification, shows its chat, its column open on it.
- **Plugins**: a section of Settings (the last but About): a search
  field (what's typed is searched a moment after the last key; every part as it was till the registry's answered, then all
  at once, never Added or In your other apps first; what's under it `aria-busy` meanwhile: the checks wait on it), then its
  parts, 24 apart (the first 24 under the search), each under a section label, 4 apart (no line: a divider
  is a Settings section's): Added, In your other apps, and All plugins: the curated ones, about
  30 makers' own servers on the web, picked by hand (`main/plugins/curated.ts`), each its logo; searched, those that match,
  then the registry's (none twice; more as it's scrolled to its end; a search not answered yet keeps the last one's list
  till its own comes, never a spinner in its place). Each plugin a large list item: its logo, its name, a detail (an added one's state: its tools'
  count, "Connecting…", "Signing in…", "Sign in needed", why it failed, in `--danger`; a listed one's description; another
  app’s, its source apps' icons at the right before Add), and at its right its one action as a small button, rightmost (+ Add,
  whatever it takes to add: on the web or a package, or from another app; Sign in, Enter key, Retry, Cancel), a spinner while
  it's at it, and an added one's Remove… (a trash, asked first) at the button's left. Its list is read again as any
  plugin connects, fails or wants signing in, whether Plugins is showing or not (main.tsx's `plugins:changed`: read as
  Settings is reached, while each was still connecting, it showed Connecting forever where they were done before Plugins
  was opened, Dec 20). An added one, connected, opens (its caret after its
  name) to its tools, compact list items under its name, each with a picker at its right: Ask or Allow; one not connected,
  nothing to open, is its name alone, no caret, its room kept (Caret). Adding asks first,
  in an alert ("Add Weather"; a package's, "Add Files?"), for what's needed (keys, as labeled fields) and, for a package,
  shows the command it will run (Code), its button Add, never off: pressed with what's needed missing (a key, any one of
  those asked for; a required field), an error popup says what ("Enter X-Api-Key."), its field focused.
- **Connecting plugins, in the first run** (`ConnectStep`): in the column the flow gives it, its title ("Your tools", on one line: Andrew's call, Dec 29) and
  words ("Plugins let you connect your agents to your tools and third-party accounts. You can always do this later.") as the Welcome screen's other steps have theirs (the display face; `--text-2xl` in `--muted`, 16 under); then, 32
  down and 24 apart, each part under a section label, 4 apart: In your other apps, the servers set up there, each an option
  (checked), with the plugin’s logo beside its name on a single 28px row. Show just the source app icons at the right,
  14px square and 8px apart, with accessible names. Popular shows the first six curated plugins as the Plugins page lists them.
  In onboarding and Settings, cap In your other apps at five rows plus their four gaps. Limit the fade to 8px so the
  first and fifth rows stay legible. Only the rows scroll below the heading, keeping
  Popular in view. In windows at least 760px tall, allow room for all six Popular rows. With more than five imports,
  put Deselect all (Select all when empty) at the right of the label and the selected count in `--muted` 12px
  beside Continue. Keep Continue (primary, large) in view, 32 below the list at the left. While what's checked is brought
  over, Continue, the checkboxes and Select all look as ever, a click on them doing nothing more. In windows under 600px tall,
  use 16px before and after the list, and `--text-md` for its words.
- **Setting explanations** are a line under the setting's name, `--text-sm` in `--muted` (`.setting-about`), the same way
  on every setting, never an icon to point at (the user's call, Dec 20: "nonuniform way of doing text and descriptions"; an
  `Info` (i) beside its name till then).
- **Settings** uses sentence case for section titles and their matching navigation labels, keeping proper names and acronyms
  as written. Account comes first and About last. In the nav each section has its icon (14, as a
  sidebar row's) and name, in groups a little apart (12): Account and Team; New projects to Internal prompts (Notifications right after Toggles); Archived sessions
  and Archived sidebar items; Plugins (the user's call, Dec 23: "put Plugins as the very last thing right above about/update");
  About (the redesign's, Dec 20). New projects follows Team. Each team has one Team projects list in sidebar order, including local
  folders and a single No project link even when it has no sessions (Andrew's, 0.2.46); each link shows a settings gear,
  the project name and a chevron immediately after the name. Each row is a single 40px-tall link spanning
  the card, with its gear aligned to the Team projects heading. On hover the highlight fills the row
  and the dividers touching its top and bottom edges disappear.
  Beside the navigation, the section picked, a page of its own (Page; in Project settings, every section, one under the
  other, 40 apart), in a column at most 600 wide in the middle, in rounded cards with a hairline between rows (the user's call,
  Dec 20: "no styling weirdness"; it reverses Dec 19's plain rows, no boxes or lines):
  its name, a page's title (`.settings-heading`, `--text-xl`, medium, no rule after it), then its settings in a card
  (`.settings-card`; Team's teams, each `.team-settings`, and Plugins' groups, each `.plugins-list`, cards of their own):
  rounded 12, a shade off the page (`--card`: `--text` at 3% over `--bg`), a hairline round it (`--card-line`, `--text` at
  6%, faint: the user's call, Dec 20); each of its rows the card's whole width (pointed at, all of it darkened, to the
  card's sides and its hairlines), its words 12 in, a hairline over it (but the first's), 40 tall, every row alike
  (a team's projects', a plugin's, a list's, an Add's). Every setting is one row, the same way (Dec 20: "everythings
  floating, nonuniform way of doing text and descriptions"): at its left its name, who it's for (in Project settings: a
  person, Only you; two, Syncs across the team) just after it, its value next to it in `--muted` (never at the right:
  that's for what's clicked), and under them what it's for (at most 360 wide; a folder's path, one line as far as the
  row's buttons, cut with an ellipsis there). At its right whatever is ever edited or clicked (the user's rule, Dec 20:
  "if something is EVER editable in settings (button, switch, text, folder picker) it always goes on RHS"): a dropdown,
  a switch, a field (a name, typed in where it is: no Edit), a folder's picker, a button; one edited only by others (a
  team's name for its members) shows its value in that same
  place, in `--muted`. Its box (dropdown, field, picker, button) is rightmost, every card's boxes ending on one edge; an
  icon button beside it (trash, Reset, Disconnect GitHub, Remove member) at its left, 4 from it (its
  icon 9), seen, in `--muted`, no background pointed at (the hand alone), never a ⋯ of one; what deletes asks first.
  Disconnect folder is a box of its own there, as its folder's picker is, on the page's color (black in the dark), 24 square,
  the reset icon (`DiscardIcon`), and it asks first, as Delete does: "Disconnect “proj”?", the project stops using the folder,
  its files staying where they are (the user's call, Dec 24: "disconnect folder should have black bg and be different icon
  like reseticon that is used elsewhere and shold have modal that asks are you sure like with delete"). Reset
  (an invite link's, a folder's) is VS Code's Discard All Changes, `DiscardIcon` (the user's call, Dec 20). The boxes are on the page's own color, a step back from the
  card's, outlined (`--control-line`, `--text` at 14%), 24 tall, words 12; pointed at, `--hover` over them and the hand.
  A list (members, keys, join requests, a team's projects) is under its name in its row, its rows under it; what adds to
  it (Add a member, Add a provider, New skill) a row of its own under it, at its left, not a box (the user's rule, Dec 20:
  "add a XYZ which goes under a list of things, but this should look different from RHS"), the card's whole row (the
  user's call, Dec 31: "the bg hover effect should be on the whole row ... i hover over this row and just nothing happens"):
  a + (in `--muted`) where the rows' words start, then its words; pointed at anywhere, the whole row darkened to the card's
  sides, and a click anywhere on it adds. A button at its right (a team's Delete team or Leave team) is its own, over it:
  pointed at, it's lit alone, not the row ("the whole row should light up except if you're over the leave team"). New team,
  under the teams' cards, not in one, is a button of its own, the same + and words, pointed at, a background behind them.
  A group's name over its card
  (Plugins' Added, In your other apps, All plugins), `--text-sm` in `--muted`. A folder (New projects' two, a project's):
  its picker at its row's right, its folder's icon and name in it (cut short at 220), another chosen by it or dropped on
  it; its path under the row's name, its words selectable as any text that can be (the text cursor over them; dragged
  across, or all of it by a double or triple click; ⌘C copies: the user's call, Dec 31, "should be able to select it and copy
  it"), right-clicked its own menu as the Files tree's has it, Open in, then Copy path; with none, Add folder… in its place.
  In Project settings, a section chosen is scrolled
  to 24 down, just under the page's top fade, and its sections' list follows the page: the one across the line a divider's
  height down (so one scrolled to is) is chosen, or at the page's end, the last. A link into Settings opens its page with
  what it asks for ready there (Lit). Internal prompts shows, read-only, Chat title (what titles a new chat), then the System prompt.
  Its caret after its name (Caret), it opens to the description and prompt.
  "Skills" is kept for skills proper (files an agent picks up by what they're for). Account: Email (Sign out at its right: "See you again soon, Sam.", then, with any running, "Note that
  this will stop your 3 running sessions."; the user's call, Dec 26: "logging out should interupt all the sessions". Each stops
  as by its Stop, with Resume once signed in again, and nothing starts one meanwhile, a session's schedule or a PR bot's review waiting its turn either), then GitHub, one row for all of it (the GitHub CLI on this Mac and the
  GitHub account linked to the Void account, which PR bots need to comment as Void). When connected, the row shows `@login` with
  a Disconnect GitHub icon button at the right. The confirmation reads "We'll unlink Void from your GitHub account.
  You can always reconnect your account later." Disconnect appears in red. Void signs out the GitHub CLI only if Void
  signed it in and the same account is still active. When disconnected, the row shows Not connected with Connect
  (Connect GitHub, straight to its steps). No GitHub
  Access (void-swarm's repositories): that was for reviews run in the cloud, gone from the app. New projects has no
  GitHub of its own. Default project location and Default worktree location are folders as a project's is: its picker at
  its row's right, its path under its name; a custom one, Reset at its picker's left. **Toggles** starts with Theme (System, Light
  or Dark; the user's call, Dec 21: "toggle for light mode should go at top of that block"), and lists New worktree mode after Permissions, a dropdown for
  how each task, branch or review gets its worktree. “Void's version (fast)” uses copy-on-write to include
  ignored files such as node_modules. “Git's default (slow)” leaves them out. On Windows, Void copies file by file,
  so the speed labels switch places. The faster mode starts selected (`defaultWorktreeMode`).
  **Team** starts with two adjacent Ask / Allow dropdowns. **My AI can message teammates** starts on Allow (the user's
  call, Dec 23). **Teammates can message my AI** covers both teammates and their AI agents. It starts on Ask (the user's
  call, Dec 20), so nobody else's message runs an agent unasked. Those are for new accounts: existing ones keep their choice. Each setting applies across all teams and devices.
  Each team's Members are one list under its name, each other member's Remove member at its right (owners'); its last row Add a member,
  the whole row (an Add's: it focuses the team's invite link, its outline saying so, Lit), and Delete team (an owner's, but the account's only team) or Leave team at its right (the user's call,
  Dec 20: "delete team/leave team should go in last row with add a team member but on rhs"). Its name, an owner's, a field at
  its row's right, typed in where it is (saved as it's left or on Enter, Escape putting it back); a member's, its words
  there in `--muted`. Its invite link a field to copy at its row's right (Copied over its end as it's copied); right beside
  it Lock link (`LockOpen`; locked, `Lock` and Unlock link), then Reset link, both owners' (the user's call, Dec 20: "a lock
  symbol next to the invite link"). Locked, nobody new joins with the link till it's unlocked, the same link working again
  (`lock_invite`, kept on the team); members see the lock where it is, muted, no button, and a locked link's join page says
  it's unavailable.
  Opening another team’s project switches teams before displaying its settings. Any member can revoke keys left inactive by older versions.
  **Providers** and **Plugins** each manage their own connections on this computer. They apply across
  projects and stay private to this setup. Project keys appear only in their project's **Environment** section
  while the project is active.
  Providers that require an API key include “API” in their names throughout Settings and the model picker
  (OpenAI API, Anthropic API). Each connected provider's row has its logo (Provider icon) 8 before its name, then whose account
  it is and how it's signed in ("you@work.com · Claude Max", "API key ••••1234", "Signed in by Claude Code's settings": a key or a
  gateway in its own settings file, used where it has no login of its own, and nothing else from there), under them how much of its plan's used (Usage),
  where its agent says, and Remove provider (a trash) at its
  right, which asks first ("Remove OpenAI API?", "You won't be able to use this provider's models unless you connect it again.", Remove in red), and
  removed, is gone in that frame, its models from every model menu with it (a pill showing one, the same model on another of its
  accounts, else the default model, in its place). Claude Code and Codex, till they're connected, each have a row of their own
  under those connected (the user's call, Dec 24: "each get a default suggestion row with just a sign in button cuz theyre so
  common"): “Free with your Claude account.” (ChatGPT, Codex's; Andrew's call, Dec 29) under its name, a primary Sign in at its right.
  Then, under them, Add a provider (an Add's row, the card's whole row: its + and words, hidden while adding one), which
  opens the list to pick one from, its search focused (the coding agents first, under no heading, Claude Code's and Codex's
  names each with Recommended after them, a Count, one that's there already with Connected; then Popular, then All
  providers; each its logo before its name, as a connected one's row has it, its name's first letter on a square where
  there's none (Provider icon; the user's call, Dec 31: "put a logo next to all of these"); its search's ×, as Escape, goes
  back), then the one
  picked's ways of signing in (its back button, as Escape, goes back to the list, what was typed dropped; Connect, a
  primary button, alone, at the left under what it takes: no + while one's being added, where it'd read as Add
  provider). A coding agent's (Claude Code, Codex, an ACP agent) uses a primary Sign in button in its place, no words over it: connected at
  once if it's signed in on this computer, else once its own sign-in's done, which the app runs as the user would (Claude
  Code's `claude auth login`, Codex's app-server sign-in, an ACP agent's `authenticate`), its page in the browser; meanwhile
  a Waiting line (Connecting, then Waiting for your browser) where Sign in was, and Cancel a line under it (the user's call, Dec
  24: "one line below the spinner instead of to its right"), both from the edge Sign in was at. One that signs in
  only in a terminal has it run in a run's terminal box (A run) over them, 12 rows, typed in, focused (Waiting for you to
  sign in). Why one couldn't be connected is said once, in its popup ("Couldn’t connect Codex"); signed out, a reply's
  popup says to sign in again there, "Settings › Providers" a link to the agent's Sign in (Lit).
  **Several accounts**: Claude Code, Codex and any provider with a key can be connected more than once, each account a row, and a
  provider in the model menu, of its own (`shared/providers.ts`). Add another account (`UserPlus`), at the left of the trash on
  an agent's first row, signs in to one, in a row under it while it goes on (“Switch accounts in your browser first.”); picked in
  the list again, or another key typed, it's another account too (“Adds another account beside the one you have.”), never in the
  first one's place. The same account again isn't added twice. The first is the user's own login on this computer, left
  signed in as it's removed here; each other's is in a folder of its own in Void's data (`accounts/`), gone as it's removed. A chat put on another
  account starts a conversation there, told what's been said.
  **One that's lost** (signed out, its program or its runtime not there, its key gone from the environment) without being removed
  here stays where it was, and its models stay, disabled, a chat on one never put on another provider's (Andrew's call, Dec 24:
  "just gets disabled instead of disappearing and picking something else"); never faded (Mathew's call, Dec 31: "in place never
  disabled but make sure to keep everything andrew added"): its words say why, in `--danger` under its name (Signed out, Not on
  this computer, Not running, Not connected), an agent's Sign in rightmost. Only what an agent says for sure counts: a
  check that's too slow, offline or crashes changes nothing, and one that was here is asked twice before it's taken for signed
  out. It's looked for again as it's shown (a minute apart at most) and as a chat on it is written to, and is back by itself once
  it's there. Claude Code and Codex
  come with the app (its chip's of each, in its resources), nothing to install: the Agent SDK's Claude Code and OpenAI's
  Codex CLI (npm's `@openai/codex`), each always the one run (`bundledClaude`, `bundledCodex`), whatever else is installed. Each
  new one has a pull request of its own (`.github/dependabot.yml`: Claude Code's the day it's out, Codex's after a week), which the
  checks that run the real ones, on the Mac and Windows, pass or fail (Andrew's ask, Dec 26: "make sure that works and stays
  updated"). The rest are the user's to install: looked for on PATH and where their installers put them, on Windows as the .cmd
  files they are there (`acp-specs.ts` candidates).
  Both work with the app's tools in place of their own, but for one: their web search (the user's call, Dec 24, as Conductor has
  it), which runs on the user's plan, asks nothing, and shows as an API key's model's does ("Searched the web for …", opening to
  links to what it found; a page Codex opens with it, "Read <site>"). Codex's runs in a program of its own, which the app comes
  with too (`codex-tools.ts`). The notes Claude Code keeps for itself about a project stay
  out: no other model has them, and nothing in the app would show they're there.
  New Codex chats keep their resumable history in `$CODEX_HOME/void` (usually `~/.codex/void`), outside the Codex app's
  chat list. Each turn uses the current Codex login in memory. Sign-in and token refresh stay with the original Codex
  profile. Older chats resume in their original profile so they keep their full history.
  Toggles uses switches for on/off settings and dropdowns for other choices.
  **Default model** stays in place while no provider offers a model, never disabled: its pill says No provider yet, and
  clicked, it opens Providers' list to add one, its search focused, as Add provider does. Permissions shows the latest
  choice of Ask or Full access (a new install's, Full access), as in the task box (A chat’s settings).
  **Credit Void on commits** is on by default. Turn it off to stop adding `void-editor` as a
  co-author on agent commits and the first commit in new projects.
  **Trust projects in Cursor**, under it, on by default, is there only once Cursor's a provider. Cursor won't start in a folder it
  hasn't been told to trust, and each session has a new one: on, it's told to trust a project's (Andrew's call, Dec 26, as Orca
  does), which lets it run the hooks the project comes with. Off, a chat on Cursor says where to turn it on.
  Then While agents are running, Caffeinate (at first) or Don’t caffeinate: caffeinating, the
  computer doesn't sleep on its own while an agent's at work (its reply going and not waiting on the user, or a background
  agent of its), as `caffeinate` keeps a Mac awake; its screen still sleeps (`main/caffeinate.ts`). Then Search engine
  and Analytics, a switch, on (sharing) at first; off, its privacy mode.
- **Archived sessions** (`Archive`): newest archived first, by title, its worktree after it in faint small text (project ›
  worktree when more than one project's listed). Its tabs underneath in tab order, marked by `CornerDownRight` (14, muted),
  their worktrees in the same column. A tab archived on its own names the session it's under. One that
  archived itself says "Archived itself", first in that text (Agents). One Restore (`Undo2`) and
  Delete (`Trash2`) per group: the whole session and its worktrees, never another session using the same folder. Delete
  asks first and includes earlier closed tabs, side chats and background agents; Restore leaves those closed.
- **Archived sidebar items** (`PanelRight`) follows Archived sessions. It lists side chats and background agents closed
  on their own while their parent is open. A muted 14 icon follows the title by 6, with a tooltip: `MessageSquare` for
  “Side chat”, `Sparkles` for “Background agent”. Each row has Restore and Delete. Both archives have Delete all by
  their headings when not empty.
- **About** follows Plugins at the bottom of Settings. Void version shows the running version. Check for updates
  shows Checking… and then Up to date if there's no newer release. When there's an update, the row shows the download
  status (“Downloading 0.2.53… 42%”, its digits tabular; on a Mac then “Preparing 0.2.53…” while it's unpacked and its
  signature checked), Check for updates waiting beside it (never dimmed: checking or downloading, a click does nothing more,
  the status saying what's under way), then the version that's ready to install, with Update. Update,
  here and the sidebar's (a round button over Settings), is offered only once it's ready, and a click never waits on a
  download or on preparing: it restarts at once (the user's call, Dec 22: “the long loading is really bad and
  unacceptable”). If installation fails, both the sidebar and Settings show “Couldn’t update” and let the user retry.
  Void checks for, downloads and (on a Mac) prepares updates in the background at launch, when reopened, and hourly. A check
  GitHub doesn't answer within 30 seconds, or preparing that takes over 5 minutes, fails and is tried again later. If the launch
  check or download fails, Void retries once after a minute. Choosing Update asks GitHub, for 3 seconds at most, only whether
  the release has been withdrawn since (offline or slow, what's ready goes in, as on a quit); a newer one that shipped
  since is fetched after the restart. Withdrawn, it says “This update is no longer available.” One whose installer went
  since is prepared again behind the scenes, Update back once it's ready. A prepared update that a newer one replaces, or that's withdrawn, is taken back, so
  it can't go in as Void quits; one that can't be (its installer won't go, or it's still being prepared) calls a quit off,
  before any session stops, with an error (“Void couldn’t cancel an update that was withdrawn”, “Quitting now could
  install it. Try quitting again in a moment.”). On a normal quit, Void installs a prepared update without waiting for the
  network. Neither Update nor a quit asks anything of sessions running (Mathew's call, Jan 1: "updates shouldnt have a warning
  about X active sessions it should just interrupt them"; till then, Andrew's Interrupt and Update, Cancel its default): their
  progress is saved before the restart, what it cuts off resumes by itself once Void has (Interrupted), and what was asking the
  user is still asking (Asks).
- **Teams**: the word is always team, never org (the database's tables keep the name orgs). A new account starts as the
  owner of its own team, "<first name>’s team" (Mathew’s team). Each account can have 20 teams it created, including that one
  (Settings › Team, New team). The same limit applies to every plan. Joining by invitation uses no slot.
  On a paid team, membership starts after the payer approves the request. Void selects a newly joined team
  when the window regains focus, when Settings opens or during the next membership check in Settings.
  Every task is in the team it was made in (the one shown then; an agent's,
  its task's), and the app shows the team shown's tasks alone, yours and the others' alike: every board, the
  sidebar, a task's page. Switching team shows that team's. A task with none (made before tasks took a team, or signed
  out) takes the team shown when it's next known.
- **Team limits**: Solo use is free. A second person messaging the AI starts seven days of unlimited sync for
  everyone on the team. When the week is over and the team has sent ten messages across all tasks, including
  trial messages, the next shared message opens the upgrade alert. Chats and replies continue locally. Previously shared
  messages stay visible. Sync catches up after upgrade, including replies, without asking the AI again.
  Private and archived tasks stay off the team. The alert’s price row (`.team-quote`) uses a bubble
  background and shows the full seat count beside the team’s monthly total, e.g. “3 seats” and “$40/mo”.
  Upgrade to Team opens Stripe Checkout in the owner’s browser. For other members, View team
  opens Settings › Team and highlights the owner. It sends no message or request.
- **Message authors** appear beside the bubble, never inside it, including queued messages and interruptions
  (the user's call, Dec 19: "the user's name should obviously not go in the chat but in the side like is standard
  in 100% of every single chat app"): the same initials circle as on the board (`Avatar` in `.message-sender`), 8 past the
  bubble's right edge on its first line's middle, out in the margin past the chat's column, taking no room from it: the
  bubble ends at the column's edge as one without a face does (the user's call, Dec 19: "the person's name icon should go
  outside of the message in the margin space outside of the main box, not taking up space"); its row reaches 28 into the
  margin so the face is drawn inside it. A chat too narrow for that margin (under 732 wide: the column 28 from the
  scrollbar) keeps the room beside the bubble instead. It shows the full name on hover.
  On the session’s computer, a teammate’s message has no Edit or Remove action. Someone reading the shared
  session on another computer sees all known senders, including the session owner. A teammate’s text is always literal,
  even when it begins with `[agent report]` or `[terminal]`.
- **A chat's messages**: what a task was asked is its first message, a message as any
  other (`.message`: a bubble, every line, as typed; past ten lines, folded there as Claude's are, fading out into the
  bubble over its last two lines, See more under them, a ghost button, opening it all, See less folding it again, measured
  before it's drawn so it never shows unfolded first), the name typed with it in the task box atop it, bold, no bigger
  (`.message-title`; the agent gets it first). The agent gets the user's words as typed. Message IDs are internal,
  for editing and sync. Every agent a chat's agent starts with
  start_background_agent is a background agent (in words the user sees: none's called a subagent; Agents). A command its agent ran in
  the background (bash's run_in_background) reports the same way when it ends on its own: "[agent report] Background command
  "npm test" failed (exit code 1)" (finished, with exit code 0; was killed, and by what signal, if one ended it), then its
  id, all of its command if that line cut it short, and the last 30 lines of what it printed (no colors, its
  project's secrets hidden); a preview's server too, once it served (A preview). The chat shows a `SquareTerminal`
  report in the tool group. CI and PR bots an agent waits on (watch_checks, `main/agent/checks.ts`) is as a command in the background:
  its line and row say “checks”, its page how they stand, Stop ends the wait, and its report's line is whole (“Checks on
  #12 finished: 17 passed, 1 failed”), opening to each that failed and what each PR bot said, as this computer has it, whatever GitHub says yet. Asked once they've finished, it's a line, “Read the checks”,
  opening to the same. Every chat waiting is one request to GitHub every 30 s, and no chat waits on that request; the app
  restarted, it goes on waiting (a command's gone). A command that runs away (an agent's, in the background or not, or a preview's server: past 256
  processes, or half the computer's memory, counted every 5 s, `main/runaway.ts`) is stopped at once, all of it, the end of
  what it printed saying why ("[Stopped by the app: it was running 412 processes using 19.6 GB, past its limit …]"), so
  one can't take the computer down (a dev server once spawned thousands of workers, 156 GB). A command's watched till
  nothing it started is left, not just till its first process ends (a dev server outlives the npm that started it):
  stopping it (stop_background, a preview made again, its chat archived) stops what's left too, asked to end, then made to 5 s
  on if any of it's still there; and what's left ends with the app. A command the user runs from a reply (a one-line ```bash block's ▶) is typed into the terminal beside
  the chat, never into a command running there (Couldn’t run the command, "The terminal’s running a command.", instead). The
  terminal's shell marks where each command's output starts and ends (OSC 133's C and D, from its own hooks, the user's
  startup files read as before: zsh's through a ZDOTDIR of the app's whose .zshenv puts theirs back, bash's through an
  --init-file that reads its startup files as a login shell would; `main/shellMarks.ts`). Once one run from a reply ends,
  its chat has a message of the app's, "[terminal] Ran npm test in the terminal (exit code 1)", then the last 200 lines of
  what it printed, as the terminal showed them. The result starts a reply immediately on success or failure. If the agent is
  already replying, the result waits for that reply to end. A stopped chat stays stopped. No report for what the user types in the terminal, nor from a shell that
  doesn't mark commands (fish, PowerShell, bash before 4.4). The chat shows a line like an agent's report (`Fold`,
  `.terminal-ran`: `SquareTerminal`, "Ran npm in the terminal", its exit code too unless 0) that opens to the full command
  and what it printed.
- **Resetting to a message** (`UserBubble` `ResettableBubble`, `main/edits.ts` resetChat; the user's calls, Dec 23: "get rid of
  edit message ability for already sent messages ... get rid of the pencil, replace it with this reset button"). A chat's
  message the user typed has Reset (`RotateCcw` 14, a small icon button, "Reset to here"), with its Copy before it, right
  under the message at its right, shown as it's pointed at, their row kept. Messages sent one after another sit 2 apart, as a
  queue's do (the user's call, Dec 23: "spacing should be same as in queue if user sends messages one after the other"), and
  each with the next right under it has its buttons at its left instead, as a queued message's are, the stack's last keeping
  them under it ("buttons should normally go immediately below messages, except if in stack the non-bottommost ones should
  get it to the left").
  Before its buttons, when it was sent (`MessageTime`, `sentTimes.tsx`: as saved), `--text-sm` in `--faint`, its digits tabular, as a row's
  time is, shown with them as the message is pointed at or one of them has the keyboard's focus, its room kept so nothing moves: "3:10 PM"
  today, "Mon 3:10 PM" in the six days before, else "Dec 3, 3:10 PM" (the user's call, Dec 31: "messages should say when they were sent,
  when you hover, to the left of all of the buttons"); a stack's above, out to the left of its buttons.
  Pressed, nothing asked, the chat goes back to before it: it and everything after it taken out, a reply going stopped first;
  its words and files go back in the input box, above what's typed there, never over it, with the user's own messages still
  queued after them (a blank line between). Only messages: the worktree's files stay as they are ("should not affect files
  just messages"). What someone else sends as the reply's stopped stays, for the next turn: a background command's or agent's
  report, which waits for the reply to end, another chat's or a teammate's message. Its agent's conversation had what's taken
  out, so the next turn starts a new one, the chat so far quoted (every provider alike). At the chat's end, at the right, "Undo
  reset" (a link, `.reset-undo`) brings it all back, and the agent's conversation, taking its words out of the box if it still
  starts with them, the chat at its very bottom with it in the frame it's drawn, wherever it was scrolled (the user's call,
  Dec 24: "when u clcik undo reset it should scroll u down to very boottom"); it's there till anything's added to the chat. A message edited before this keeps its Undo edit.
  Stop, while a turn's one message is the user's, nothing sent into it or queued since, and it was sent 5 s ago at most (the
  user's call, Dec 23: "the stop button shouldn't reset it if it's been running for more than 5 seconds"), resets to that
  message, as its Reset
  would (the user's call, Dec 23: "if it's the only message in the turn nothing in queue or sent then pressing stop buttpn
  should count as if I pressed reset button on that message I sent"), but with no Undo reset ("if stop button resets it it
  shouldn't say undo reset"); Escape in the box too, as it's Stop. A chat's first message is one too: Stop leaves the chat
  empty, its words in the box, from the frame it's pressed, though the chat's still being made. With the user's messages
  queued, Stop sends them now; otherwise Stop stops. However early it's pressed (its agent still starting), Stop is never a
  failure: never Interrupted (`endedByStop`). A stopped chat, no reply going, shows no call going, its saved copy
  on its way or not. Every change the page makes is drawn in the frame it's made: the state's observers are told at once
  (react-query's scheduler a microtask, not a timer's tick).
- **Editing a message** (a chat's before Dec 23; `UserBubble`, `main/edits.ts`): a message the user
  typed, including an answer, has a pencil under it (`Pencil` 14, a small icon button, `.message-edit`). Agents' reports, commands' output and files sent
  without words have none. Copy and Edit sit on the right.
  The buttons sit 4px apart and 4px below the message. Copy
  (`Copy` 14, `.message-copy`) copies the words as typed, with the title on the first line when present. A check in
  `--added` confirms the copy for 1.5s. Both buttons appear on hover, with
  their space kept while hidden (Hover buttons), no tooltip. Any message the user typed has its Copy, one they can't edit
  too. Their row is as tall as they are whether they're there or not, so nothing under the message moves.
  The message and its row sit at the column's right and size to fit the words, however few, at most 85% (the user's call,
  Dec 19: "it should always fit to the message if its small"; it was at least 160px).
  On the latest prompt, while the agent is still Thinking and hasn't written or called a tool, the pencil stops the
  reply and puts the prompt and its files back in the composer, ahead of any draft. Focus the field at the end and
  wait for Send. A message with its own Undo edit stays editable in place so that history isn't lost.
  Otherwise the pencil opens the editor in place at the original bubble's width (growing only with a longer draft, or to fit
  Cancel and Send in a short one), its files atop it just where they were, each with its × (Attachments: files dropped while it's the box they're for are added), its words where they were, nothing atop them moved, in a field focused at their end.
  The original bubble width is the minimum while editing. The box grows with the draft up to 85% of the
  current column, then wraps. The bubble extends into the space reserved for Copy and Edit so the messages below stay put.
  Cancel sits to the left of Send inside the bubble at the bottom right, 4px below the field. Both buttons are small (24px tall),
  4px apart. ↩ sends, ⇧↩ is a new line, Escape cancels.
  While it's edited, what sending it will take away is dimmed (`--dimmed`): everything after it, including a reply in
  progress, except messages waiting to be steered in. Nothing is crossed out or hidden. Sent, the chat goes back
  to before it (what came after it gone, a reply going stopped first, what waited to be steered in left waiting for the
  next) and it's sent again as edited, with its files as its edit box left them and its name (neither words nor files, Send
  is off), and its reply is asked for. The worktree's files stay as they are: an edit never rewinds them, and nothing's
  asked (the user's call, Dec 22: “dont allow rewinding of the code”). While the edited message
  is the last one the user typed, keep Undo edit (`.link`, `--text-sm`) visible 4px below the bubble at its right edge,
  with Copy and Edit on the same row, 8px to its left. It brings back the chat as it was before the edit (a reply going
  stopped first), the files as they are. Undone, the message before has its Undo edit, if it was an edit too. Nothing else
  of an edit's: no arrows between versions, no versions kept but that one.
- **A turn's edits** (`TurnEditsBlock`, `.turn-edits`, `main/turnEdits.ts`): if a turn changed files in its chat's
  worktree, show a card at the end of the reply the moment it finishes, never while it's running. Compare the turn's
  start and end checkpoints: as a reply to a message starts, the chat's worktree's files are kept, as Conductor keeps them,
  in a commit of their own on a private ref of the repository's (`refs/void/checkpoints/<chat>/<commit>`,
  `main/checkpoints.ts`: its tracked and untracked files, not the ignored ones; its branch's history untouched), never put
  back. Command edits count too; a file edited and then put back doesn't. A turn that called no tools takes no end checkpoint.
  What git brings in as it goes isn't the turn's (`main/gitMoves.ts`): a merge, a pull, a rebase, a reset or another branch
  checked out changes files too, to what's committed elsewhere. A turn that only merges has no card. What it resolves or fixes
  by hand in a merge is its own. A file ignored since the turn began isn't listed, there or deleted. HEAD's log keeps whole
  seconds: of the moves in the second the turn began, those from where HEAD left the commit its checkpoint is on are during it.
  One card per message the user sends: a turn that only reports set going (a background command's, an agent's) goes on
  from the card of the reply before it, counting from where that began, and the card moves to the end of the reply's last
  part. Not where files changed between them (no turn's): a card each.
  The card is a box under the reply (a hairline of `--edge`, `--radius-lg`, no fill), open from the start, no line inside it
  (the user's calls, Dec 22: "should start autoexpanded ...", "no dividder line"). Its head's arrow, right after its words,
  the sidebar's project arrow (`.row-expand`, `ExpandButton`: What folds,
  pointing down while open), folds all under the head away and back; only it does (the user's call, Dec 23: "a little
  dropdown arrow to the immediate right of modified N files text and clicking just that arrow should collapse/expand
  everything below it ... use same arrow we use type styles in sidebar"; its background from Dec 27, as every other's).
  Every row is one button, 30 tall at least, 4 in from the box's edge, its words 10 in, filled across with `--hover` as it's
  pointed at ("EVERY row should be interactible (clcik anywhere = interact) with a bg hover effect"): its head, “Modified 3
  files” (what was done first, in `--text`, never bold; the user's call, Dec 23: "Changed X files -> Modified X files"), and the
  totals at its right, no See changes in it (the user's call,
  Dec 23: "why is the see changes still ... present and that row isnt hoverable anymore"); clicked anywhere but its arrow, it opens the
  Changes tab beside the chat on the whole turn's diff (scope “This turn”, the end checkpoint with what the turn counts from as
  its parent). A turn's edits have no Undo (the user's call, Dec 22: “it's
  unnecessary and adds complexity”). Then its first four files; with more, a last row says **See more** (in `--muted`, where
  the files' names start; nothing more said, never “2 more files”), which lists the rest under them and then says **See less**,
  which hides them again. Clicked, See more (or See less) keeps looking pointed at where it went, and nothing else around it
  does, till the pointer moves (`holdHover`), as every See more does: a long message's, a board part's, a project's in the
  sidebar (the user's call, Dec 23: "when u clcik see more in places, it shoud carry the hover over to the see less so its
  clear"). Each file's row: `FileIcon` 14, its name, and its line counts at the right; never its folder (the user's call,
  Dec 23: "the lists of files shouldn't have the file path desc next to the file names"), nor that it's new or deleted (Dec 22). Lines added and removed are a column each down
  all its rows, the head's too, a row with only one kind its number in the middle of the two. Hovering or focusing the head or a
  file's row preloads the turn's diff. Clicking a file's row opens Changes directly at that file.
- **Adding attachments** (`AttachMenu`): a + at the left of the chat field (`PlusIcon` 16, its lines 2, `--muted`, on an
  icon button's rounded square, as big as the mic and Send: Add files) opens Add file or folder (`Paperclip` 14, ⌘U), and
  Schedule and Triggers under it (Add files). Windows and Linux offer Add file (Ctrl+U) and Add folder
  (`Folder` 14) separately. In the board's multiline box, the + starts the controls row below the text.
  The picker leaves the draft in place. Pasting files or a screenshot into the field or a message edit adds their cards.
  A folder picked or dropped has a `Folder` 16 icon and carries only its path. Its contents stay on disk.
- **Attachments** (`FileCards`, `attachments.ts`): a file sent with a message, or to be, is a card (`.file-card`, 56 tall,
  `--radius-lg`, a `--border` line round it), the same in the input box (new task's and chat's), in an edit box and in the
  chat: an image is itself alone, cut to cover the card (56 to 120 wide, as it's shaped), nothing of its name or where it
  came from; any other file, its icon (`FileText` 16, `--muted`), then its name (`--text-sm`, cut short) over where it came
  from (`--text-xs`, `--muted`, on one line, cut short at its start so the folder it's in shows: …/shelves/plans): a file
  dropped, its folder, the home folder as ~ (`~/Desktop/notes`); another agent's chat, `Claude
  Code chat`; where that isn't known (a file sent before it was kept, or dragged from a page, on no disk), `Local file`. 160 wide, 10 in, on `--bubble` (inside a message's bubble, sent or edited, on `--raised`, a step lighter than
  the bubble); pointed at, `--hover` over that color, so it only shades, never turns a color of another kind. In a row, 8 apart: over the input
  box's words; in the chat, atop the message inside its bubble, 8 over its words, as in its edit box; a message of files
  alone, just the row, at the column's right as a message is. Where it can be taken off (the input box, an edit box), its × is a circle on
  its top-right corner, 6 out over it (20, in its card's color, a `--border` line, `--shadow-sm`, `X` 12), shown as the card's pointed
  at (Hover buttons); pointed at itself, `--hover` over that color, still a solid circle. Clicked, an image opens over the window (`ImageViewer`): the window dimmed as under a dialog
  (`.overlay`), the image as big as fits 48 in from its edges (never bigger than it is), on whole pixels, `--radius-lg`,
  `--shadow-lg`. Transparent pixels show the dimmed window beneath the image. The image grows out of its card (240ms, eased) from the card's
  place and crop to the whole image. The card's own image stays hidden while it's open. This fit is 100%. It zooms only
  as the user zooms it: a click on the image does nothing, under the plain arrow (no zoom-in cursor). Pinch, or turn a
  mouse's wheel, to zoom at the pointer (up to 800%). Swipe two fingers on a trackpad, or drag, to pan a zoomed image,
  stopping at its edges. The bar's + and − (or those keys) zoom at the center; the percentage or 0 fits the image. Button
  and key presses ease over 160ms; pinching, scrolling and dragging follow the hand. Clicking
  the backdrop, Close or Escape shrinks the image back into its card from wherever it is (it fades if the card is gone)
  and returns focus. With less motion, all changes are immediate. Right-click an attachment, a tool thumbnail or the open image for
  Open (a card or a thumbnail, as its click does), Show in Finder (an image an agent read from a file on this computer), then Copy image
  and Save image…, their keys at their right. This menu opens above the viewer. Copy image puts the full-size image on the clipboard,
  including transparency. Save image opens the system file picker and saves the original bytes in their original format.
  A local file larger than 20 MiB is linked to its original on disk. Its card shows `FileSymlink` 16, the file name and
  “Linked file”. Hover shows the full path. Clicking reveals it in its folder. Other files open read-only in the Files tab.
  Files dragged
  over the window go to the box they're for, marked as they're over it (an input box's border in `--accent`, an edit box a
  line inside it in `--accent`): the one with the keyboard's focus; else a message being edited; else the one last typed in;
  else the first on the page, of those shown. Files of any type can be attached. A dropped folder isn't read.
  Text dragged is left alone, to drop into a field. For linked files, the chat saves the path and a signed identifier
  for the selected file. In-place changes apply immediately. Moving or replacing the original requires attaching
  it again. For smaller files and files with no local path, the chat keeps a snapshot of the bytes as a data URL.
  Short text and supported media go directly to the model. For other files the agent gets a name and ID.
  In any chat, including one without a folder, `read_attachment` reads the selected file by ID in chunks of UTF-8
  text or base64. This requires no shell approval and grants no access to other files in the folder.
  Agents with shell tools can also request a path for a command. Normal command approvals still apply.
- **Drafts** (`composerDrafts.ts`, `main/composerDrafts.ts`): what's typed and attached in an input box and not sent, a
  chat's (side chats' too) by the chat, the board's by its team, project and worktree (a project in two teams has a draft in
  each: what's attached in one team's board isn't in another's), is kept in the app's data folder
  (`composer-drafts/`, a file each, its images as data URLs, never in the page's storage), written as typing pauses and as
  the app quits. After a restart, an update's too, each box has its own from its first frame: read before the window draws.
  Sent, or emptied, it's gone; so is a deleted chat's, and at start one whose chat is gone (a board's is kept: its
  worktree's folder isn't looked at then, as one on a stuck drive would hold up the start). Moving the board's box to
  another place takes its words and files along, and what's attached goes to the box it was attached in, whatever's
  shown once it's read. Earlier versions kept the board's words alone, in the page's storage: taken in once, as the team
  shown's, with one team at most (with more, dropped: whose board each was typed in isn't known).
- **Sending while a reply goes: two queues** (`Steers`, `main/queues.ts`, `main/steering.ts`; the user's calls, Dec 23).
  With no reply going, a message goes at once, as ever. While one goes, what's sent waits in one of two queues, each message
  its own, never joined to another or to the prompt ("messages should be indepedent and not concatenated"):
  - Enter: the send-now queue. It goes 10 s after the newest of it came (Steer.queue "now"; "make queue time 10s not 5 For
    everything") into the reply going, taken in at its next step as another's message is (its loop's next step, a tool's
    result, or at once: whenever its agent takes input as it goes, AppState.steering); nothing's stopped for it (the user's
    call, Dec 23: "it should operate like a stanard cjhat and not need some weird response shit": a reply stopped for it left
    the agent's own record a reply it never wrote, "No response requested.", which it then apologized for; Andrew's too, Dec 25:
    "i dont want interrupt mode only now", over his "lets just do interrupt mode only for now" of Dec 22). Its turn ending
    before it's taken in, it goes as the next. An agent with no way in as it goes (Cursor) leaves it queued, its Send now there,
    till its turn ends, as Orca, Conductor and T3 Code do (Andrew's call, Dec 26, over ending its turn between its calls and having
    it go on); which have one, and how, is in [docs/README_api.md](README_api.md). Its wait is never shown ("the 5 second counter tthing
    shouldnt be visible to user"); pointed at for the first time while it waits, the queue's wait begins again ("send now queue
    should reset timer again if users mouse moves over the queue the first time it moves over only").
  - ⌘↩ (Ctrl+Enter off a Mac): the later queue, the canonical one. It goes once the reply's turn has ended, the AI
    completely stopped (Steer.queue "later"); a turn interrupted for the send-now queue isn't that end: it waits for the
    next one's.
  - Sent now, by a message's **Send now** or the pair's **Send all** (below), or by Stop, which sends all that's queued, and
    what was sent with Enter that the agent has yet to read (it's in a long call): at once, whatever the agent's doing (Andrew's,
    Dec 26: "does Send now even do anything right now?", as it went in at the next step too; "can we make sure all the big
    providers - claude, codex, cursor, and the others - can properly be both steered and 'Send now'ed"). The same for every agent
    ([docs/README_api.md](README_api.md)): what it's doing is cut, a tool's call as it runs too, which ends Stopped (a message it was sending, as what became of it, which it's told), and it answers them
    next, in the same reply (`Steered.cutIn`), told what it had written if that's cut off, and, before them, what it had been given
    and hadn't read: cut, an agent can lose that. An API key's model's reply is stopped, as Stop stops it, and the next answers, as
    is an agent's that isn't cut within 5 s (`interruptFor`).
  As the queues wait, the reply's shown going on, its activity line saying what it's doing; once the send-now queue goes, its
  messages are shown sent (Steer.sending) in the same frame, the reply going on; sent now (Steer.atOnce), what it was doing is
  shown stopped in that frame, Thinking till it answers. The agent
  waiting on the user's answer (a question, a message's draft, a plugin), the AI isn't running: Enter's message puts that
  question away and goes at once, shown sent from the frame it's sent, into the reply with what the question then says (the
  user wrote instead, their message next), so the agent reads both together; ⌘↩'s leaves the question up, its turn ending once it's
  answered, and goes then. A stopped turn says no more, whatever its agent: what it streams as it winds down isn't kept.
  At the chat's end, under all that's been said, the send-now queue's messages, each its own bubble in the order they came,
  then the later queue's, a queue's 2 apart, almost on top of each other; the later queue's grayed (`--dimmed-more`), so it
  reads as sent later (Mathew's call, Dec 31: "should be slightly fainter, more so"), the send-now queue's as a message sent
  is (Mathew's call, Jan 2: "messages in send now queue shouldn't be grayed out"; a little grayed, `--dimmed-less`, from the
  user's call, Dec 23, till then), what's under them as it is. Under them all, always shown, one pair of icon
  buttons (`.icon-button.small`, 2 apart, their words their tooltips) for all that's queued, both queues' (Andrew's calls, Dec 23:
  "just have 1 pair of buttons that appears after all the queued messages", "icons with tooltips"; Dec 31: "queued messages
  go with the 2 icons", over a Cancel above and Send above in words under each queue): **Edit all** (`Pencil`), which takes all of it out
  and puts it back in the box, and **Send all** (`ArrowUp`; Mathew's call, Jan 1: "it should say Edit all or Send all"; Send all
  now from Dec 31 till then). Of several, each, pointed at, has its own pair at its left,
  **Edit** and **Send now**, it alone (Dec 31: "make it so individual ones can be sent now too, using icons on the left"). One
  message alone has just the pair under it, named **Edit** and **Send now**. Back in the box, it
  goes above what's typed there, never over it (all of it in the order it's shown, a blank line between). Nothing to reorder.
  Sent, they keep their look: the user's messages one after another, sent, being sent or queued, sit 2 apart ("when a stack
  of messages in a queue sends it should appear ... with the same layout/spacing").
  A chat's input box says “Send a message”, and while a reply goes “Send a message, ⌘↩ adds to queue” (Ctrl+Enter off a Mac;
  the user's calls, Dec 22: "instead of steer or reply just say in both cases Send a message, cmd enter adds to queue", "if
  agent isn't running doesn't make sense to say add to queue thing"; Mathew's, Dec 31, after a few hours of "⌘↩ sends when
  done": "cmdenter adds to queue is ok to say"). A board's task box and a teammate's chat keep their own words:
  there ⌘↩ queues nothing. Stop with messages queued, or sent and not read yet, sends them all now, as Send now does; Stop again
  stops it. The
  app quitting, crashing or stopped with messages queued, they count as sent (the user's call, Dec 23): kept as they're
  queued, they're sent as it starts again, in their order (`steering.ts` sendLeftOver), and the reply the quit cut off goes on
  and takes them in (`resumeAfterQuit.ts`).
  Running counts and the activity line follow the latest message immediately. Messages scroll with the conversation and
  use the usual spacing, with no queue animation. If a save fails, the unsent text and files return ahead of your draft.
  Enter's messages, those from other chats, agents' reports and the app's own steer a reply without stopping it, taken in at its
  next step where its agent can, else on the next turn ([docs/README_api.md](README_api.md)). What the app tells a chat that asks for
  nothing (`Message.quiet`: a move's line, Moving sessions) goes in the same way, but never has a reply go on, nor starts one: not taken in by its end, it's in the
  chat then, for the next turn; the reply cut off, it waits for the one that goes on with it.
  Each accepted message appears where it joined the conversation. When a reply
  finishes, stops or fails, the remaining messages go in order into one follow-up, each its own, the send-now queue's before
  the later one's (but for a turn interrupted for the send-now queue: the later one waits). An edit leaves pending messages for
  the replacement reply. Archived chats save them without replying.
- **The team switcher**: once there's an account, at the sidebar's top, a row with the team picked's letter (`.mark`) and
  name, and `ChevronDown` (12, `--muted`) right after the name (Andrew's call, Dec 28: Caret; `ChevronsUpDown` at the row's right till then); it opens a menu under it, its left edge at the row's, as wide as what's in it (200 at least, not the row's width) of the account's teams (Owner, `--faint`, beside
  those they own; the one picked by its background) and, after a separator, Invite people…, which opens its dialog
  (Invite people). Another picked, the one before it stays, its board too, till that one's is read; after 0.4s, `LoaderCircle`
  (12, spinning) is in the arrow's place till then. The team picked is whose shared tasks the Kanban shows, where tasks shared from then on go, and the one its
  invite link joins. Without the server (offline, or it down), however long, the account stays signed in and its teams are
  shown as they were last kept, till it's reached again: only signing out, or the server refusing the sign-in, takes them
  away (the user's call, Dec 23: "why doesnt it say the team in topleft anymore", after an hour without it).
- **Team billing** is visible to owners in Settings › Team and to paid owners in the invite dialog. Plan shows Free, Free trial or Team and
  a Manage billing button for the owner who can manage it. On Free or Free trial this opens that team’s billing
  page. On Team it opens Stripe. Each team gets its first seat free. Each additional member costs $20 per month.
  A one-person team costs $0 and cannot start checkout. Two members cost $20, three cost $40 and four cost $60 per month.
  When someone clicks Join team on an active paid team, the payer sees them under Join requests (a list under its name,
  as Members is: each a row, Decline and Approve at its right). The payer approves
  each addition, including the second member. Approve asks “Add Sam to Acme?” and shows the change in the monthly
  total, e.g. “This will increase your bill from $20/mo to $40/mo.” Decline leaves the roster and bill unchanged.
  Removing a member lowers the bill automatically.
- **Settings › Team** lists teams in the switcher’s order. Each team’s name has a ⋯ menu. Owners can edit the
  name there or delete the team if they have another one. Other members can leave. Enter or clicking away
  saves an edit. Escape cancels. Reset link and Remove member appear in the corresponding ⋯ menus for owners.
  Each destructive action asks for confirmation. Invite link and Members sit above their contents, aligned
  with the team’s left edge. Add a member lines up with the member avatars and
  highlights the invite link. Invite people shows the team name in its title and omits the name row.
  Settings checks the account's teams and their members when it opens and every 15 seconds while open.
  Invite people refreshes the displayed team's members on the same schedule. Last, a little apart (16), under them at
  their left, New team (a Button), which becomes a field for its name (Field, focused) and Create team (primary) 8 beside
  it: Enter or Create team makes it, theirs, and shows it. Create team's never off: with nothing typed, nothing's made and
  New team's back, as on Escape (Settings staying open) or a click away; a click away with a name typed leaves it as it
  is. A team not shared with from this computer (Sharing) has Create link… where its link would be, and Add a member asks
  first too. Void's servers out of reach (no teams read): a line, `.empty`, Teams
  aren’t available right now.
- **Shared transcripts** contain user messages, attachment names, visible replies and questions.
  The host keeps tool inputs and results, reasoning, app messages, instructions and forked context local.
  A teammate's message keeps its exact sender and text even when it's the first message.
  Live replies and saved history use the same filter. On reconnect, Void rereads the board and the open chat.
  A missed write confirmation triggers a fresh read of the affected task before retrying.
- **A teammate’s session** opens from the board, not the sidebar. The board preloads up to eight recent sessions,
  two at a time. Pointing at or focusing another row starts its read. Keep transcripts in memory for the
  current account and team, clearing them when access ends. On a cold read, leave the current page in place
  until the transcript is ready. After 400 ms, mark the requested row while it loads. A new choice cancels
  that navigation. The session opens with the project and title above Main agent and the
  numbered agent tabs. The Main agent tab shows a disabled × on hover. There’s no + or side column.
  The open chat uses the same activity line as a local chat while the session is working. In a session with
  several chats, only a chat with a streaming reply gets that line.
  The chat history is read-only. If the session
  has a computer on record, the input box sends text to the selected chat (up to 16,000 characters, no attachments
  or commands). Only the owner can answer questions or approve tools. Your own sessions on another computer
  have no input box. When a shared task has no input and its project needs setup, show the board’s Folder disconnected
  notice and location picker at the bottom of the conversation. Keep an available reply box usable without a local checkout.
  Drafts stay with their sender and chat in the current window. A failed send restores the text.
  The sender sees Pending, Accepted, Declined or Delivered below each outgoing message until it appears in the
  shared history. Delivered includes messages queued while the agent is working. Revoke on a pending request
  returns the text to the top of the sender’s current draft in that chat. The sender can change it there and
  send again. Revoke sits flush with the right edge of the bubble and is the sender’s only action while
  the request is pending. Copy appears on hover once the request is resolved.
- **Chat requests** wait near the end of their chat on the session’s computer, above any messages the owner queued.
  With Ask, each request has its text in `--text`, as a message's (the user's call, Dec 23: "chat request row text looks faded
  it should looj like nromal text for this type of thing"), the sender’s initials and its own Accept and Decline controls. Over it,
  its orange dot and "Chat request" at the column's left, as everything waiting on the user shows (an
  ask's head, 6 over it). Its message is where it'll be once it's accepted, so nothing goes across the chat then: a teammate's at
  the column's right, as a message is; their agent's, its line and its words opened under it, at its left, as a message
  between sessions is (at the right too from Dec 23 to 25, where folding it moved its line). Under it, 8 down, Decline and
  Accept, the ask boxes' buttons (Decline words alone, Accept filled), lined up with its right edge, the main one last, as an
  ask's are at its box's (the user's calls, Dec 23, and Dec 26: "revoke nonstandard ui changes", after a day with Accept first
  from its left edge); under a teammate's message narrower than they are, they end where it does, at the column's right. No
  Copy (the user's call, Dec 24: "chat request shouldnt have copy button"). Answered, it's gone at once, back with why if that
  couldn't be (the user's calls, Dec 23: "the dot chat request thing should go above the prospective message", "should go
  left aligned ... sgould look lie all other orange dot indicators look", "chat request doesnt imediatelt disapper", "the
  accept/reject butotns are not the same style as all other buttons in the app").
  A request sent via an agent starts open so the recipient can read it before deciding. Accept and Decline stay
  visible if it’s folded. Once accepted, its row in the transcript starts folded like any other message between sessions.
  An orange dot marks the task on the board and in the sidebar, the chat tab and the request itself. Arrivals
  leave keyboard focus and drafts alone. The Chat requests shortcut near Settings (`MessagesSquare`, its count at the
  right, centered where the rows' ⋯ are, room after it as it's pointed at: the user's call, Dec 22, "the number looks like a
  bug since it has no space to its right") cycles through chats with pending requests across teams. A notification opens its specific request.
  Changed by the agent that sent it as it waits, a request stays where it is, never gone for a frame, its words changed, and beside
  “Chat request”, when: “Edited 6m ago” (`--faint`, kept as it is now: the user’s call, Jan 1, “can we write “Edited 6m ago” or
  whatever”). It isn’t announced again, and has its place among the others by when it was first sent. It opens again for its new words, if
  it was folded (ten lines of them, then See more, as any). Accept or Decline pressed in the 0.7 s after its words change was meant for those before, so it does nothing; an answer to the old words is
  never one to the new, and one that comes as they’re edited says so: “The request was edited. Read the new words, then answer.”, till it’s
  answered again. Its sender’s view of the chat says when too, after “Pending”.
  Accept starts a turn or steers the running agent. Decline leaves the text and initials visible to the team
  with a Declined label above any remaining requests. It clears that request’s dot and keeps the message out
  of the agent’s history. Leaving the chat keeps the request pending. Choosing Allow for **Teammates can message my AI** skips review for new messages.
- **The team's work, to an agent**: signed in to a team, a chat's agent reads its shared tasks' chats with the user's own
  (`main/teamChats.ts`, `agent/history.ts`): the chats, by who, team, project, branch, group, status, kind, title, or since
  and until when (`list_chats`), visible messages (`search_chats`), and paged history (`read_chat`).
  Tool details are available only for local chats. The default scope is the current team. An explicit request
  can include every team the user belongs to. The current chat is always excluded. Each of this computer's sessions has a
  `group` field, the group the user put it in, as its title then its look (`Bugs (red tag)`, `Done (green check circle)`; with no title, its look alone), for
  an agent chat, a background agent or a side chat its session's (`agent/groups.ts`); the `group` filter takes a name, a color
  or a look. Groups stay on the
  computer, so the team's chats are in none. A session's own system prompt names its group too (none, nothing said), its
  agents' theirs: no tool changes one. Every chat's names its project, as the sidebar has it (none, nothing said): what a
  tool's "this project" means. A removed project's chats are
  included only when archived chats are requested, with "removed" after the project name. These tools run without
  prompting. Their activity lines use `MessagesSquare` (Read the team's chats, Searched your chats, Read a chat).
  Before changing files for a task, the agent checks for overlapping work by teammates: Check for overlap, a paragraph
  of every task's own system prompt, in a team or not (the user's call, Dec 19: "check for overlap should just go in the
  system prompt always, dont multiplex if user is in a team or not, its just a paragraph"), its project the task's
  repository on GitHub, else its name; the app's own, not the user's to change. If the work is the same, the agent asks whether to go ahead
  or stop. For related work it shows a line and continues. Otherwise it continues without a message.
- **The sidebar's top and bottom** have the team switcher and New (`Plus`, ⌘N) at the top and Settings and any
  available update at the bottom. Open New project with the + by Projects or by right-clicking under the projects.
  Double-clicking empty space does nothing. The menu lists Existing GitHub repo (E)
  and New private repo (N: Mathew's call, Jan 1, "new github repo should say New private repo instead"; New GitHub Repo till then; Existing GitHub repo in its case too), then, under a line, Existing folder (O, the system's picker for any folder) and New folder (F, made in the
  projects' folder, no repository on GitHub). Existing GitHub repo lists Choose folder… (`FolderPlus`) first,
  then the suggested repositories (`Folder`). With no suggestions it opens the system folder picker immediately.
  Selecting a suggestion asks for confirmation,
  naming the folder and current team. Cancel keeps the board and draft as they were. New private repo and New folder then name it, in a row under the projects; named, its row
  is there at once, as a project's, and its Kanban, quiet until it's made; a folder picked, the same, its folder's name its
  name till it's added (never waiting on it to show its page). Asked for from a task box's project picker, what the box had
  (its words, its files) goes to the new project's box.
- **Notifications** (Andrew's, Jan 1; `main/notify.ts`, `main/badge.ts`), outside the window, the system's own:
  - **The icon's badge**, always on, no setting: how many sessions have something for the user, each once, by its dots, its
    own chat's and its agents': asking (orange), new (blue) or Interrupted (the yellow triangle), but one the connection cut off, which
    goes on by itself (one waiting for its model after a quit counts: a provider to sign in to, say). Only those the user can see: the team shown's, and any a teammate's request is in; none signed out. On the Dock,
    and on Linux's docks that have badges (Ubuntu's, KDE's). Windows has none for an app like this: a picture over the taskbar
    button's corner, the same red and white (not the dot's orange: "just do the same thing for Windows that you do for Mac
    and Linux"), 9+ past 9 (`scripts/badges.mjs` draws them).
  - **A popup** as the AI needs the user (a question, a permission, a teammate's request; on Windows the taskbar button flashes too, till
    the window's in front), titled by its chat (a side chat's, after the chat it's beside: “Plan the API › Side Chat 1”), its words what it asks; and as a turn ends, once Finished is on: "Finished: " and
    the first line of its answer (not of what it said on the way), "Ran out of steps: " and the same, or "Interrupted: " and why. None for the chat in sight with the window in front; any other's comes, the
    window in front or not. Clicked, it opens its chat (the window made again, if it's closed; its team's shown; Settings, ⌘K and Invite people… shut); the chat it takes the place of isn't
    seen by that. It's taken back once it's
    answered, or its chat's looked at. None for a turn an agent owes the agent over it, one stopped, or a background agent's.
  - **Settings › Notifications**, three switches, in the user's words: Needs you (“Show a popup when the AI needs your permission or asked you
    for something.”), Finished (“Show a popup when the AI’s turn ends.”), off at first, and Sound (“Play a notification sound.”), every popup's.
  - The chat shown is seen only with the window in front and Settings not over it (`looking.ts`): a turn ended there behind another app's window stays on the badge till then.
  - Windows' app icon is the cube alone with its shadow (`build/icon-win.png`), no white square: the Mac's and Linux's are on theirs.
- **An update, ready**: a notification over everything else at the sidebar's bottom, above Chat requests and Settings, 8 over
  them (the user's call, Dec 23: "make the download button more of a nofitication tab that goes above all the other things on
  the bottom left"), an error popup's card (1px `--border`, `--input`, `--shadow-md`, `--radius-md`): "Download latest
  updates" (`--text-md`, 500) over "Update to 0.2.75" (`--muted`, `--text-sm`), and a small round
  button at its right, in `--text` with the page's color for its icon, 13 in from its sides, the room its words look to have over
  and under them (the user's call, Dec 25: "add proper px ... make it match its py"); all of it puts the
  update in, a film of `--hover` over it pointed at (Dec 22: "the download button outght to be above everything else that
  appears on bottom left like chat requests etc also it sohuld be a box/row not a button Download latest updates and download
  button on right").
- **Loading**: as the window opens, if what it first shows takes more than 300ms to read, the window, empty, and in its
  middle the Braille cube (in `--muted`), fading in over 0.3s. Shown 600ms at least, it fades out (0.2s) to what's drawn under it.
  It stays as long as it takes to know whose board to show, never the app without its team, which is every project here and
  no sessions (the user's call, Dec 23: "it should show as loading until it gets everything it needs"). A team kept from last
  time is enough: the app opens on it at once, offline too, its sign-in renewed behind it. After 8s, 16 under the cube, which
  doesn't move, "Hold on, this is taking longer than usual…" (`--text-md`, `--muted`; the user's words, Dec 24) fades in. All
  of it moves the window. Signing in goes through it too, from the frame getting started's done. A sign-in the server ends
  goes to getting started.
- **If Void can’t load or draw the app**, use the Welcome screen’s layout in the current theme. Show “Something went wrong”
  with Update Void (primary) and Reload side by side. Say when Void is up to date and offer a download link if the update fails.
- **The Welcome screen**: getting started, until a Void account's signed in and it's been gone through on this
  computer; always dark. The cube in dots with the V through it (the brand's Halftone, dark, through, in `--faint` to
  `--text`) bleeds off the window's right and fades out toward the words, none of it under them or within 40 of them: a
  column 400 wide, 120 from the left (360 wide, 40 in, in a window under 860), centered down the window. A step at a
  time, each its title, 16 under it its words in `--muted` (their lines balanced, never a last word alone), 32 under them what it asks, its fields and buttons all
  large, 8 apart. The account step opens on signing up: its title ("Welcome to Void"), its words, then Continue with
  Google (primary, Google's G before its words), "or" in a divider, the email field, the password field, then Create account
  (outlined, 16 under them), one under the other, all as wide as the column (Andrew's call, Dec 29: "stacked is better but with
  continue with google primary and email secondary"). That button's never disabled for what's missing: clicked, an error popup says
  what, its field focused; and 16 under the form, in its middle, Already have an
  account? Log in (`--text-md` in `--muted`, Log in a link). Logging in is the same, its words too (“Please sign in to get
  started.”; Andrew's call, Dec 29), its button
  Continue, Forgot password?, a link, in the middle 8 under them, and Don't have an account? Sign up under it. Its
  code's step says "A code is on its way to" the email. Then AI connections; GitHub isn't a step: it's asked for where
  it's used (Connect GitHub). A step that's a field and its button (a code emailed, a new password) has them side by
  side; one that's only buttons, its primary one first. What else a step can do (Send it again, Back) is ghost buttons 12 under it, the first one's words
  in line with the fields; Back, and Cancel while Google's open in the browser, go back to where they came from. An
  error is an error popup. AI connections is the Plugins page's step (Connecting plugins, in the first run) as it draws
  itself. Its plugin lists scroll within the column, leaving 40px above the title and below the controls. From one screen to the
  next at once, no fade, and no transition: one drew the two over each other while it ran (the user's call, Dec 21). Only its
  top, the title bar's strip, moves the window.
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
