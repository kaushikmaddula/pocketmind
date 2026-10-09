# PocketMind — Spec (v1)

A personal AI chat PWA for iPhone/Android. Bring your own keys: OpenRouter, OpenAI, xAI (Grok).
Everything runs on-device. No backend, no accounts, no analytics. Keys are only ever sent to their own provider.

Verified 2026-10-09: OpenRouter, OpenAI (`/v1/models`, `/v1/chat/completions`, `/v1/responses`) and xAI
(`/v1/models`, `/v1/chat/completions`, `/v1/responses`) all answer CORS preflights with `Access-Control-Allow-Origin`,
so the browser calls providers directly.

## Product goals
- Fast and clean. Feels native on a phone: one column, bottom composer, 44px tap targets, safe-area aware,
  16px+ inputs (no iOS zoom), instant navigation, no layout jank while streaming.
- Every model from every key in one picker. Input controls adapt to what the selected model accepts.
- Personal memory: the assistant remembers facts about the user across chats (on-device, editable).

## v1 features
### Onboarding & keys
- First run: welcome screen → enter any of the 3 keys (at least one). Each key is validated live and shows ✅/❌.
- Optional "Install to Home Screen" hint (iOS: Share → Add to Home Screen; Android: native prompt).
- Settings: add / replace / remove keys; shows OpenRouter credit balance.

### Model catalog
- Merged list of chat-capable models across configured providers, grouped by provider.
- Per model: name, provider, context length, input modalities, output modalities, price, reasoning support.
- Search, filter chips (Images in, PDF in, Reasoning, Image out, Free), favorites, recently used.
- OpenAI/xAI listings are enriched from OpenRouter's public catalog (no key needed) where ids match.
- Cached in IndexedDB; refreshed when keys change or cache is older than 6h; manual refresh.

### Chat
- Streaming replies; stop; regenerate; edit-and-resend a user message; copy.
- Markdown (GFM tables, code blocks with copy + syntax highlight, LaTeX via KaTeX). Raw HTML is never rendered.
- Switch model mid-chat; every assistant message is labeled with the model that wrote it.
- Collapsible "Thinking" block when the model streams reasoning. Reasoning effort control when supported.
- Token + cost per message and per chat.
- Per-chat system prompt. Per-chat memory toggle (off = incognito: memory is neither read nor written).
- Friendly, actionable errors: invalid key, no credits, rate limit, model unavailable, context too long, offline.

### Adaptive input / output
- Image attach (camera + gallery) only if model input includes `image`. Images are downscaled (max 2048px, JPEG q0.85).
- PDF/file attach only if model input includes `file`.
- Switching to a model that can't read existing attachments in the chat → inline warning.
- Image-output models render generated images inline; tap to view full screen; save/share.

### Personal memory
- Memories = short facts about the user ("Lives in Pune", "Prefers TypeScript", "Vegetarian").
- Read: when memory is on, all memories (most recent first, capped ~2k tokens) are injected into the system prompt.
- Write (auto): after each completed assistant turn, a background call to the **helper model** sends the latest
  exchange + existing memories and gets back JSON ops `{add:[], update:[{id,text}], delete:[id]}`. Applied silently.
  A subtle "Memory updated" chip appears under the message, tappable to view.
- Write (manual): "Remember this" action on any message; Memory screen to add / edit / delete / clear all.
- Global toggles: Memory on/off, Auto-learn on/off. Per-chat incognito.
- Helper model also generates chat titles. Default helper = cheapest capable chat model available; user can change.

### App
- Installable PWA (standalone, icons, theme color). Dark (default) / light / system theme.
- Offline: app shell + history open offline; sending requires network (clear offline state).
- Backup: export everything to a JSON file (keys excluded unless explicitly ticked); import (merge).
- `navigator.storage.persist()` requested after onboarding.
- Security: no `dangerouslySetInnerHTML` with model output; strict CSP meta; keys never logged.

## v2 (not now)
Web search (provider-native), compare mode (2–4 models side by side), voice in/out, saved assistants/personas,
PIN app lock encrypting keys, resume interrupted streams.

## v3 (not now)
Projects, MCP tools / agent loop, artifacts preview, optional encrypted sync.

## Architecture
- Vite + React 19 + TypeScript (strict) + Tailwind CSS v4 + vite-plugin-pwa.
- Routing: `wouter`. Icons: `lucide-react`. Persistence: Dexie (IndexedDB) + `dexie-react-hooks` (`useLiveQuery`).
  Ephemeral UI state: `zustand`. Markdown: `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `rehype-highlight`.
- Dexie is the source of truth. Screens read with `useLiveQuery`. Streaming text is buffered in memory and flushed to
  Dexie at most every ~250ms and on finish.

### Folder ownership
| Path | Owner |
|---|---|
| `src/lib/types.ts`, `src/lib/db.ts`, `src/lib/settings.ts`, `src/lib/id.ts`, `src/lib/format.ts`, `src/lib/cn.ts`, `src/components/ui/**`, `src/App.tsx`, `src/main.tsx`, `src/index.css`, config files | Foundation (controller) |
| `src/lib/providers/**`, `src/lib/catalog/**`, `src/lib/cost.ts` | Providers agent |
| `src/features/chat/**` | Chat agent |
| `src/features/onboarding/**`, `src/features/settings/**`, `src/features/models/**`, `src/features/pwa/**`, `src/lib/backup.ts` | Setup agent |
| `src/lib/memory/**`, `src/lib/afterTurn.ts`, `src/features/memory/**`, `src/features/history/**` | Memory agent |

### Cross-module contracts (signatures are binding)
See the stub files — each exports the exact signatures the owner must implement:
- `src/lib/providers/index.ts` — `validateKey`, `listModels`, `streamChat`, `completeText`, `getOpenRouterCredits`, `ProviderError`.
- `src/lib/catalog/index.ts` — `useModels`, `useModel`, `refreshCatalog`, `pickHelperModel`.
- `src/lib/memory/index.ts` — `buildMemoryPrompt`, `addMemory`, `rememberFromMessage`.
- `src/lib/afterTurn.ts` — `onTurnComplete`.
- `src/features/models/ModelPickerSheet.tsx` — `ModelPickerSheet`.
- `src/features/history/HistoryDrawer.tsx` — `HistoryDrawer`.

### Routes
| Route | Screen | Owner |
|---|---|---|
| `/welcome` | Onboarding | Setup |
| `/` | New chat | Chat |
| `/c/:id` | Chat | Chat |
| `/settings` | Settings (keys, models, theme, memory toggles, backup, about) | Setup |
| `/memory` | Memory manager | Memory |

If `settings.onboarded` is false, every route redirects to `/welcome`.

## Design system
- Tokens are CSS variables in `src/index.css`, exposed as Tailwind colors: `bg`, `surface`, `surface-2`, `border`,
  `text`, `muted`, `accent`, `accent-fg`, `danger`, `success`. Use these only — no raw hex in components.
- Type: system font stack. Body 16px. Radius: `rounded-xl` controls, `rounded-2xl` cards/sheets.
- Shared primitives in `src/components/ui`: `Button`, `IconButton`, `Sheet`, `TextField`, `Switch`, `ListGroup`/`ListRow`,
  `Spinner`, `toast()` + `<Toaster/>`, `Screen` + `TopBar` (safe-area aware page shell). Prefer these over new ones.
- Motion: 150–250ms ease-out; respect `prefers-reduced-motion`.
