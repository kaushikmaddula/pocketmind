# PocketMind for iPhone

The iPhone client uses React Native, Expo SDK 58, native navigation and Swift extensions. Cloud chats use OpenRouter through the owner's private Worker. The iOS app never needs an OpenRouter API key. A separate scratchpad runs on Apple Intelligence when available. It does not fall back to cloud inference. The minimum deployment target is iOS 18. The local model requires a compatible iPhone with iOS 26 or newer, Apple Intelligence enabled and the model downloaded.

## Design decisions

Product documentation reviewed through Exa on December 26, 2026. The references describe the vendors’ products. The PocketMind column describes the implementation in this branch and does not establish physical-device acceptance.

| Reference | What matters on a phone | PocketMind |
| --- | --- | --- |
| [ChatGPT Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt) | Keep work with its instructions, conversations and files | Project chat, library and separate recall. Review a saved note, pin or forget it and navigate to its source chat when available. |
| [ChatGPT Temporary Chat](https://help.openai.com/en/articles/8914046-temporary-chat-in-chatgpt) | Explain what happens to private questions | Memory off disables personalization and learning. The transcript stays in history. The separate on-device scratchpad clears on close. |
| [Claude memory](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context) and [artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) | Reuse context and inspect generated work outside the message | Search history, explicitly save selected details, edit notes, inspect generated artifacts. |
| [Perplexity research and council](https://www.perplexity.ai/help-center/en/articles/2026102603-deep-research-and-model-council-in-computer) | Gather sources for a factual question or compare independent answers | Research uses Exa. The double-check option reviews an answer with a second DeepSeek Flash pass. |
| [Gemini Gems](https://support.google.com/gemini/answer/15146780?co=GENIE.Platform%3DiOS&hl=en) and [Live](https://support.google.com/gemini/answer/15274899?co=GENIE.Platform%3DiOS&hl=en) | Reusable instructions and quick camera access | Custom assistants, iOS camera shortcut and image attachments. Continuous two-way voice and live screen sharing are outside this build. |

## One cloud model

OpenRouter runs DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash-1214`) for all cloud generation. This includes ordinary answers, Research, saved assistants, tasks, summaries and double-checks. Older model selections are ignored. Historical replies keep their original labels. A failed call never escalates to a more expensive model. The separate on-device writing page uses Apple Intelligence. BGE-M3 maintains the memory search index.

Short bold phrases in replies appear in lavender for a key point, mint for an action and amber for a caution. Bold text remains readable without color. The colors reflect the phrasing of the answer. They do not indicate confidence, accuracy or source quality.

For a public question, try **Research**. Quick research uses up to one Exa query, standard uses two and deep uses three. The writer and reviewer share the resulting evidence. If the writer is offline, PocketMind can still show the source list. In **Reply options**, choose **Always double-check answers** to ask the same model for a second pass. More passes and more source lookups can cost more even on Flash. Multi-model Council, cloud image generation and audio transcription are unavailable. For a scanned PDF, send images of the pages.

## Search without a model

Tap the magnifying glass in the chat header, **Search sources** in a new chat or **Search with Exa** in the drawer. Type a query, use **Filters** to narrow it and tap **Find sources**. The search field in the history drawer searches your chats separately. The search uses your query, any site and date filters, and the configured region. The Brain checks your budget and asks Exa for up to seven sources, with excerpts and publication dates when available. This works independently of the OpenRouter key. Tap a result to read the original page, share its link or add it to the Library. Saving a page starts a separate background import that may use OpenRouter for a summary.

In **Library**, tap a note, link or document to open the saved copy. Search its paragraphs or select text to copy. Search within the saved copy runs on the iPhone. Opening the copy needs a Brain connection. **Open original** visits the website separately. Extracted text remains available when an AI summary could not be generated.

Under Settings → Brain connection, **Check connection** verifies OpenRouter separately from the server. A reachable Brain can have a rejected model key.

## Personal data and cost

- Real connections require HTTPS. A missing server endpoint returns an error. The separately selected demo uses sample data.
- [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/graph-api) plans the response and retrieves memories in parallel. The Brain's Durable Object stores persistent memories. [LangSmith](https://docs.langchain.com/langsmith/mask-inputs-outputs) is optional. See [memory and tracing](../brain/MEMORY-AND-TRACING.md).
- [Exa Search](https://exa.ai/docs/reference/search) receives the current question by default for eligible online requests. PocketMind excludes the rest of the conversation from the automatic query. Sensitive text detection is imperfect. Switch **Exa off** before typing private details. Memory-off chats and turns with attachments skip automatic search. [Exa Contents](https://exa.ai/docs/reference/get-contents) receives public URLs. Only use Research for material that can be sent to those services. Search and model calls can incur provider charges. Check Settings → Usage for seven or thirty days of usage and Settings → Budget to change the limits.
- Enabling Siri and widgets makes the owner token available to app extensions through the shared Keychain group. Widget summaries and task titles can be visible outside the app. Face ID protects the main app.
- Keep Apple, Exa, OpenRouter, LangSmith and PocketMind credentials outside source and build logs.

## Internal TestFlight builds

PocketMind uses the existing [App Store Connect record](https://appstoreconnect.apple.com/apps/6852449710/testflight/ios) for `com.kaushikmaddula.pocketmind`. Only the private **PocketMind Internal** group should receive this beta. Keep automatic access to all builds and public invitation links disabled.

1. Use EAS CLI 28.5.0 or newer in `mobile/`. The older 24.0.0 CLI failed during Apple login with “iTunes service key is empty”. The [Expo issue](https://github.com/expo/eas-cli/issues/4394) describes the login failure. Keep the linked Expo project `@kaushik1004/pocketmind` and root `shared/` directory in the build archive. Install locked packages with `npm ci`. Run `npm run typecheck`, `npm run lint`, `npm run test:native` and `npm test -- --runInBand --watchman=false`.
2. Follow Expo's [app extension signing guide](https://docs.expo.dev/build-reference/app-extensions/). Check the App Store profiles for the host, `.share` and `.widgets` on team `873AX79CMH` with App Group `group.com.kaushikmaddula.pocketmind`. Run `eas credentials:configure-build -p ios -e testflight` only when credentials need updating. Verify APNs delivery on a device separately.
3. For a [local EAS build](https://docs.expo.dev/build-reference/local-builds/) on a Mac with Xcode, CocoaPods, Python 3 and Fastlane, run `./scripts/build-internal-ios.sh` from `mobile/`. This sets `CURRENT_PROJECT_VERSION` from the EAS build number so both generated extension plists match the app. The script adds `testFlightInternalTestingOnly: true` and `manageAppVersionAndBuildNumber: false` to Fastlane’s generated export options. The standard store profile alone does not apply these settings. This step builds locally without uploading. Confirm the internal-only export setting, validate all three signatures, check the build number and use [Apple’s uploader](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/). Verify processing and [internal group access](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) for the approved tester before announcing availability.

## On the iPhone

Choose **Connect my Brain**, confirm the intended HTTPS address and enter the Brain owner token. Keep provider API keys on the server. Tap **Connect**, then send a public question and check the **DeepSeek Flash** header. If the reply fails, check **Settings → Brain connection → Check connection** for both server and OpenRouter status.

1. Test an ordinary reply, turn off memory for a new chat and inspect history. Confirm the Exa toggle and double-check controls, run a public research question and open two sources. Save a note in one project and check that it is unavailable in another. Check offline outbox and reconnect.
2. Test Face ID after backgrounding, the camera permission prompt, share sheet review, long-press shortcuts, connected widgets, Siri, alerts and Live Activities. Check that disconnecting clears access. Test the scratchpad in airplane mode on a supported iPhone.
