# PocketMind v2 — Plan

Starts after v1 is integrated, verified, and committed. Same rules as v1: agents own disjoint folders, the controller owns
foundation files (`types.ts`, `db.ts`, `settings.ts`, `App.tsx`, `components/ui`), and contracts are stubbed first.

## Features
| # | Feature | Why it matters on a phone |
|---|---|---|
| 1 | **Web search** (provider-native: OpenRouter web plugin, OpenAI `web_search` tool, xAI search tool) with source chips | Current answers without leaving the app; no extra key |
| 2 | **Voice**: dictation (OpenAI transcription if key, else Web Speech) + read-aloud (OpenAI TTS if key, else speechSynthesis) | Typing on a phone is slow |
| 3 | **Assistants** (saved persona = instructions + default model + memory setting + emoji) and **prompt library** (`/` in composer) | One tap to "Translator", "Coder", "Tutor"; reuse favourite prompts |
| 4 | **Compare mode** (`/compare`): one prompt → 2–4 models, swipeable cards, "Continue with this one" | The whole point of having every model |
| 5 | **App lock** (PIN, PBKDF2-hashed, auto-lock after inactivity / on background) | Your keys = your money |
| 6 | **Usage dashboard** (`/usage`): spend by day / model / provider, tokens, OpenRouter credit | Know what each model costs you |
| 7 | **Share / export a chat** (Markdown via share sheet or download, copy all) | Send answers to other apps |
| 8 | **Interrupted-reply recovery**: iOS kills streams when the app is backgrounded → "Continue" resumes from the partial answer | Most common mobile failure |

## Agent split
| Agent | Owns | Delivers |
|---|---|---|
| Search | `src/lib/providers/**` (extend), `src/features/search/**` | `webSearch` + `onCitations` in providers; `SearchToggle`, `SourcesList` components |
| Voice | `src/lib/voice/**`, `src/features/voice/**` | `MicButton` (returns text), `ReadAloudButton` |
| Assistants | `src/lib/assistants/**`, `src/features/assistants/**` | `/assistants` screen, `AssistantPicker`, `PromptMenu` |
| Compare | `src/features/compare/**` | `/compare` screen |
| Insights & lock | `src/features/lock/**`, `src/features/usage/**`, `src/lib/exportChat.ts` | `LockGate`, PIN setup sheet, `/usage` screen, chat export |
| Integration (after the five) | `src/features/chat/**`, `src/features/settings/**`, `src/features/history/**` | Wires every v2 component into chat, settings and drawer; interrupted-reply recovery |

## Foundation changes (controller, before dispatch)
- `types.ts`: `Citation`, `Message.citations`, `Message.interrupted`, `Conversation.assistantId`, `Assistant`, `SavedPrompt`,
  `Settings.webSearch`, `Settings.lock` (`pinHash`, `salt`, `autoLockMinutes`), `Settings.voice`.
- `db.ts`: version 2 with `assistants`, `prompts` tables.
- `App.tsx`: routes `/compare`, `/assistants`, `/usage`; `LockGate` wrapper.
- Contract stubs for every component above.
