# Research, voice and diagnostics in PocketMind

## Why a report could fail after all searches had finished

The affected release shared the writer’s output budget with reasoning. A model could use that entire budget before emitting visible text. The former writer treated an empty stream and a provider failure alike. It returned the fallback text to the ordinary completion path, so the chat recorded success and only offered an icon for regeneration.

Research requests now explicitly disable reasoning on DeepSeek Flash. The writer accepts a finished answer with in-range numbered citations. On a recoverable failure it discards the partial stream, then makes one smaller call with the existing Exa results. The retry does not redo the search. Stop, budget limits and terminal provider restrictions are respected. A separately requested manual retry can repeat the search and will be billed as a new turn.

The final digest is a labeled selection of source excerpts. It does not pretend to be a verified answer. The Brain treats an unsuccessful synthesis as an error so it cannot feed normal after-turn learning. If a separate reviewer times out, the visible draft is labeled as unchecked. Check the original sources for factual support.

## Debugging a report

Use **Settings → Brain connection → Check recent issues**. The summary checks the latest 100 events and shows up to five matching issues. A paired client can page through the owner-only journal using `GET /v1/diagnostics/log?limit=100` and supply `before` from the previous response’s `next`. The maximum page size is 500. A run ID links relevant stages. Compare the writer's elapsed milliseconds, retry flag and category to the final answer’s status, source count and output and reasoning token counts. The diagnostic state and the independent run-replay store serve different purposes.

The journal covers authenticated route templates, chat and task run events, and selected mobile failures and operations. It stores no raw exception, message, transcription, API key, tool input or audio. The rolling 31-day window is enforced on reads. A daily Durable Object alarm prunes older rows. The normal transcript and run replay follow their existing storage rules. Mobile events are best effort. The phone keeps daily counters for network failures where the Brain cannot see the failed call. There is no external analytics or raw crash dump service in this feature.

## Voice controls

Test microphone access with a real device. Confirm that granting the two permissions allows partial text to update in place and that **×** keeps the original typed draft. Finishing should leave editable text and never send automatically. The native capture requires on-device speech recognition, stops after approximately 58 seconds, and releases the audio session when the app loses focus. Where the selected locale is unavailable, the native module tries English (India) and English (US). On an unsupported phone it suggests the keyboard microphone.

The optional speaker reads new answers in sentence-sized chunks through iOS speech synthesis. It skips code blocks and URLs. Test with Silent Mode off. Reopening a conversation must never play its history. Starting a new recording must stop any read-aloud queue. Memory-off chats disable automatic playback.

## Charts

The native artifact screen recognizes the Brain’s series format and legacy Chart.js datasets. The chart renders locally as static SVG with an accessible table. No script or CDN is required. A failed WebView falls back to native rows. Inputs are limited to 12 series and 2,000 data points. Test a bar chart with January, February and March values 4, 7 and 5 respectively. Also check malformed input, negative numbers, duplicate categories, missing points and malicious label text.
