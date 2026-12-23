---
name: telegram-projects
description: "Operate the personal BB Telegram bridge: project topics, connected chats, voice, BB Tasks and Lane Pilot notifications."
---

# Telegram Projects

Use `bb telegram-projects status --json` and `chat-status --json` for diagnostics. `sync` reconciles project topics and Lane Pilot tasks; `menu <project-id>` sends the chat menu to that project's main topic. `test <project-id>` sends a labelled task-notification test. `bind <project-id|sms|navigation> <topic-id>` repairs a main topic after verifying its identity. `chat-forget <topic-id>` removes only its conversation binding, preserving history.

The owner's Telegram menu supports /project, /projects, /menu, /chats, /new, /model, /effort, /section, /history, /stop, /disconnect and /tasks. Additional Telegram topics bind through /project. A new session starts on its first text/voice message; existing sessions connect explicitly and remain visible in BB. Bound chats and linked task sources have separate notification routes. Do not attach unrelated or hidden chats automatically.

For a new Telegram topic with forwarded content, wait for the single destination picker. A comment updates the batch. Choosing a chat sends all text, transcribed voice, screenshots and files together. Explicit selection in the picker or Connect via /chats moves subsequent replies to the current topic. For an old 0.12.1 receipt with a deleted topic, use `bb telegram-projects resume-forward <topic-id> <thread-id> <request-seq>` only after verifying the owner selection and latest request and obtaining permission to move the reply. Never resend the prompt. /menu reopens the picker and /cancel discards it. Keep batches private. Limit 100 messages, 20 MB per file, 24 hours idle retention. If submission is uncertain check BB before retrying.

Settings chatEnabled and richReplies control conversations and native Rich Messages. Use the plugin's built-in owner-only Telegram receiver and BB SDK for forwarding. A companion spool is optional. Keep a single Telegram poller and never start another getUpdates/webhook receiver with the token. Voice uses BB system.transcribeVoice; do not request separate credentials. Questions depend on provider support; complex forms link to BB.

Personal host paths and IDs remain fixed; token stays in the private config. Keep plugin storage on updates. Unknown mutation outcomes must be checked, not automatically replayed. Read README.md and docs/usage.md in the source repository for limits and recovery. Never print token values or private message queues.

Version 0.3 adds settings directly in the Telegram nav panel: language ru/en, delivery/chat flags, public BB URL, read-only BotFather diagnosis and same-bot token rotation. Never return credentials. getMe exposes has_topics_enabled and allows_users_to_create_topics; Restrict bot usage needs manual inspection. Do not enable Bot Management/Bot-to-Bot for BB-internal agent communication. Language changes new service text and menus, not user content.

Version 0.3.1 wakes BB on durable spool changes; timed polling is recovery only. Menu callbacks edit the clicked card; ordinary messages and answers stay separate. The receiver uses grammY long polling and silent callback acknowledgement. Rich inline button layouts remain research, not an enabled feature.

Version 0.4 adds optional CLI Agents catalog/select RPC after model selection for new sessions. Selection is target-scoped and revalidated at spawn; marker appears only in the initial prompt. No global CLI config changes. Provider/section changes clear the profile. Existing sessions keep their native role. Section profiles require an already registered matching environment.

Use `/server` before choosing a model to select the new chat host. The project needs a source on that host. `/profile` opens native profiles; empty catalogs show a default-agent explanation. Existing chats keep their host.

Version 0.12.3 reads linked BB Tasks projects using plugin RPC on all hosts. Inspect taskSources, linkedTrackers and taskErrors via status. /tasks is scoped to the current project. Notifications use its main topic or, in manual mode, its sole visible connected chat. Do not initialize topics automatically.

Use /effort in a connected topic or pass a supported value such as /effort high. It changes only reasoningLevel for future turns of that chat. Official AskUserQuestion single-choice cards support two to four distinct buttons and a Reply when allowed. Leave complex forms and previews in BB. Never submit the owner's answer on their behalf.
