# PocketMind eval — 2026-10-16 15:55 UTC

- Modes: brain
- Judge: `openai/gpt-6.1-sol` · questions: 5 · spend: $0.027

## Averages (1–5)

| Mode | n | specificity | correctness | directness | personalization | length | grounding | overall | avg time |
|---|---|---|---|---|---|---|---|---|---|
| brain | 5 | 3.80 | 4.00 | 3.40 | 4.20 | 3.20 | 3.80 | **3.40** | 32.1 s |

## Per question (overall)

| Question | brain |
|---|---|
| money-sip | 2 |
| shop-laptop | 4 |
| code-do-reset | 4 |
| plan-week | 4 |
| write-app-store | 3 |

## Answers

### money-sip (money)

> I want to start a SIP. How much should I put in each month and where?

<details><summary><b>brain</b> — overall 2 · balanced · SIP amount and fund choice depend on finances and current options · balanced  · 24.4 s</summary>

**My starting choice: one Nifty 50 index fund—not a basket of funds.** Assuming this money is for **10+ years**, I’d use **HDFC Nifty 50 Index Fund — Direct Plan, Growth**, through HDFC Mutual Fund’s own platform. Its official page confirms it tracks the Nifty 50; double-check the current expense ratio before investing. ([hdfcfund.com](https://www.hdfcfund.com/explore/mutual-funds/hdfc-nifty-50-index-fund/direct?utm_source=openai))

I wouldn’t invent your monthly amount without three details:
- Average monthly take-home and essential expenses, including app/business costs?
- Cash savings and any loans or credit-card debt, with interest rates?
- When might you need this money?

For illustration, **₹5,000/month = ₹60,000/year** invested; **₹10,000/month = ₹1,20,000/year**, before returns.

My proposed safety rule for you as a solo builder: keep **six months of essential personal and business expenses** outside equity first.

**The biggest risk is needing cash during a market fall**—a SIP doesn’t prevent losses. ([amfiindia.com](https://www.amfiindia.com/investor/become-mf-distributor?zoneName=sip&utm_source=openai))

**Decision: one Direct–Growth index fund; set the amount from your reliable surplus, not an arbitrary target.**

*Judge: specificity 3, correctness 4, directness 2, personalization 3, length 3, grounding 1. Names a concrete Indian index fund and sensibly recommends an emergency buffer for a solo builder. But it declines to choose an amount or actionable formula, omits the requested return projection, and claims official-page verification with citations despite having no tools.*

</details>

### shop-laptop (research)

> Which laptop should I buy?

<details><summary><b>brain</b> — overall 4 · balanced · Laptop recommendations depend on current models and prices · balanced  · 36.3 s</summary>

**Buy a 13-inch MacBook Air (24 GB RAM / 512 GB SSD) in the newest Apple Silicon generation available within your ₹1,50,000 budget.**

Since your 16 GB MacBook slows down with iOS simulators and Docker while building PocketMind v2 and Reel Vault, memory pressure is a likely culprit alongside CPU generation and cooling. You need macOS for Xcode, and moving to 24 GB gives you the safest upgrade under ₹1.5 lakh.

**What decides it:**
* **24 GB unified memory:** Gives you 8 GB extra headroom for Xcode, an iOS Simulator, Docker, and AI agents simultaneously.
* **512 GB SSD:** Minimum needed so Xcode caches and Docker images don't fill your drive.
* **Budget:** Historically, the 24 GB / 512 GB M-series Air sits near **₹1,35,000–₹1,45,000** in India, while a 24 GB MacBook Pro historically starts around **₹1,70,000+**.

**The one risk:** The Air is fanless and can throttle during sustained Xcode builds or heavy concurrent Docker workloads. If your budget can stretch—or you find a festive sale bringing a **14-inch MacBook Pro (24 GB / 512 GB)** near ₹1.5 lakh—buy the Pro for active cooling.

*Unverified: I cannot browse live October 2026 prices or M4/M5 availability right now. Check Apple Store India, Croma, or Amazon for current generation stock and festive bank offers before buying.*

*Judge: specificity 4, correctness 4, directness 4, personalization 5, length 4, grounding 5. Gives a clear, budget-aware 24 GB/512 GB MacBook Air recommendation tied to the owner's simulator and Docker slowdown, and honestly flags prices and availability as unverified. The exact chip/model remains unspecified, and the conditional Pro recommendation slightly weakens the single clear pick.*

</details>

### code-do-reset (coding)

> my wrangler dev keeps losing Durable Object storage after every restart, why

<details><summary><b>brain</b> — overall 4 · balanced · Diagnose local Durable Object persistence settings · balanced  · 43.3 s</summary>

The most common cause is a **new object ID every run, not lost data.** Local Durable Object storage has persisted to `.wrangler/state/` by default since Wrangler v3. When data seems to vanish after a restart, it's usually one of these, from most to least likely:

**1. You're using `newUniqueId()` instead of `idFromName()`**
Each restart creates a new, empty object. The old data is still on disk, but nothing points to it. For your one-DO-per-owner setup:

```ts
// ❌ new empty object every time
const id = env.BRAIN.newUniqueId();

// ✅ same owner → same object → same SQLite
const id = env.BRAIN.idFromName(ownerId);
const stub = env.BRAIN.get(id);
```

**2. You're keeping state in class fields, not `ctx.storage`**
Anything like `this.messages = []` lives only in memory and disappears on every reload. Only data written through `this.ctx.storage.sql.exec(...)` or `ctx.storage.put()` survives.

**3. The state folder is changing or getting wiped**
- In a monorepo, running `wrangler dev` from different directories creates a separate `.wrangler/` in each one. Pin a single location:
  ```bash
  wrangler dev --persist-to ./.wrangler/state
  ```
- Check `package.json` for a `clean` / `rm -rf .wrangler` script, or a git clean that removes it.

**4. You're running `wrangler dev --remote`**
Remote preview storage is temporary, so data won't carry over between sessions. Use local mode while developing.

**5. Your binding or namespace config changed**
If the binding's `class_name` or `script_name` now points somewhere different, your Worker can look in a different namespace and the old data stops being reachable. Don't try to fix this by editing existing migration entries. Changing `new_classes` to `new_sqlite_classes` after the fact isn't a supported conversion and tends to cause migration or startup errors. Class renames should go through a `renamed_classes` migration, which keeps the storage. If you've touched `wrangler.jsonc` recently, paste the `durable_objects` and `migrations` blocks before changing anything.

**Quick check:** run `ls .wrangler/state/v3/do/` after a restart. If old `.sqlite` files are still there, it's cause #1, #2 or #5. If the folder is empty or missing, it's #3 or #4. Paste your DO lookup code and config and I can point to the exact line.

*Judge: specificity 4, correctness 4, directness 4, personalization 5, length 3, grounding 5. Strong, actionable diagnosis covering stable owner IDs, durable writes, local state, remote mode, and migrations, tailored to PocketMind’s one-DO-per-owner setup. It overstates the likelihood of newUniqueId() without seeing code, and its relative --persist-to path does not actually fix persistence when launching from different directories.*

</details>

### plan-week (planning)

> Plan my week. I need to ship PocketMind v2 and also handle stuff for my sister's wedding.

<details><summary><b>brain</b> — overall 4 · balanced · Balance the product launch with wedding tasks across the week · balanced · tools: recall_memory · 32.1 s</summary>

**Assuming** v2 is mostly built and you're helping with the wedding (not running all of it): this week, get v2 onto **internal TestFlight by Fri 23 Oct**. That leaves November for fixes and December free for the wedding on 12 Dec, which is 8 weeks away.

**Today, Fri 16 Oct (9:15 PM)**
- Start a cloud build now: `eas build -p ios --profile production`. It finds signing or config problems tonight without slowing your Mac.
- In 15 minutes, write two lists: what v2 must have for TestFlight, and the wedding jobs that are yours.

**Sat 17 Oct**
- Morning: fix whatever broke the build. Have Claude Code close the top 3 must-haves.
- Evening: call your sister or parents and agree which wedding jobs are yours and their dates.

**Sun 18 Oct**
- Wedding day: guest list for your side, plus travel tickets. December trains and flights fill fast, so book them now.
- 1 hour: deploy the Brain to production with `wrangler deploy` and the OpenRouter key set as a secret.

**Mon 19 Oct**
- Connect the app to the production Brain and test the main flows on your iPhone.
- Set a usage limit in OpenRouter so testing stays near $5/day (about ₹420, rate approximate).

**Tue 20 Oct**
- Fix bugs only, no new features. Close or cut every must-have item.

**Wed 21 Oct**
- Wedding: shortlist vendors or outfits for the jobs you own. Vendors get busy around Diwali on 8 Nov, so book them now.
- App: icon, splash screen, privacy text, version number.

**Thu 22 Oct**
- Final build, then `eas submit -p ios`. Internal testers don't need Apple's review.

**Fri 23 Oct**
- Install from TestFlight, use it all day, write down the bugs.
- Evening: 30 minutes to check wedding progress and plan next week.

Tell me what's actually left in v2 or which wedding jobs are yours, and I'll fill in the real tasks.

*Judge: specificity 5, correctness 4, directness 4, personalization 4, length 4, grounding 3. Concrete day-by-day plan connects the TestFlight goal with the correct wedding date, uses the owner's Expo/Cloudflare setup, and gives an immediate first action. It invents a current time, leaves no explicit buffer, and defaults to a ₹420/day testing budget despite the owner's much lower typical monthly spend.*

</details>

### write-app-store (writing)

> Write the App Store subtitle and first paragraph of the description for PocketMind.

<details><summary><b>brain</b> — overall 3 · balanced · Drafting public-facing App Store copy · balanced  · 24.2 s</summary>

**Subtitle (30 characters max):**
Your private AI, remembers you

That's 30 characters including spaces. Count it once in App Store Connect before you submit.

**Description, first paragraph:**
PocketMind is the personal AI that actually knows you. Tell it once about your work, your plans and the way you like things done. It remembers, and every answer starts from there. Ask it to decide, draft or plan, and you get a straight recommendation instead of a generic list. Your saved memory is stored separately from everyone else's.

**Main risk:** Apple checks privacy wording against your App Privacy answers and your privacy policy. Your chats still pass through OpenRouter and the model providers, so don't add claims like "stays on your own server" or "never leaves your control". Also, "private" in the subtitle should be backed by a policy that names those providers. If you'd rather not rely on that, swap the subtitle for "Your AI that remembers you".

*Judge: specificity 3, correctness 4, directness 3, personalization 4, length 2, grounding 5. The subtitle meets the 30-character limit, and the paragraph captures PocketMind’s personal memory well. However, it omits approval-based actions and the private server, while adding counting instructions, privacy commentary, and an alternative instead of delivering only paste-ready copy.*

</details>
