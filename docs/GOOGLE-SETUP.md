# Connect Google (Gmail, Calendar, Drive) to the PocketMind Brain

The Brain's Google connector is built and tested, but Google requires **you** to own the OAuth app it signs in with.
This takes about 15 minutes, once. After that you connect from the app with one tap.

What it unlocks: Gmail search/read/summarise, Gmail drafts and sending (always with your approval), today's and this
week's calendar, free slots, creating events (with approval), Google Drive search/read, and the calendar + important
mail sections of the morning briefing.

What the Brain asks Google for (and nothing else):

| Scope | Why |
|---|---|
| `openid`, `email` | show which account is connected |
| `gmail.readonly` | search and read mail |
| `gmail.compose` | create drafts and send mail you approved |
| `calendar.events` | list events and create events you approved |
| `calendar.freebusy` | find free slots |
| `drive.readonly` | search and read Docs/Sheets/Slides/text files |

Tokens are stored encrypted (AES-GCM with `SECRETS_KEY`) inside the Brain. Disconnecting in the app revokes them at Google.

---

## 1. Create a Google Cloud project

1. Open https://console.cloud.google.com/ and sign in with the Google account you want PocketMind to use.
2. Top bar → project picker → **New project**. Name: `PocketMind Brain`. Create, then make sure it is selected.

## 2. Turn on the three APIs

Open each link (with the new project selected) and press **Enable**:

- Gmail API: https://console.cloud.google.com/apis/library/gmail.googleapis.com
- Google Calendar API: https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
- Google Drive API: https://console.cloud.google.com/apis/library/drive.googleapis.com

## 3. Set up the consent screen (Google Auth Platform)

Open https://console.cloud.google.com/auth/overview and press **Get started** if asked.

1. **Branding**: App name `PocketMind`, User support email = your email, Developer contact = your email. Save.
   If it asks for authorised domains, add `mks-easy2buy.workers.dev`.
2. **Audience**: User type **External**.
   - Under **Test users**, add your own Gmail address.
   - Publishing status — choose one:
     - **Testing** (simplest): works immediately, but Google expires the sign-in **every 7 days**, so you would
       reconnect weekly.
     - **In production** (recommended for daily use): press **Publish app**. Google will not "verify" a personal app
       with Gmail scopes, so the first sign-in shows *"Google hasn't verified this app"* → **Advanced** →
       **Go to PocketMind (unsafe)**. That warning is about Google not having reviewed your own app; the sign-in then
       stays connected. Up to 100 users are allowed unverified — you only need one.
3. **Data access** → **Add or remove scopes** → paste these and tick them, then **Update** and **Save**:
   ```
   https://www.googleapis.com/auth/gmail.readonly
   https://www.googleapis.com/auth/gmail.compose
   https://www.googleapis.com/auth/calendar.events
   https://www.googleapis.com/auth/calendar.freebusy
   https://www.googleapis.com/auth/drive.readonly
   ```

## 4. Create the OAuth client

1. **Clients** → **Create client** → Application type **Web application**, name `PocketMind Brain`.
2. **Authorised redirect URIs** → add exactly:
   ```
   https://pocketmind-brain.mks-easy2buy.workers.dev/v1/connectors/google/oauth/callback
   ```
   (Optional, for local testing: `http://localhost:8790/v1/connectors/google/oauth/callback`.)
3. **Create**. Copy the **Client ID** and **Client secret** now (the secret is shown once; you can also download the JSON).

## 5. Give the Brain the client ID and secret

In Terminal on the Mac (paste your values between the quotes; nothing is printed back):

```bash
security add-generic-password -U -s pocketmind-google-client-id -a pocketmind -w 'PASTE_CLIENT_ID'
security add-generic-password -U -s pocketmind-google-client-secret -a pocketmind -w 'PASTE_CLIENT_SECRET'

cd ~/Desktop/"01 Projects"/pocketmind/brain
security find-generic-password -s pocketmind-google-client-id -w | tr -d '\n' | npx wrangler secret put GOOGLE_CLIENT_ID
security find-generic-password -s pocketmind-google-client-secret -w | tr -d '\n' | npx wrangler secret put GOOGLE_CLIENT_SECRET
```

`PUBLIC_URL` is already set in `brain/wrangler.jsonc`, and `SECRETS_KEY` must already be set (it is, if other
connectors work). The new secrets take effect within seconds; no deploy is needed.

## 6. Connect

- **In the app**: Settings → Connectors → Google → **Connect**. Sign in, allow every box on the consent screen, and you
  land on a "Google connected" page. Return to PocketMind.
- **Without the app** (same result):
  ```bash
  TOKEN="$(security find-generic-password -s pocketmind-brain-token -w)"
  curl -s -H "Authorization: Bearer $TOKEN" \
    "https://pocketmind-brain.mks-easy2buy.workers.dev/v1/connectors/google/oauth/start?format=json"
  ```
  Open the `url` it returns in Safari and sign in. The link works once and expires after 10 minutes.

Check it worked: Settings → Connectors shows **Google · connected** with your email. Then ask PocketMind
"What's on my calendar today?" or "Any important unread mail?".

## Troubleshooting

| You see | Fix |
|---|---|
| `redirect_uri_mismatch` | The redirect URI in step 4 must match exactly (https, no trailing slash). |
| `access_denied` / "app is in testing" | Add your Gmail under Audience → Test users, or publish the app (step 3.2). |
| "Google did not grant offline access" | Remove PocketMind at https://myaccount.google.com/permissions, then connect again. |
| "some permissions were not granted" | Connect again and tick every checkbox on Google's consent screen. |
| Google tools stop working after a week | The app is in Testing (7-day sign-ins). Publish it (step 3.2) and reconnect once. |
| "Google is not set up yet" in the app | Step 5 wasn't done (missing `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`). |

To disconnect: Settings → Connectors → Google → Disconnect (the Brain also revokes the token at Google).
