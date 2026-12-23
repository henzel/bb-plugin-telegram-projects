---
title: Use BB from Telegram
type: component
created: 2026-09-12
updated: 2026-12-23
status: active
confidence: medium
tags: [usage, telegram, chat]
sources:
  - commands.ts
  - ingress.ts
  - forwarding.ts
  - chat.ts
  - adapters.ts
  - companion/aivech/src/bot.ts
  - companion/aivech/src/projects.ts
---

# Use BB from Telegram

TL;DR: Pair the bot owner, open a project topic, and use its menu to start a BB thread or connect an existing thread. (ingress.ts:23-35), (chat.ts:129-160)

## Purpose

This page describes the Telegram commands and options for project topics, BB chat, voice input, and companion project/task queries. Plugin commands are declared in one menu table and handled by the chat bridge; the optional companion has a smaller separate command set. (commands.ts:12-71), (companion/aivech/src/bot.ts:33-45)

## How it works

1. Pair the Telegram account using the link or `/start <code>` shown in the plugin. Only private messages from the paired owner enter the chat flow. (ingress.ts:23-35)
2. Open a project's topic and send `/menu`, or create a Telegram topic and send `/project` to bind it to a project. A manually created empty topic offers the project menu after a short delay. Forwarding to a new topic opens the destination picker.
3. Choose a new chat or an existing thread. ChatBridge stores a topic binding and keeps its project/thread IDs in plugin storage. (chat.ts:164-195)
4. Send text, a supported callback, or voice/audio. Text is capped at 16,000 characters; voice is transcribed by BB before it is sent to the thread. (ingress.ts:49-69), (adapters.ts:176-226)
5. Use `/history` for the last response, `/disconnect` to remove the binding, or `/stop` to stop the bound thread through its confirmation flow. These commands do not delete the BB thread. (commands.ts:12-71), (chat.ts:164-172)

## Forwarding

With the built-in Telegram receiver, forward a group of messages to the paired bot. You can also send a screenshot or document directly. After a short pause one card shows the counts. Check them, add an optional instruction in the same topic and wait for the counts to refresh. A forwarded slash command is content. The bot never runs it as a menu command.

- The shortcut with a chat title sends to that chat. **New chat** creates a conversation in the named project. **Another project** lists destinations for a new conversation. **Choose an existing chat** lets you browse projects and chats. Selecting a destination submits the entire batch. If new-chat confirmation is enabled, reply with a standalone `yes` or `да`.
- Choosing a chat in the picker moves replies and follow-up messages to the current topic. This also works when the previous Telegram topic was deleted. The receipt links to BB. The same move is available from `/chats` by selecting a chat and pressing Connect. Finish or cancel pending batches in the old topic first. A bound topic keeps its project. A connected topic offers the current chat.
- The picker accepts up to 100 messages per topic for 24 hours after the last addition. Use `/menu` to reopen it, or `/cancel` to discard the batch. Plain messages to a connected chat with no pending batch still go directly to BB.
- Photos use the largest Telegram size. Screenshots sent as documents keep their original bytes. Documents, video, animations and forwarded audio files use BB project attachments. Limit per download is 20,000,000 bytes. Voice notes are transcribed with the usual voice limits. Captions and filenames appear with the messages in order. Unsupported message types get a separate notice.
- Uploads begin after selection. On preparation failure retry from the card. BB may retain already uploaded files in the chosen project even after cancellation. A lost acknowledgement after submission requires checking BB before resending. The plugin cannot replay messages discarded by older versions.

### Recover a reply from version 0.12.1

When an old receipt pointed to a deleted topic, the owner can run `bb telegram-projects resume-forward <topic-id> <thread-id> <request-seq>` on the BB server. Use the forwarding topic, the selected BB chat and the sequence number of its latest `client/turn/requested` event. Recovery requires the original owner selection within 24 hours and a matching request. It moves the reply, updates the receipt and leaves the original request untouched. If verification fails, open the chat in BB or reconnect manually via `/chats`.

## Command table

The plugin menu and handlers share the `BOT_COMMANDS` table; the Telegram menu is derived from the argument-free commands. (commands.ts:12-71), (commands.ts:134-138)

| Command | Action |
|---|---|
| `/menu` | Reopen the pending picker or show topic chat status and controls. |
| `/cancel` | Cancel forwarding in this topic. |
| `/project` | Bind a topic to a BB project. |
| `/new` | Select a new BB conversation for this topic. |
| `/chats` | Browse existing chats for the selected project. |
| `/history` | Show the latest response from the bound thread. |
| `/stop` | Request stop for the bound thread with confirmation. |
| `/disconnect` | Remove the Telegram-to-thread binding. |
| `/model`, `/profile`, `/section`, `/server` | Choose provider/model, CLI profile, project folder or server for a new conversation. |
| `/tasks` | Show open BB Tasks and Lane Pilot tasks for the current project. |
| `/effort`, `/effort high` | Inspect or change the reasoning effort for the connected thread. |
| `/use <thread-id>` | Open a connection card for a thread ID. |
| `/say <text>` | Send text beginning with `/` to the agent. |

## Questions and reasoning effort

A single-choice form from the built-in `ask-user-question` plugin and renderer can be answered in Telegram. The owner sees the prompt and descriptions and can select one of two to four buttons. Reply directly to that card to enter a custom answer when allowed. An edited, expired or resolved question cannot be answered through an old card. Multiple questions, multiple selections, previews, ambiguous labels, unknown forms and prompts with options over 2,400 characters stay in BB. Native approvals and questions retain their own handlers.

In a connected topic use `/effort` or the reasoning effort button in `/menu`. The current value has a check mark. Choose a level or type the command with a level advertised for this environment and model. The change applies to the next turn. No turn starts. If the model or topic changes, reopen the picker.

## Linked BB Tasks

Link a Tasks tracker to its BB project. In Telegram Projects → Events, enable task notifications for that project. The first successful snapshot and reads after a pause of more than 30 minutes are silent. Subsequent reads detect new tasks, changed statuses and deadlines, observed worker starts and failures. The plugin checks both sources independently at a 15-second interval. On Windows the Tasks reader uses plugin RPC directly. The optional Env Catalog token lookup remains a separate CLI setting.

Notifications go to the project's main topic. Without automatic topics, a BB Tasks notification can go to the project's single visible, connected chat. If several are connected, use `/tasks` in the desired topic or configure a main topic. No topics are created by the task reader. Unlinked trackers and hidden projects are excluded.

The Overview tab and `bb telegram-projects status --json` show linked trackers, active sources and source errors. Zero linked trackers means there is no visible project link to read. A failed page leaves stored snapshots intact. Lane Pilot runs and phases continue to use their existing RPCs.

## Modes and options

| Choice | Behavior and limits |
|---|---|
| New conversation | Model/profile/section choices are held for the next new thread; the thread starts on the first user message. (chat.ts:129-160) |
| Existing conversation | Connecting stores the thread ID for this topic; prior history is not copied into Telegram by the binding operation. (chat.ts:164-195) |
| Voice/audio | Maximum 15,000,000 bytes and 600 seconds; the BB voice transcription adapter returns text for the chat bridge. (adapters.ts:176-226) |
| Long output | Split at 3,500 characters by default, preferring a newline boundary. (chat.ts:108-118) |
| Companion `/projects` | Lists project topics from its JSON projection. (companion/aivech/src/projects.ts:41-53) |
| Companion `/tasks` | Filters by current topic/project when possible, shows up to 12 items, and limits the response to 3,900 characters. (companion/aivech/src/projects.ts:55-92) |
| Companion `/status` | Shows companion queue/service status and projection freshness. (companion/aivech/src/bot.ts:45), (companion/aivech/src/projects.ts:94-107) |

## Business rules

- Only the owner in a private chat can use the plugin's chat bridge. (ingress.ts:23-35)
- A non-`bb:` callback is not forwarded to ChatBridge. (ingress.ts:33-35)
- `/tasks` is intercepted by the plugin route; it does not become a BB prompt. (ingress.ts:42-44)
- Disconnecting removes the binding value from storage; it does not issue a thread stop or deletion. (chat.ts:164-172)

## Failures

- A foreign owner identity fails validation before any BB action. (chat.ts:307-318)
- A failed action produces a status/chat recovery message; if the process restarts with an item still claimed, the update is marked done after its text and voice payload are removed. Check `/status` and `/chats` before resending. (chat.ts:339-355), (chat.ts:371-388)
- A voice file above the size or duration limit fails before the transcription request. (adapters.ts:176-186)
- A missing or unavailable companion projection returns a setup/unavailable message for `/projects` and `/tasks`. (companion/aivech/src/projects.ts:19-32), (companion/aivech/src/projects.ts:41-58)

## Public commands

The authoritative plugin command names and descriptions are in [commands.ts](../commands.ts); the companion owns `/projects`, `/tasks`, and `/status`. (commands.ts:12-71), (companion/aivech/src/bot.ts:33-45)

## Gotchas

- Sending an unrecognized slash command does not automatically send it to the agent; use `/say` for slash-prefixed prompt text. (commands.ts:12-71)
- Telegram routes plugin `/tasks` and companion `/tasks` to different handlers, depending on which process owns polling. The deployed receiver topology is described in [Architecture](architecture.md). (ingress.ts:42-44), (companion/aivech/src/bot.ts:42-44)
- Voice files over either limit fail before transcription. (adapters.ts:182-183)

See [Interaction flow](interaction-0.3.1.md) for the process across the plugin, BB and companion.

<!-- lane-pilot:backlinks -->
## Referenced by

- [Telegram interaction flow](interaction-0.3.1.md)
- [Telegram Projects overview](overview.md)
- [Native CLI agent profiles](profiles-0.4.md)
- [Roadmap and release state](roadmap.md)
