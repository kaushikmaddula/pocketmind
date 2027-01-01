# PocketMind fix plan (2027-01-01)

Goal: every question gets a full, visible answer, and every control in the app does what it says.
No new features until phases 1–3 are done. Status: **Phase 1 coded and tested on 2027-01-01; not deployed, not yet proven live or on a phone.** Phases 2–4 not started.

## Phase 1: Answers always appear

| # | Problem | Evidence | Fix | Done when |
|---|---|---|---|---|
| 1.1 | A finished answer goes blank. At `done` the phone stops using its live copy and shows the saved copy, which in a new chat was fetched before any text existed. It stays blank until after-turn memory work ends (up to 30 s) and the chat is refetched. | Reproduced: `mergeMessages` returned the full text while streaming and an empty string after `done`. A mid-stream `GET /v1/conversations/:id` returned empty text. `mobile/src/features/chat/runtime.ts`, `brain/src/core/chat.ts` | Keep the live copy until the saved copy is finished. Save and refetch on `done`, not when the stream closes. | Regression test for a new chat, and for returning to the app mid-answer |
| 1.2 | "The model returned an empty answer." The model can spend its whole allowance thinking. Research recovers from this; normal chat does not. | Reproduced with a fake provider: one request, no retry, error shown | One automatic retry with thinking off. Set thinking explicitly for Quick. Separate room for thinking and answer. | Thinking-only reply recovers in a test and in a live call |
| 1.3 | An answer cut off at the limit is marked complete. | Reproduced: half a sentence saved as `complete` | Continue once automatically; if still cut, show "Continue". | Cut-off reply is finished or clearly marked |
| 1.4 | Waiting looks like nothing is happening. | Code: a dot, then internal step names | Plain status: Thinking, Searching, Writing. | No silent wait over 2 s on the phone |

**Phase 1 status (2027-01-01)**

- 1.1 to 1.4 are coded with regression tests. Also fixed: Stop erased partial text from the saved copy; losing signal after an answer finished turned it into an error; reopening the app mid-answer showed a blank reply.
- 1.2: Quick now has thinking off, and a blank reply is retried once without thinking. Larger thinking allowances were left alone; decide after live results.
- 1.3: a cut-off answer is continued once. If still cut, a note says to reply "continue" (no button yet).
- Still to do: run `LIVE=1 npx vitest run test/core/live.test.ts` with a key in `brain/.dev.vars`, deploy the Brain, ship a TestFlight build, then the 20-question phone check.

## Phase 2: Fuller, better answers

| # | Problem | Evidence | Fix |
|---|---|---|---|
| 2.1 | Replies are short by instruction: "Default to short", "under 150 words", "60–180 words", "one to three lines". | `brain/src/harness/prompt.ts` (persona rule 4, `lengthHint`, `TASK_GUIDANCE`) | Match depth to the question. Explanations, advice and comparisons get reasons, numbers and next steps. Only truly quick questions stay at a few lines. |
| 2.2 | Small-talk classification also forces Quick, with a 1,500-token cap that includes thinking. | `brain/src/harness/router.ts` | Only one-line factual questions use Quick. |
| 2.3 | No control over length. | Settings has effort only | Answer length: Short / Balanced / Detailed. Default Balanced. |
| 2.4 | Search sends the raw message, or blocks it, and cannot search again. | `brain/src/core/web.ts` | Search only when needed, with a short clean query that is shown to the owner. Allow follow-up searches. Keep private details out. |
| 2.5 | One low-cost model writes and checks everything. | `brain/src/core/generation.ts` | Run the 46 eval questions on Flash and one stronger model, then choose by score and cost. |

## Phase 3: Finish or hide half-built features

| Feature | What is wrong | Decision |
|---|---|---|
| Morning briefing | Email, Projects, News and AI spend switches save names the Brain ignores (`email/projects/news/spend` vs `mail/dev/interests`, no spend section). News is one fixed search. | Finish: one shared list, migrate saved settings, news from the owner's interests |
| Auto-approve | The Google Calendar switch uses `calendar_create`; the real tool is `calendar_create_event`. | Fix, and build the list from the Brain's real tools |
| Assistant editor | Offers "Generate images", which does not exist. | Remove |
| "Live voice" | Only reads replies aloud. | Rename "Read aloud"; build real conversation later |
| Dictation | Stops at about 58 s. | Restart without losing text; test Hinglish |
| Shopper and research | Told to compare sellers but cannot search again; research reads excerpts only. | Fixed with 2.4, plus reading the best pages |
| Connectors | Each needs a token or Google setup. | Test each live; hide any that fail |

Add a test that fails when a phone switch names something the Brain does not have.

## Phase 4: Screens (needs the owner's reference images first)

1. Home opens on an empty prompt: replace with Today (needs you, changed, waiting).
2. Briefing, Tasks, Schedules and Assistants are hidden under "More tools".
3. The chat header shows the model name and up to five buttons.
4. Answer footer shows model, tokens and cost on every reply: move behind a tap.
5. Check every screen in light, dark, large text, and on a small and a large iPhone.

## Order and proof

1, then 2, then 3, then 4. Each phase ships as its own TestFlight build. A phase is done only after tests pass,
live calls succeed, and a 20-question check on a real iPhone shows no blank or cut-off answer.
