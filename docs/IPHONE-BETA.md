# PocketMind for iPhone

The iPhone client uses React Native, Expo SDK 58, native navigation and Swift extensions. Cloud chats use OpenRouter through the owner's private Worker. The iOS app never needs an OpenRouter API key. A separate scratchpad runs on Apple Intelligence when available. It does not fall back to cloud inference. The minimum deployment target is iOS 18. The local model requires a compatible iPhone with iOS 26 or newer, Apple Intelligence enabled and the model downloaded.

## Design decisions

Product documentation reviewed through Exa on December 26, 2026. The references describe the vendors’ products. The PocketMind column describes the implementation in this branch and does not establish physical-device acceptance.

| Reference | What matters on a phone | PocketMind |
| --- | --- | --- |
| [ChatGPT Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt) | Keep work with its instructions, conversations and files | Project chat, library and separate recall. Review a saved note, pin or forget it and navigate to its source chat when available. |
| [ChatGPT Temporary Chat](https://help.openai.com/en/articles/8914046-temporary-chat-in-chatgpt) | Explain what happens to private questions | Memory off disables personalization and learning. The transcript stays in history. The separate on-device scratchpad clears on close. |
| [Claude memory](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context) and [artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) | Reuse context and inspect generated work outside the message | Search history, explicitly save selected details, edit notes, inspect generated artifacts. |
| [Perplexity research and council](https://www.perplexity.ai/help-center/en/articles/2026102603-deep-research-and-model-council-in-computer) | Gather sources for a factual question or compare independent answers | Separate Research and Council modes. Research uses Exa. Council compares selected OpenRouter models without web tools. |
| [Gemini Gems](https://support.google.com/gemini/answer/15146780?co=GENIE.Platform%3DiOS&hl=en) and [Live](https://support.google.com/gemini/answer/15274899?co=GENIE.Platform%3DiOS&hl=en) | Reusable instructions and quick camera access | Custom assistants, iOS camera shortcut and image attachments. Continuous two-way voice and live screen sharing are outside this build. |

## Search without a model

Choose **Find sources** in a new chat or **Search with Exa** in the drawer. The search uses your query, any site and date filters, and the configured region. The Brain checks your budget and asks Exa for up to seven sources, with excerpts and publication dates when available. This works independently of the OpenRouter key. Tap a result to read the original page, share its link or add it to the Library. Saving a page starts a separate background import that may use OpenRouter for a summary.

In **Library**, tap a note, link or document to open the saved copy. Search its paragraphs or select text to copy. Search within the saved copy runs on the iPhone. Opening the copy needs a Brain connection. **Open original** visits the website separately. Extracted text remains available when an AI summary could not be generated.

Under Settings → Brain connection, **Check connection** verifies OpenRouter separately from the server. A reachable Brain can have a rejected model key.

## Personal data and cost

- Real connections require HTTPS. A missing server endpoint returns an error. The separately selected demo uses sample data.
- [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/graph-api) runs model routing and recall in parallel. The Brain's Durable Object stores persistent memories. [LangSmith](https://docs.langchain.com/langsmith/mask-inputs-outputs) is optional. See [memory and tracing](../brain/MEMORY-AND-TRACING.md).
- [Exa Search](https://exa.ai/docs/reference/search) receives public search terms. [Exa Contents](https://exa.ai/docs/reference/get-contents) receives public URLs. Only use Research for material that can be sent to those services. Search and model calls can incur provider charges. Check Settings → Usage for seven or thirty days of usage and Settings → Budget to change the limits.
- Enabling Siri and widgets makes the owner token available to app extensions through the shared Keychain group. Widget summaries and task titles can be visible outside the app. Face ID protects the main app.
- Keep Apple, Exa, OpenRouter, LangSmith and PocketMind credentials outside source and build logs.

## Release checklist

1. Use the linked Expo project @kaushik1004/pocketmind under mobile/. Keep the root shared/ directory in the build archive. Install the locked packages in mobile/ with npm ci. Run npm run typecheck, npm run lint, npm run test:native, and npm test -- --runInBand --watchman=false.
2. Use Expo's [app extension signing](https://docs.expo.dev/build-reference/app-extensions/) for com.kaushikmaddula.pocketmind, .share and .widgets with group.com.kaushikmaddula.pocketmind on team 873AX79CMH. Check push capability and the APNs credential separately.
3. From mobile/ run eas credentials:configure-build -p ios -e testflight when first-time setup is needed. Build using eas build -p ios --profile testflight --non-interactive. Use only the resulting build ID in eas submit -p ios --profile testflight --id BUILD_ID. Verify the [App Store Connect record](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/) and [internal testing status](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) before announcing tester availability.
4. On the iPhone, connect the Brain and test an ordinary reply, turn off memory for a new chat and inspect history. Compare two models, run a public research question and open two sources. Save a note in one project and check that it is unavailable in another. Check offline outbox and reconnect.
5. Test Face ID after backgrounding, the camera permission prompt, share sheet review, long-press shortcuts, connected widgets, Siri, alerts and Live Activities. Check that disconnecting clears access. Test the scratchpad in airplane mode on a supported iPhone.
