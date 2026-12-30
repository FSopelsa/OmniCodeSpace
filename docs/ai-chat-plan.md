# AI chat in OmniCodeSpace

Proposed first release. Open **Chat** from any local view, paste a question or short code snippet, and ask follow-ups without starting an agent. The assistant can explain and suggest changes. It cannot inspect a project, run commands or edit files.

## What to borrow from FlightBooking

Flight Desk's `frontend/src/main.jsx` keeps a transcript, restores failed drafts and offers **Retry** and **New chat**. Its `FlightChatController` supports both a complete reply and a stream. Start with the complete reply. Reuse the conversation rules from `ChatSessions.java` in Omni's existing Node server. This needs no Java service, database or extra package.

## 1. Make one conversation work

- [ ] Add `server/chat.ts` and route `POST /api/chat` through the `/chat` case in `server/api.ts`'s `write()`, after the existing page token check. Keep the host, origin and request size checks. Set `Cache-Control: no-store` on chat responses.
- [ ] Accept `{ message, conversationId? }`. Trim the message and require 1–2,000 characters. Issue a random UUID on the first successful turn. Return `{ conversationId, reply }`. Only the server supplies the conversation history, instructions and model.
- [ ] Keep the last 10 completed messages in memory per conversation. Expire idle conversations after 30 minutes. Return a clear prompt to start a new chat for expired or unknown IDs. Reject overlapping sends for one ID. Use Flight Desk's limits of 100 conversations, four simultaneous requests and 30 requests per minute.
- [ ] Append the user message and reply together only on success. Release the busy state on every outcome. A failed first send must not consume a conversation slot.

**Check** with a fake provider in `test/chat.test.ts` and HTTP checks in `test/api.test.ts`. Cover follow-ups, separate conversations, expiry, limits, missing tokens and a failed send followed by a successful retry.

## 2. Connect one model

- [ ] Call the [OpenAI Responses API](https://developers.openai.com/api/docs/guides/conversation-state) with server-side `fetch`, the recent history, the new question and `store: false`. Use a 20-second timeout, a bounded reply and no tools. Read [text from the returned message items](https://developers.openai.com/api/docs/guides/text/). Reject incomplete or empty replies.
- [ ] Start with [`gpt-6-luna`](https://developers.openai.com/api/docs/models/gpt-6-luna). OpenAI [lists it as the replacement](https://developers.openai.com/api/docs/deprecations) for Flight Desk's `gpt-4.1-mini`, scheduled to shut down on January 14, 2027. Verify account access before the live check.
- [ ] Use a dedicated `OMNI_CHAT_API_KEY` on the server. Extend the environment filter in `server/runs.ts` so launched agents do not inherit it. Keep existing agent credentials unchanged. Never log messages, keys or raw provider errors.
- [ ] If the key is missing, explain how to set it and restart Omni. Keep the rest of the app usable. Show safe messages for timeouts, rate limits and provider failures. Leave retries to the user.

**Check** the outgoing request with a stub. Verify no paths, project files, agent logs or credentials enter the prompt. Test key isolation in `test/runs.test.ts`. Automated tests must make no paid calls.

## 3. Add the chat window

- [ ] Mount `src/Chat.tsx` from `src/App.tsx` beside **Start an agent**. Follow the native dialog pattern in `src/Runs.tsx` and reuse `post()` from `src/ui.tsx`. Hide Chat in the static Pages build.
- [ ] Show a plain-text conversation log, a labeled multiline input, **Send**, **New chat** and **Close**. Support Enter to send, Shift+Enter for a newline and Escape to close. Announce loading and errors. Keep the composer visible on a phone.
- [ ] Keep the conversation and draft when closing the window or switching views. Disable duplicate sends and reset while waiting. On failure, preserve any newer draft and let **Retry** resend the failed message once without duplicating its bubble.
- [ ] **New chat** clears the transcript, draft and ID. Refresh also starts fresh. Explain that OpenAI receives the typed conversation, API usage may cost money and [provider retention rules](https://developers.openai.com/api/docs/guides/your-data/) apply.

## Done when

Run `npm.cmd run check` and `npm.cmd test`. On desktop and phone, send “My test branch is called cedar.” Close Chat, switch views, reopen it and ask “What was my branch called?” Check that the answer is “cedar”. Start a new chat and verify the previous messages are absent from the next request. Confirm no run, worktree or file was created. Repeat the error and retry flow with a simulated timeout. Use a configured account for one optional live conversation.

Leave streaming, saved conversations, model selection and agent actions for later. If copying text becomes tedious, the first extension could place a selected to-do in the composer for review before sending.
