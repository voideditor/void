# The APIs of the coding agents Void runs

A chat in Void can be answered by a model from a provider's API, or by a coding agent: an app such as Claude Code, Codex or Cursor that runs on the user's computer and uses their own plan. Claude Code and Codex each have an API of their own, and the others share one, called ACP. This page explains how Void uses them: how it starts each app, sends it messages and stops it, and how to add another.

The code is in `apps/desktop/src/main/cli-agents/`. What the user sees is in the [design guide](design.md), under "Sending while a reply goes" and "Providers".

## The agents

| Agent | How Void talks to it | Where the program comes from |
| --- | --- | --- |
| Claude Code | Its SDK (`claude-code.ts`) | It comes with Void |
| Codex | Its app server (`codex.ts`) | It comes with Void |
| Cursor, OpenCode, Gemini CLI, GitHub Copilot, Hermes and 24 others | The Agent Client Protocol, ACP (`acp.ts`, listed in `acp-specs.ts`) | The user installs it |

Each reply is one turn of the agent (`reply.ts`). Void starts the program in the chat's folder, gives it the chat's instructions and tools, sends the prompt, shows what the agent says and does, and ends the program with the turn. The agent keeps its own record of the conversation. Void saves that record's ID with the chat, so the next turn goes on in it. If an ACP agent won't go on in one, Void starts another and tells it what's been said. OpenCode refuses a conversation that began in another folder, for example.

Every agent gets Void's own tools through a small server on the same computer (`bridge.ts`), with a new password for each turn. Claude Code and Codex work with those tools and their own web search, and nothing else. ACP has no way to turn an agent's own tools off, so the other agents use theirs too, and Void shows the user whatever they ask permission for.

## Messages to an agent that's working

The rule is the same for every agent:

| The user | What happens |
| --- | --- |
| presses Enter | After 10 seconds, the message goes in at the agent's next step, without stopping it. If the agent can't take one mid-turn, the message stays queued until the turn ends. |
| presses ⌘↩ (Ctrl+Enter on Windows and Linux) | The message waits for the turn to end. |
| presses Send now, or Stop with messages waiting | The agent is stopped at once, even in the middle of a command, and answers the message next. |

As its turn starts, each agent gives Void two functions (`steerable` in `types.ts`):

- `take` hands it a message without stopping it. It's `null` for an agent that can't take one.
- `cutIn` stops what it's doing and gives it a message to answer next. Every agent has this one.

`delivery.ts` does the rest, the same way for all of them. Nothing outside `cli-agents/` needs to know which agent it's talking to.

### How each one does it

| Agent | Enter | Send now |
| --- | --- | --- |
| Claude Code | Written to its input with `priority: "next"`. It reads the message with its next tool result. | The same, with `priority: "now"` |
| Codex | `turn/steer` | `turn/interrupt`, then a new turn in the same conversation |
| ACP agents that say they can, such as OpenCode 2 and GitHub Copilot | `_session/steering`, sent while a tool call runs | `session/cancel`, then the next prompt |
| Hermes | Its own `/steer` command. It takes words only, so an image waits for the turn to end. | The same as other ACP agents |
| OpenCode 1 | A second prompt, which joins the turn that's running | The same as other ACP agents |
| Every other ACP agent, such as Cursor, Gemini CLI, Qwen Code, Kilo and goose | It can't, so the message waits for the turn to end | The same as other ACP agents |

A model from an API key runs in Void's own loop (`agent/loop.ts`), so it isn't one of these. Enter's message goes in between its steps, and Send now stops the reply and starts the next one.

### How Void knows which agents can

ACP itself has no way to send a message mid-turn. Most agents that can do it announce it as they start, with `_meta.steering.supported: true` in their answer to `initialize`. Hermes and OpenCode 1 can but don't say so, so `acp-specs.ts` says it for them (`steer` and `joins`). Void treats every other agent as one that can't.

Each message also gets its own answer. If an agent turns one down, or its turn has just ended, the message goes to the next turn.

### What has to stay true

The checks at the end of this page cover each of these.

- **No message is lost.** An agent that's stopped can forget a message it was given but hadn't read yet. Void remembers which ones those are and sends them again, before the new message.
- **No message is answered or shown twice.**
- **A tool call that was stopped stays in the chat**, marked as stopped by the user. A message it was sending to another chat isn’t: if it had already left, the chat keeps what became of it, and the agent is told that on its next turn (`sentFate.ts`), or with what the user sends now. Void ends the call first and then says what became of it, once, so a message the agent is told wasn’t sent can’t still go. Any call the agent makes before it has heard doesn’t begin.
- **An agent is told what it was cut off from saying,** because its own record can lose that. An ACP agent is also told what it had been asked, because some forget the whole turn (`forgets` in `types.ts`). Gemini CLI does, if it's stopped while it's writing or thinking.
- **What an agent says as it winds down isn't shown.** GitHub Copilot, for example, says "Info: Operation cancelled by user".
- **The agent's record never gets a reply it didn't write.** Claude Code adds "No response requested." if its process is killed, and then apologizes for it. That's why Void interrupts it instead.

### What we tried and took out

For a few hours on December 26, 2026, Enter also worked in agents that can't take a message. Void ended their turn between two tool calls and started it again with the message, a note that they hadn't been stopped, and a recap of what they'd done. It worked in the six real agents we tried, but it was a lot of code for agents that few people use. Conductor, Orca and T3 Code don't do it: they queue the message, or stop the agent. We do the same.

The better way to make Enter work in Cursor is its SDK, `@cursor/sdk`, whose `run.steer()` puts a message into a running turn. That's what Conductor and T3 Code use. It would be a file of its own, like `claude-code.ts`, and it needs its own sign-in, because the SDK doesn't use the one from `cursor-agent login`.

## A turn Void's quit cuts off

Quitting Void, restarting it for an update, or a crash ends every agent's program, so its own record of the turn ends wherever it was. The reply is saved as far as it got (`replyDrafts.ts`), and the agent's next turn starts a new conversation, told the chat so far. A turn that was working goes on by itself once Void is back (`resumeAfterQuit.ts`). What was still going is handled so the user never sees Interrupted for it, and the agent never does anything twice:

- **What the agent asked the user is still asked.** A question, a call to allow or a key it was waiting on is saved with the chat and asked again when Void starts (`keptAsks.ts`). A question's call ends with its answer as soon as it's given, as in a live turn. Once the user has answered all of it, the turn goes on in the same reply. Each of Void's tools that asked runs again in Void with the answer, and the agent is told what each came to, in `<answered-after-restart>` before its prompt. A call of the agent's own to allow (an ACP agent's, or Codex's) can't run without its program, so the agent is told it didn't run, and when it makes the call again it's allowed as the user said, without asking again.
- **What's sent meanwhile waits for it.** While the chat is still asking, the user's messages, other chats' and agents' reports and messages wait in its queue, saved with it, for the turn that goes on, as they would have for the turn that asked. A message sent with Enter still puts a question away ("they wrote instead"); while a call to allow or a key is still open, the message waits in the queue for the turn that goes on once that's answered. Send now, or Stop with messages queued, puts everything it asked away, ends each call still asking as stopped, and the next turn answers what was sent now, the rest of the queue at that turn's end.
- **Nothing under way is done twice.** A message it was sending is saved with what became of it, as Stop saves it: not sent, sent, or in doubt with its inboxId. Any other call left unfinished, like a command, is saved as cut off (the chat shows it Stopped). The agent is told, in the chat it's quoted, that the call may or may not have done what it does, so it checks before doing it again. A model from an API key gets the same words as the call's result.
- **A turn about to go on can still be stopped.** Until it goes on by itself, the chat shows as working (an agent's card too). What's sent to it meanwhile waits in its queue, then goes in before the resume's words, as Resume has it. Its Stop stops it before it starts, as a Stop would stop it working: its parent is told, as it would be after any Stop. One that can't go on by itself shows as interrupted from the start, and so does one whose model its provider no longer lists (retired, renamed), or whose provider was removed: those only the user can bring back. One whose provider is lost (signed out, not running, its key gone) waits for its model: shown so from the start when Void reads its providers within half a second of starting, otherwise working until Void finds out. Once its model is back, it goes on as the quit's other turns do. Resume isn't offered while it waits, as it could only fail; picking another model ends the wait, for Resume on that one.

## Folders an agent has to trust

Since December 2026, Cursor won't start in a folder it hasn't been told to trust. Every session in Void works in a new folder, so without help Cursor would never start.

Void first starts it the normal way. If Cursor refuses because of trust, Void starts it again with `--trust`, and Cursor remembers that folder from then on. This lets Cursor use the project's own Cursor settings, including any hooks it comes with, so the user can turn it off with **Trust projects in Cursor** in Settings › Toggles. It's on at first, as it is in Orca. When it's off, the chat says where to turn it on.

Void's own empty folders are always trusted: the one it looks for the agent in, and the one a chat with no project works in.

Those folders are in `~/.void` (`own-folders.ts`), and only the user can open them. **Never start an agent in the temp folder**, or in a new folder inside it. On Linux every account on the computer can write there, and an agent reads settings from its folder and the ones above it. OpenCode even runs the commands they name.

For another agent that starts asking the same, set `trust` in its row of `acp-specs.ts`. The setting's name and its switch in `ConfigurationSettings.tsx` mention only Cursor today, so change those too.

## Adding an agent that speaks ACP

1. Add a row to `ACP_SPECS` in `acp-specs.ts`: its name, its program, and the arguments that start it as an ACP server. The comments there explain the rest.
2. Add its logo in `renderer/ProviderIcon.tsx`.
3. Find out whether it can take a message mid-turn. If it announces it, there's nothing to do. If it has a way of its own, try it with the real program before you add `steer` or `joins`.
4. Check that it recognizes Void's tools. Agents report the calls they make under names of their own, and `describe` in `acp-calls.ts` has to know which are Void's. Otherwise each one shows twice, and the user is asked about it. **Be strict here:** a call taken for one of Void's runs without asking, and some agents use the whole shell command as a call's name.
5. Run it for real, with a chat that makes a few calls, one message sent with Enter and one with Send now.

Step 4 is a known gap in three agents: Gemini CLI, GitHub Copilot and goose. Each of Void's tools shows twice in them, and the first two ask permission every time.

## Keeping them up to date

Claude Code and Codex come with Void, so Dependabot opens a pull request for each new version (`.github/dependabot.yml`). The checks run the real programs on the Mac and on Windows, so a version that takes messages differently fails before it's merged.

The other agents update on the user's computer, without us. The stand-ins in `e2e/lib/standInAcp.js` say which version of the real one they copy. When one of them misbehaves, compare it with the real program first.

## Checks

None of these call a real model or use anyone's account.

| Check | What it covers |
| --- | --- |
| `send-now` | Every kind of agent, through the app's own buttons: Enter, ⌘↩, Send now, and Stop. Claude Code and Codex are the real programs. |
| `acp-turn` | ACP agents step by step: which calls are Void's, messages that arrive at awkward moments, trust, the folder a chat with no project works in, and a conversation the agent won't go on with |
| `agent-programs` | Finding and starting the programs users install, which are `.cmd` files on Windows |
| `codex-real`, `claude-code-steering` | The real Codex and Claude Code, with a stand-in model |
| `codex-turn`, `claude-turn`, `cursor-turn` | How each one's events become a reply |
| `agent-sign-in` | Signing in from Settings, and the trust switch |
| `steering`, `steering-delivery` | The two queues |
| `message-chat`, `teammate-messages`, `agent-input`, `sent-once` | What became of a message whose turn was stopped as it was sent, and what its agent is told |
| `reply-restart`, `agent-input`, `agent-delivery` | A turn Void's quit cut off: what it asked is still asked and goes on once answered, what's sent meanwhile waits for it, Send now and Stop put it away, and nothing it was doing is done twice |

The first two run in GitHub Actions like every e2e check: `gh workflow run e2e.yml --ref <branch> -f checks="acp-turn send-now"`. On Windows, each pull request runs `agent-programs`, `codex-real`, `claude-code-steering` and `send-now`.

`send-now` can also run the real OpenCode or Hermes on your computer, with a stand-in model. The top of the file says how.
