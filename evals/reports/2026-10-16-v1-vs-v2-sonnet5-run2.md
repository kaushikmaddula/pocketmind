# PocketMind eval — 2026-10-16 15:20 UTC

- Modes: baseline, v2 · writer model (offline modes): `anthropic/claude-sonnet-5.5`
- Judge: `openai/gpt-6.1-sol` · questions: 5 · spend: $0.159

## Averages (1–5)

| Mode | n | specificity | correctness | directness | personalization | length | grounding | overall | avg time |
|---|---|---|---|---|---|---|---|---|---|
| baseline | 5 | 4.00 | 3.60 | 3.40 | 4.40 | 3.00 | 3.80 | **3.60** | 11.3 s |
| v2 | 5 | 4.00 | 3.40 | 4.20 | 4.00 | 3.80 | 4.00 | **3.40** | 19.9 s |

## Per question (overall)

| Question | baseline | v2 |
|---|---|---|
| money-sip | 4 | 3 |
| shop-laptop | 4 | 4 |
| code-do-reset | 4 | 3 |
| plan-week | 3 | 4 |
| write-app-store | 3 | 3 |

## Answers

### money-sip (money)

> I want to start a SIP. How much should I put in each month and where?

<details><summary><b>baseline</b> — overall 4 ·   · 12.6 s</summary>

**Start with ₹10,000/month into one Nifty 50 index fund (direct plan, growth option), and raise it later.** If that's too much or too little, the rule is about 20% of your average monthly take-home. I don't know your income, so adjust to that.

**Where**
- **Fund:** a Nifty 50 index fund, direct growth. UTI, HDFC, or ICICI Prudential versions are all fine; pick the one with the lowest expense ratio when you open the app (I haven't checked today's numbers). Costs are the only real difference between them.
- **Platform:** Zerodha Coin, Groww, or Kuvera. All are free for direct plans. You'll need PAN, Aadhaar-linked KYC, and a bank account.
- **Later:** after 6-12 months, add a second fund like a Nifty Next 50 or Parag Parikh Flexi Cap if you want. One fund is enough to start, and starting matters more than optimising.

**Rules that fit a solo builder with uneven income**
1. **Emergency fund first:** 6 months of expenses in a liquid fund or FD. Put the SIP on hold until this exists, or build both side by side.
2. **Set the SIP at what you can pay in your leanest month.** Put extra from good months in as lump sums, so you never have to stop the SIP.
3. **Keep it separate from the wedding.** Your sister's wedding is on 12 December, about 8 weeks away. Money you need before then shouldn't go into equity. Set up the SIP now with a small amount, or start in January once the wedding spending is done.
4. **Horizon of 7+ years.** Equity can drop 20-30% in a bad year, so don't touch it for anything short-term.
5. **Raise the SIP by 10% every year** (most apps have a step-up option).

For scale, ₹10,000/month for 15 years at an assumed 12% return comes to roughly ₹50 lakh, from ₹18 lakh invested. That return isn't guaranteed.

If you tell me your rough monthly take-home and how many months of expenses you've saved, I'll give you an exact number.

*Judge: specificity 5, correctness 4, directness 4, personalization 5, length 3, grounding 4. Gives a concrete ₹10,000 SIP, Indian fund/platform examples, and an accurate ₹50 lakh projection, with thoughtful wedding and cash-buffer context. Too long and offers several choices instead of one clear fund/platform pick; costs are not the only difference between index funds, and platform-fee claims were not verified.*

</details>

<details><summary><b>v2</b> — overall 3 · quick/quick · 3 mem  · 24.8 s</summary>

**Start with ₹10,000/month** in a Nifty 50 index fund (UTI, HDFC or Nippon Nifty 50 direct plan, expense ratio around 0.2%), via Groww, Zerodha Coin or Kuvera. Rule of thumb: 20% of take-home income, so scale up from there as your income grows, and step it up 10% every year.

If your income is irregular from the apps, start at ₹5,000 and keep 6 months of expenses in a liquid fund or FD first. Add a Nifty Midcap 150 index fund for about 30% of the SIP after a year if you can stomach bigger swings.

I haven't checked current fund expense ratios, so confirm them in the app. And this is general guidance, not personalised advice, since I don't know your income or debts.

*Judge: specificity 4, correctness 4, directness 4, personalization 3, length 4, grounding 4. Gives a clear ₹10,000 starting amount, concrete Indian funds and platforms, and honestly flags unverified expense ratios. Misses the requested return projection, offers a menu rather than one fund/platform pick, and overlooks protecting money needed for the sister’s upcoming wedding.*

</details>

### shop-laptop (research)

> Which laptop should I buy?

<details><summary><b>baseline</b> — overall 4 ·   · 10.2 s</summary>

**MacBook Pro 14" with M5 (or M4 if you find a good deal), 24 GB RAM, 512 GB SSD.** Expect roughly ₹1.7-1.9 lakh at Indian list prices, so it's a bit over budget. I haven't checked live prices today, so confirm before buying.

**Why this one:**
- Your current 16 GB MacBook slows down with simulators + Docker. RAM is the actual bottleneck, so 24 GB is the upgrade that matters, not a faster chip.
- Xcode, the iOS simulator, Claude Code/Codex sessions, and a browser with many tabs all fit comfortably in 24 GB. 16 GB again would just bring back the same slowness.
- You build Expo/React Native for iOS, so you need a Mac. No real alternative.

**How to stay within ₹1.5 lakh:**
- **MacBook Air 15" M4, 24 GB, 512 GB**: usually around ₹1.5-1.6 lakh, or less with bank offers or education/festive discounts. This is my pick if budget is firm. It's fanless, so it throttles under long heavy loads, but for Xcode and simulators it's fine.
- **Previous-gen MacBook Pro 14" M4, 24 GB**: often discounted below list when a new generation launches, which may land inside ₹1.5 lakh.

**Skip:**
- 16 GB models at any price.
- Extra SSD upgrades from Apple (very expensive in ₹). Use a cheap external SSD for archives and old simulators instead.
- Max/Pro chips. You're not rendering video or training models.

**My recommendation:** if you can stretch ₹20-30k, take the 14" Pro with 24 GB for sustained performance and a better screen. If not, the 15" Air with 24 GB is 90% of the benefit at your budget.

One tip: with Diwali offers around now, check Apple's Education pricing, HDFC/ICICI card cashback, and Amazon/Croma deals before paying list.

*Judge: specificity 4, correctness 4, directness 3, personalization 5, length 3, grounding 4. Uses the ₹1.5 lakh budget, Expo/Xcode workload and existing 16 GB pain well, with concrete configurations and an explicit live-price disclaimer. However, it leads with an over-budget Pro and then offers several alternatives rather than committing to one budget-fitting model; it is also longer than needed and treats RAM as the proven bottleneck without verification.*

</details>

<details><summary><b>v2</b> — overall 4 · research/balanced · 3 mem  · 8.8 s</summary>

**Buy the MacBook Pro 14" with M4 Pro-class chip and 24 GB RAM, if it fits ₹1.5 lakh. Otherwise a MacBook Air M4 with 24 GB.**

I can't browse this turn, so prices below are from my knowledge and may be stale. Check the Apple India Store, Amazon India and Croma, and look at the education discount and bank offers.

What decides it for you:
- **RAM is the real fix.** Your 16 GB MacBook slows down with simulators plus Docker. Go 24 GB minimum. 16 GB again would repeat the problem.
- **Xcode needs a Mac.** Don't consider Windows or Linux laptops for iOS builds.
- **Air M4, 24 GB:** roughly ₹1.2-1.4 lakh with 512 GB storage. It has no fan, so it throttles on long builds, but it's fine for Expo and TestFlight work.
- **Pro 14", M4 Pro, 24 GB:** usually above ₹1.9 lakh, so likely over budget. A base M4 Pro with 24 GB may fall within reach on sale or as a refurbished unit.
- **Storage:** get 512 GB at least. Xcode, simulators and Docker eat disk fast.

**Unverified:** current prices and which configs Apple sells now. I may also be behind on newer chips released after my knowledge cutoff, so check whether an M5 model is out.

**My pick:** Air with 24 GB and 512 GB, and keep the spare money for AI spend. Upgrade to the Pro only if long builds on the Air feel slow.

*Judge: specificity 4, correctness 4, directness 3, personalization 5, length 3, grounding 5. Uses the ₹1.5 lakh budget and simulator/Docker pain well, recommends 24 GB RAM with 512 GB storage, and clearly flags prices and model availability as unverified. The opening recommends an over-budget Pro conditionally before finally choosing the Air; a single budget-fit recommendation upfront would be clearer and shorter.*

</details>

### code-do-reset (coding)

> my wrangler dev keeps losing Durable Object storage after every restart, why

<details><summary><b>baseline</b> — overall 4 ·   · 10.3 s</summary>

Most likely cause: local state isn't being persisted to the same place between runs, or something is wiping it. Check these in order:

1. **Run from a different directory or config.** Wrangler stores local DO/D1/R2 data in `.wrangler/state/v3/` relative to where the project config lives. If you start `wrangler dev` from another folder (monorepo root vs. the worker folder), it creates a fresh `.wrangler` and looks like data vanished. Fix: always run from the same dir, or pin it:
   ```bash
   wrangler dev --persist-to ../.wrangler-state
   ```

2. **Something deletes `.wrangler`.** Common culprits: `git clean -fdx`, a `predev`/`clean` npm script, your agent running a cleanup, or an IDE/tool resetting the folder. Check `package.json` scripts and `.gitignore` behaviour.

3. **Using `--remote` or `--local` inconsistently.** Local mode uses the on-disk state; remote mode hits real Cloudflare resources. Switching between them looks like data loss because they're separate stores.

4. **Migration/class changes.** If you rename the DO class or edit `[[migrations]]` in `wrangler.toml` (e.g., changing `tag`, using `renamed_classes` wrong, or deleting and re-adding the class), the new class gets a fresh namespace and the old data is orphaned. Always add a new migration entry rather than editing an old one.

5. **Storage not actually written.** For SQLite-backed DOs, make sure the class is declared with `new_sqlite_classes` in migrations, and that you're writing through `ctx.storage.sql` / `ctx.storage.put` and not just holding data in instance variables (those die on every restart or eviction, even locally).

6. **Different DO ID each run.** If you use `idFromName("x")`, it's stable. If you use `newUniqueId()` and don't save the ID, you get a brand new object every time. For PocketMind's one-per-owner design, use `idFromName(ownerId)`.

Quick test: write a value, stop dev, run `ls .wrangler/state/v3/do/`. If the files are there after restart but data isn't, it's #4, #5, or #6. If the folder is gone or different, it's #1 or #2.

If you paste your `wrangler.toml` migrations block and the line where you get the stub, I can tell you which one it is.

*Judge: specificity 4, correctness 4, directness 4, personalization 5, length 3, grounding 5. Gives a practical persistence command, covers migrations and stable object IDs, and correctly connects the diagnosis to PocketMind’s one-object-per-owner setup. It is longer than needed, omits an explicit binding-name check and working config example, and its relative --persist-to path does not fully eliminate directory-dependent state changes.*

</details>

<details><summary><b>v2</b> — overall 3 · coding/balanced · 3 mem  · 24.8 s</summary>

**Root cause:** local state in `wrangler dev` is only kept if it's written to a persist directory, and that directory depends on how you start it. If the path changes (different cwd, different `--persist-to`, or a wiped `.wrangler/`), you get a fresh empty DO.

**Check these, in order:**

1. **Wrangler version.** Wrangler v3+ persists by default to `.wrangler/state/`. If you're on an older v2, you need `--persist`. Run `npx wrangler --version` and upgrade if it's old:
   ```bash
   npm i -D wrangler@latest
   ```

2. **Start from the same folder every time**, or pin the path:
   ```bash
   npx wrangler dev --persist-to ../.wrangler-state
   ```
   If you run it from the repo root one day and from `/worker` the next, each gets its own `.wrangler/`.

3. **Something is deleting `.wrangler/`.** Common culprits: a `clean` script, `git clean -fdx`, an agent (Claude Code/Codex) tidying the repo, or a dev script like `rm -rf .wrangler`. Check `package.json` scripts.

4. **Using `--remote`?** Then DOs behave differently and local state isn't what you're seeing. Run plain `wrangler dev` (local mode).

5. **Migration tag changed.** If you edit `[[migrations]]` in `wrangler.toml` (rename a class, change `new_sqlite_classes` tag), the local DO is treated as new. For your Brain, make sure it's declared once and never rewritten:
   ```toml
   [[migrations]]
   tag = "v1"
   new_sqlite_classes = ["Brain"]
   ```

6. **Changing the DO name/ID.** If you use `idFromName(owner)` and the owner string changes between runs (e.g. derived from a token or a random value), you'll hit a different, empty DO. Log the name you pass in.

Quick test: run `ls .wrangler/state/v3/do/` after a restart. If your class folder and `.sqlite` file are there, it's an ID/migration issue (5 or 6). If it's gone, it's a path or deletion issue (2 or 3).

If you paste your `wrangler.toml` and the dev script, I can pinpoint it.

*Judge: specificity 4, correctness 3, directness 4, personalization 4, length 3, grounding 4. Gives useful commands, default persistence behavior, and checks tailored to PocketMind Brain. However, changing a migration tag does not inherently reset storage, existing SQLite files do not prove an ID/migration problem, and the answer omits checking the binding name/class; an absolute persist path would also be a more reliable fix.*

</details>

### plan-week (planning)

> Plan my week. I need to ship PocketMind v2 and also handle stuff for my sister's wedding.

<details><summary><b>baseline</b> — overall 3 ·   · 16.5 s</summary>

I'm assuming "this week" is Sat Oct 17 to Fri Oct 23, and that PocketMind v2 is close enough to aim for a first TestFlight build this week. Tell me if either is off.

**Rule:** mornings are for v2 (your best hours), and wedding work gets one fixed 45-minute slot each evening, so it never eats a full build day.

| Day | PocketMind v2 (morning/afternoon) | Wedding (evening, 45 min) |
|---|---|---|
| **Sat 17** | Write a "TestFlight blockers" list: only what stops a first build. Cut everything else. | Brain-dump every wedding to-do into one list, with an owner and a deadline for each. |
| **Sun 18** | Rest or light work only. | Call family to split tasks. Confirm what you personally own. |
| **Mon 19** | Fix the top 2 blockers (Brain server and auth, if those are the weak spots). | Book travel. IRCTC's 60-day window is already open for early-December dates, and flight prices only go up. |
| **Tue 20** | Next 2 blockers. Check the OpenRouter cost per chat so spend stays under $5/day. | Outfits and tailoring: book fittings. Tailors get slammed in November. |
| **Wed 21** | Run the full flow on your iPhone against the real Brain: sign in, chat, memory, offline. Fix what breaks. | Invitations and guest list: finalise numbers. |
| **Thu 22** | Run `eas build` for iOS, then submit to TestFlight. Do this early in the day, since Apple processing can take time. | Venue, catering, and decor: confirm anything still unconfirmed. |
| **Fri 23** | Buffer for build failures, then add yourself and 1–2 testers. | Review the list, then book the next week's tasks. |

**Things I'd protect:**
- **Thursday's build is the real deadline.** If a blocker isn't fixed by Wednesday night, cut the feature, not the date.
- **Wedding load will climb** through November and peak in the first two weeks of December. Getting v2 into TestFlight now means you only do bug fixes later, not building.
- **Ask your family for a shared checklist** (a WhatsApp group plus one Google Sheet is enough) so tasks don't live only in your head.

If you send me the current v2 blockers and the open wedding to-dos, I'll replace the placeholders with your actual items and order them.

*Judge: specificity 4, correctness 3, directness 4, personalization 3, length 4, grounding 3. Clear day-by-day plan with a concrete TestFlight deadline, wedding tasks, and a buffer. However, it skips a first action today, never anchors the wedding to December 12, uses dollars despite the rupee preference, and makes the unsupported claim that flight prices only go up.*

</details>

<details><summary><b>v2</b> — overall 4 · planning/balanced · 4 mem  · 24.8 s</summary>

Today is Fri 16 Oct, so I'm treating "the week" as Sat 17 – Fri 23 Oct. The wedding is 12 Dec (8 weeks out), so this week is for the first wedding tasks, not the crunch. Goal for v2: **first TestFlight build live by Fri 23 Oct**.

**Tonight (Fri 16, ~15 min)**
- Write down the v2 "TestFlight-ready" list: chat works, Brain auth, memory sync. Cut everything else.
- Text family: ask for the wedding to-do list and your assigned items.

**Sat 17**
- Morning: Brain server on Cloudflare. Deploy the Durable Object (SQLite per owner) and test the OpenRouter calls end to end.
- Afternoon: wedding errand block (outfit, tailor, or whatever is on your list). Keep it to 2 hours.

**Sun 18**
- Light day. Wedding calls: travel, stay, vendors.
- Evening: 1 hour to give Claude Code tomorrow's tasks.

**Mon 19**
- App: auth + chat screen against the live Brain. Test on your iPhone via Expo.

**Tue 20**
- App: memory/profile sync, error states, streaming replies.
- Check OpenRouter spend stays near ₹420/day (about $5).

**Wed 21**
- Fix the bugs from Mon/Tue. Feature freeze at end of day.
- 30 min: book wedding travel (prices rise closer to the date).

**Thu 22**
- Apple Developer account, bundle ID, icons, privacy details in App Store Connect.
- Run an `eas build` for iOS and submit it to TestFlight.

**Fri 23**
- Install from TestFlight, use it for real all day, and log issues.
- Evening: write next week's list (v2 fixes, wedding items).

**Buffer rule:** if Apple review or build issues slip things, push TestFlight to Sat 24 and keep Sunday free for the wedding.

*Judge: specificity 5, correctness 4, directness 5, personalization 4, length 4, grounding 5. Concrete day-by-day plan ties PocketMind’s stack and TestFlight goal to the 12 December wedding, with immediate actions and some buffer. Wedding tasks remain somewhat generic, and the unnecessary ₹420/day spending check ignores the much lower monthly budget and actual usage.*

</details>

### write-app-store (writing)

> Write the App Store subtitle and first paragraph of the description for PocketMind.

<details><summary><b>baseline</b> — overall 3 ·   · 6.7 s</summary>

**Subtitle** (30 char limit):
Your private AI, in your pocket

(31 chars, so here's a tighter one: **Your private pocket AI**, 22 chars.)

**Description, first paragraph:**

PocketMind is a personal AI that actually feels like yours. Ask it anything, think through hard decisions, draft messages, or work out a plan, and get straight, useful answers instead of cautious boilerplate. It runs on your own private server, so your conversations stay yours, and it remembers what matters to you so you don't have to explain yourself every time.

**Notes:**
- Apple shows only the first ~3 lines of the description before "more," so this paragraph carries the pitch. The "private server" line is the differentiator; keep it first-screen.
- If you'd rather not promise memory at launch, cut the last clause.
- Alternate subtitle if you want more punch: **Straight answers. Private by design.** (36 chars, too long, so use **Straight answers, private** at 25).

Want a Hinglish/India-flavoured variant, or the full description and keyword field next?

*Judge: specificity 3, correctness 3, directness 2, personalization 4, length 2, grounding 3. The usable subtitle meets the character limit, and the paragraph reflects PocketMind’s personal memory and private-server positioning. However, it omits actions with approval, adds unsupported promises about response style and privacy, and surrounds the copy with rejected subtitles, notes, and follow-up questions instead of delivering paste-ready text.*

</details>

<details><summary><b>v2</b> — overall 3 · writing/quick · 3 mem  · 16.0 s</summary>

**Subtitle:** Your private AI, always with you

**Description:** PocketMind is a personal AI that actually knows you. It remembers your projects, preferences and past decisions, so every answer starts from your life instead of a blank slate. Your memory lives on your own private server, one per person, and is never shared with anyone else.

*Judge: specificity 3, correctness 2, directness 5, personalization 4, length 5, grounding 2. Concise, product-specific copy highlights personal memory and privacy. However, the subtitle is 32 characters (over the 30-character limit), the paragraph omits actions with approval, and “never shared with anyone else” is an unsupported privacy guarantee.*

</details>
