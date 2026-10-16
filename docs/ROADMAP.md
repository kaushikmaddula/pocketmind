# PocketMind — Roadmap to "my personal AI" (v2.0+)

Written 2026-10-16. Starting point: v1.3.0 live at https://pocketmind-omega.vercel.app.

Goal: turn PocketMind from a chat window over OpenRouter into a **native personal AI app** that knows its owner,
gives specific (not generic) answers, works through subagents, and **does things on the owner's behalf** with the owner's approval.
It stays a personal, single-owner tool — no accounts, no monetization.

---

## 1. Why answers feel generic today (the real diagnosis)

What the app sends on every turn (`src/lib/engine/systemPrompt.ts`, `src/lib/memory/prompt.ts`):

1. One fixed default persona (good, but generic by nature).
2. Date / time / locale.
3. Memories: a flat list, newest first, cut at ~6,000 characters. Not chosen by relevance; older facts silently drop off.
4. Optional provider web search.

What it **cannot** do: there is no tool calling anywhere in `src/lib`. The model cannot open a page, run code, look at
the owner's files or projects, check its own answer, ask another model, or take an action. One model, one shot, chosen by hand.

So the fix is not a better prompt. It's a real **harness**: context about the owner, tools, planning, checking, routing.

---

## 2. The big shape

```
 ┌──────────────── Native app (iPhone first, Android same codebase) ────────────────┐
 │ Chat · Tasks inbox · Approvals · Library · Memory · Agents · Settings            │
 │ Share sheet · Widgets · Siri/Shortcuts · Action button · Notifications · Face ID  │
 │ Fast chat loop runs on the phone (keys in Keychain)                               │
 └───────────────────────────────┬───────────────────────────────────────────────────┘
                                 │ encrypted, private, owner-only
 ┌───────────────────────────────▼───────────────────────────────────────────────────┐
 │ "Brain" server (Cloudflare: Agents SDK / Durable Objects, Workflows,              │
 │  Browser Rendering, Sandbox, R2 files, Vectorize memory search)                   │
 │ Orchestrator + subagents · long tasks keep running when the phone sleeps          │
 │ Schedules & watchers · connectors (Google, GitHub, Vercel, …) via MCP             │
 │ Approval gates · audit log · budget caps                                          │
 └───────────────────────────────┬───────────────────────────────────────────────────┘
                                 ▼
                 OpenRouter (every model) + OpenAI + xAI
```

**Shared core.** The provider, engine, memory, assistants and sync code in `src/lib` is mostly plain TypeScript.
It moves into a shared `core/` package used by the native app, the web app (kept as the desktop/Mac client) and the
server — so the harness is written once.

**Hybrid by design.** Quick chats stay on the phone (fast, works with no server). Anything long, scheduled, or acting
on accounts runs on the Brain server, so iOS killing a backgrounded app no longer kills the work.

---

## 3. Native app

**Recommendation: Expo (React Native), iPhone first, Android from the same code.**

| Option | Feel | Effort | Verdict |
|---|---|---|---|
| Keep PWA | WebKit quirks (the iOS 26 strip/gap bugs), no widgets/Siri/share sheet, keys in browser storage | none | not enough |
| Capacitor wrapper | Still a web view; adds some native plugins | ~1 week | quick but same feel |
| **Expo / React Native** | Real native lists, keyboard, haptics, gestures; full iOS/Android features | 2–4 weeks | **recommended** |

Reuse: `core/` logic as-is; Markdown/math rendering can reuse the current React component via Expo DOM components;
storage moves from IndexedDB (Dexie) to SQLite; streaming via `expo/fetch`.

What native unlocks:
- **Keys in Keychain/Keystore** behind Face ID (fixes today's gap: the PIN only hides the screen; keys are unencrypted).
- **Share sheet**: share any text, link, screenshot, PDF or photo from any app → "Ask PocketMind" / "Save to Library" / "Make a task".
- **Widgets & lock screen**: quick ask, today's briefing, running tasks, pending approvals.
- **Siri / Shortcuts / Action button** (App Intents): "Ask PocketMind…", and PocketMind can run *the owner's* Shortcuts.
- **Android**: set as the default assistant app (long-press power), Quick Settings tile.
- **Push notifications** with inline reply and Approve/Reject buttons.
- **Camera "look" mode**: point at a thing, a bill, a whiteboard, a screen → ask.
- **On-device model** (Apple Foundation Models on iOS 26) for free/offline small jobs: titles, memory tagging, quick rewrites.
- Real background refresh, haptics, native scroll and keyboard — no more layout-gap fixes.

Needs before starting: **paid Apple Developer account** (free signing expires every 7 days and blocks share
extensions/widgets), final app name + bundle ID, and **the owner's reference images for the new UI** (design pause rule).

---

## 4. Better answers — the harness

| # | Upgrade | What changes for the owner |
|---|---|---|
| H1 | **"About me" profile** — a short interview once (work, projects, goals, how the owner likes answers, where the owner lives, money/units) kept as a living doc the owner can edit | Answers start from *the owner's* situation, not a generic person's |
| H2 | **Smart memory** — typed memories (facts, preferences, people, projects, decisions), picked by relevance with semantic search instead of "newest 6,000 chars"; a background curator merges duplicates and asks "is this still true?" | It stops forgetting old things and stops repeating irrelevant ones |
| H3 | **Tools** — read a web page in full, search, run code (math, data, charts), open the owner's files/library, check the owner's projects, calculator, date/time maths | It looks things up and computes instead of guessing |
| H4 | **Auto model routing** — a cheap classifier picks the best model per task from the owner's preference table (coding, research, writing, quick, image, vision), with OpenRouter fallbacks | No more manual picking; strong model when it matters, cheap when it doesn't |
| H5 | **Think → check loop** for hard questions: plan, answer, a critic model checks it against the question and facts, then revise | Fewer confident wrong answers |
| H6 | **Council** — the existing Compare mode plus a judge that merges the best parts and flags where models disagree | One best answer from 3 models, not 3 answers to read |
| H7 | **Style card** — 👍/👎 + "why" and the owner's edits feed a learned style guide with good/bad examples | It learns *the owner's* taste over weeks |
| H8 | **Ask before big work** — for under-specified big tasks it asks 1–3 sharp questions first | Less wasted effort and tokens |
| H9 | **Answer eval set** — 30–50 of the owner's real questions with what a great answer looks like; re-scored every time prompts/models change | "Better" becomes measurable, not a feeling |
| H10 | **Grounding** — every factual claim from tools carries a source; "I checked / I didn't check" is visible | The owner knows what to trust |

---

## 5. Subagents

The main chat becomes an **orchestrator**. It answers directly when it can, otherwise it hands work to specialists,
in parallel where possible. Each specialist has its own model (via OpenRouter), its own tools, a token/₹ budget,
a visible step trace, and can be stopped.

| Agent | Does | Typical model |
|---|---|---|
| Researcher (×N in parallel) | search, read pages, extract facts with sources | fast + cheap |
| Writer / Editor | turns findings into the final answer in the owner's style | strongest writer |
| Critic / Verifier | checks facts, maths, and "did we answer what the owner asked" | different family from the writer |
| Coder | writes and runs code in a sandbox, makes charts/files | strong coder |
| Analyst | spreadsheets, CSVs, bank statements, comparisons | strong + code |
| Planner | breaks a goal into steps/tasks, tracks them | reasoning model |
| Operator | performs actions through connectors — always via approval gates | reliable tool-caller |
| Watcher / Scheduler | recurring jobs, monitors, briefings | cheap |
| Memory Curator | background tidy-up of memory and profile | cheap |
| Shopper | product/price research for India, compares, tracks drops | fast + search |

Modes built on top:
- **Deep research**: planner → 3–8 researchers → writer → critic → cited report, runs on the server, push when done.
- **Custom agents**: the owner defines new ones (instructions + model + tools + schedule), like today's Assistants but with tools.

---

## 6. Doing things on the owner's behalf

Connectors are MCP servers (many already exist) or direct APIs, all held on the Brain server.

| Area | Read | Act (with approval) |
|---|---|---|
| Gmail | summarise inbox, find things, extract bills/OTP-free info | draft replies, send, label/archive |
| Google Calendar | today/this week, free slots | create/move events, invite people |
| Google Drive / Docs / Sheets | search and read docs | create docs, append rows |
| GitHub + Vercel (**dev cockpit**) | status of all the owner's repos, failed deploys, open PRs | open issues, kick off Codex / Claude Code tasks, redeploy previews |
| Phone (iOS Shortcuts / Android intents) | reminders, contacts | set reminders/alarms, run the owner's Shortcuts |
| Messaging | — | WhatsApp has no personal API: prepare a pre-filled message the owner taps to send; Telegram bot for two-way |
| Web | browse any site in a headless browser | fill forms, book, compare — stops before paying |
| Notes / Notion | search | save notes, create pages |

**Safety rules (non-negotiable):**
- Three levels: *read freely* · *draft, then one-tap approve* · *never without asking* (money, deleting, public posts,
  messages to people the owner hasn't whitelisted).
- Approvals inbox + push buttons; every action is logged with what was sent.
- Per-day and per-task spending caps on AI tokens; a kill switch for all agents.
- The server is owner-only (passkey/device key); account tokens are encrypted at rest.

**Proactive:**
- Morning briefing (calendar, important mail, project/deploy status, weather, anything due).
- Watchers: price drops, a website changing, a deploy failing, a reply the owner's waiting on.
- Weekly review: what got done, what's stuck, money spent on AI.

---

## 7. Everyday chat upgrades

- Projects/folders with their own instructions, files and memory.
- Branch a chat from any message; pin messages and chats.
- Search across all chats by meaning ("what did I decide about the car app?").
- **Library**: PDFs, docs, links, screenshots, YouTube links → summarised, searchable, quoted with page/time references.
- **Artifacts / canvas**: live HTML previews, documents the owner edits together with the AI, charts, diagrams, tables to CSV.
- Image studio: generate and edit images with whatever image models OpenRouter offers.
- Saved workflows: "research → comparison table → draft email", run with one tap or on a schedule.
- Prompt variables in the prompt library; Mac keyboard shortcuts on the web client.
- Budget and usage alerts per feature and per agent.

## 8. Optional life modules (pick two later)

Journal + weekly reflection · personal people notes (birthdays, last conversation) · expenses from receipt photos ·
reading/watch list · goals and habit check-ins · learning with spaced repetition.

---

## 9. Phases

| Phase | What | Rough size |
|---|---|---|
| 0 Housekeeping | README + tracker, fix flaky test, split the 600 KB Markdown chunk, delete 8 merged branches, write the answer eval set (H9) | 1–2 days |
| 1 Brain v1 (in the current app) | Tool-calling loop, page reader, code run, smart memory + profile (H1–H3), auto routing (H4), feedback + style card (H7), think→check (H5) | 1–2 weeks |
| 2 Native app | Shared `core/`, Expo app on iPhone + Android, Keychain/Face ID, share sheet, widgets, Siri/Shortcuts, notifications | 2–4 weeks (after reference images) |
| 3 Brain server + subagents | Cloudflare server, orchestrator + specialists, deep research, tasks inbox, push | 2–3 weeks |
| 4 Actions | Connectors (Google, GitHub/Vercel cockpit first), approval gates, audit log, browser agent | 2–3 weeks |
| 5 Proactive | Briefings, watchers, scheduled agents, weekly review, life modules | ongoing |

Why harness first: it makes answers better immediately in the app the owner already uses, and the same code moves into the
native app and server unchanged.

## 10. Costs to expect

- Normal chat: same as today.
- Subagent runs multiply tokens — a deep research run can cost many times a normal chat. Hence caps and a cheap/strong
  model split per agent.
- Cloudflare: likely the Workers Paid plan (about $5/month) once Sandbox/containers are used.
- Apple Developer Program: $99/year. Google Play developer account: one-time $25 (only if Android goes beyond sideloading).

## 11. Decisions needed from the owner

1. iPhone only first, or iPhone + Android together? Is there a paid Apple Developer account?
2. OK to add the private Brain server that holds the owner's OpenRouter key and account logins (changes "no backend")?
3. Which accounts should it act on first?
4. Monthly AI budget cap.
5. Reference images for the native UI before any design work starts.
