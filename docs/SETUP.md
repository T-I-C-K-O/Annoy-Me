# Connecting real accounts

Kairo runs with no accounts at all (mock mode). This guide connects the real services one at a time, in this order: **Jira**, then **Gmail**, then **Google Chat**. Each part is written for someone who has never done it. Plan for about 10 minutes for Jira, 20 for Gmail and 30 for Google Chat.

All settings go in one file, `apps/api/.env`. It is git-ignored: never commit it.

## 0. Before you start

1. Make sure the app runs in mock mode first: from the repo root run `npm install`, then `npm run dev`, and open http://localhost:5173.
2. Create your settings file:
   ```bash
   cp apps/api/.env.example apps/api/.env
   ```
   On Windows PowerShell: `Copy-Item apps/api/.env.example apps/api/.env`
3. In `apps/api/.env`, change `KAIRO_MOCK=true` to `KAIRO_MOCK=false`. From now on, sources you have not set up show as "Not connected" instead of showing fake tasks.
4. After every change to `.env`, stop the dev server (Ctrl+C) and start it again with `npm run dev`.

Optional: to start over with an empty database at any time, run `npm run db:reset --workspace @kairo/api` (this also loads the mock tasks).

---

## 1. Jira Cloud (email + API token)

Kairo reads issues assigned to you that are not done, and writes status changes, comments, due dates and a `blocked` label.

### 1.1 Create an API token

1. Sign in to Atlassian, then open https://id.atlassian.com/manage-profile/security/api-tokens
2. Click **Create API token** (the plain one, not "with scopes").
3. Name it `Kairo`, pick an expiry date, click **Create**.
4. Click **Copy**. You cannot see the token again after closing the dialog; if you lose it, create a new one.

The token acts as your password for the API, with your permissions. Treat it like a password.

### 1.2 Find your site address and email

- Your site is the address you use to open Jira in the browser, e.g. `https://your-team.atlassian.net`. Use only that part, without `/jira/...` and without a trailing slash.
- Your email is the one you log in to Atlassian with (the token belongs to that account).

### 1.3 Fill in `.env`

```dotenv
JIRA_BASE_URL=https://your-team.atlassian.net
JIRA_EMAIL=you@your-company.com
JIRA_API_TOKEN=paste-the-token-here
```

Optional: change `JIRA_JQL` if you want a different list. The default is `assignee = currentUser() AND statusCategory != Done ORDER BY duedate ASC`. Tip: try your JQL in Jira's issue search first.

### 1.4 Check it

1. Restart `npm run dev`.
2. Open http://localhost:5173/connect. Jira should say **Connected** with your site and email. Click **Connect** (or **Sync** on Today) to pull your issues.
3. On Today, your issues appear. Try a Quick update like "PAY-1 is in review" with one of your own keys.

### 1.5 If it does not work

| What you see | What to do |
|---|---|
| `401` in the error | Email and token do not match. Check `JIRA_EMAIL` is the account that created the token, or create a new token. |
| `404` or "site not found" | `JIRA_BASE_URL` is wrong. Copy it from the browser address bar, only up to `.atlassian.net`. |
| Connected but no tasks | No open issues are assigned to you, or your JQL filters them out. Test the JQL in Jira. |
| "cannot move to Done. Available: ..." | Your workflow has no direct transition to that status. Say a status from the list ("move it to In Review"). |

---

## 2. Gmail (Google Cloud project + OAuth consent)

Kairo reads inbox threads from the last 7 days that wait on you, plus starred threads. It writes **drafts only** (it never sends), and when you finish an email task it adds the label `Kairo/Done` and archives the thread.

You need a Google account and a Google Cloud project (free; no billing needed for this).

### 2.1 Create a Google Cloud project

1. Open https://console.cloud.google.com/ and sign in.
2. At the top, click the project picker, then **New project**.
3. Name it `kairo-dev`, click **Create**, and wait for the notification. Make sure the project picker now shows `kairo-dev`.

### 2.2 Turn on the Gmail API

1. In the left menu: **APIs & Services > Library**.
2. Search for **Gmail API**, open it, click **Enable**.

### 2.3 Set up the consent screen

Google shows this screen when you sign in from Kairo.

1. Left menu: **APIs & Services > OAuth consent screen** (newer consoles call this **Google Auth Platform**). Click **Get started**.
2. **App information**: App name `Kairo (dev)`, User support email: your email. **Next**.
3. **Audience**: choose **External** (or **Internal** if your account belongs to a Google Workspace organization and you only need people from it). **Next**.
4. **Contact information**: your email. **Next**, accept the policy, **Create**.
5. If you chose External: open **Audience**, find **Test users**, click **Add users**, add your own Gmail address, **Save**. While the app is "in testing", only test users can sign in.
6. Optional but tidy: open **Data access**, click **Add or remove scopes**, tick `https://www.googleapis.com/auth/gmail.modify`, **Update**, **Save**.

### 2.4 Create the OAuth client

1. Open **Clients** (or **APIs & Services > Credentials > Create credentials > OAuth client ID**).
2. Application type: **Web application**. Name: `Kairo local`.
3. Under **Authorized redirect URIs**, click **Add URI** and enter exactly:
   ```
   http://localhost:4000/api/auth/google/callback
   ```
4. Click **Create**. Copy the **Client ID** and **Client secret** (you can download the JSON too, but Kairo only needs these two values).

### 2.5 Fill in `.env`

```dotenv
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_REDIRECT_URI=http://localhost:4000/api/auth/google/callback
```

### 2.6 Connect

1. Restart `npm run dev`, open http://localhost:5173/connect and click **Connect** on Gmail.
2. Google asks you to choose an account. Pick the test user you added.
3. You will see "Google hasn't verified this app". This is expected for your own app in testing: click **Continue**.
4. Allow access to Gmail. You land back on the Connect page with Gmail **Connected**, and email tasks appear on Today.

### 2.7 If it does not work

| What you see | What to do |
|---|---|
| `redirect_uri_mismatch` | The URI in step 2.4 must match `GOOGLE_REDIRECT_URI` character for character (http, localhost, port 4000, no trailing slash). |
| `access_denied` / "app is in testing" | Add your address as a test user (step 2.3.5). |
| Gmail shows Not connected after about a week | Apps in testing get tokens that expire after 7 days. Click Connect again. (Publishing the app removes this but needs Google's review; not needed for a prototype.) |
| "The sign-in link expired" | Start again from the Connect page; the link is valid for 10 minutes and only once. |

The tokens are stored in the local SQLite database (`apps/api/prisma/dev.db`). Disconnecting Gmail on the Connect page revokes and deletes them.

---

## 3. Google Chat app (service account + Pub/Sub)

Google Chat is how Kairo reminds you (morning brief, nudges) and how you reply in plain words. Kairo posts as a **Chat app** using a **service account**, and reads your replies from **Pub/Sub**, so your laptop needs no public URL.

You need a **Google Workspace** account (a work or school account) to build a Chat app; a personal @gmail.com account cannot. Use the same Google Cloud project as for Gmail. If you skip this part, reminders simply appear in Kairo's in-app Chat.

### 3.1 Turn on the APIs

**APIs & Services > Library**: enable **Google Chat API** and **Cloud Pub/Sub API**.

### 3.2 Create a service account and key

1. Left menu: **IAM & Admin > Service accounts > Create service account**.
2. Name: `kairo-chat`. Click **Create and continue**, skip the optional role and user steps, click **Done**.
3. Click the new service account, open the **Keys** tab, **Add key > Create new key > JSON > Create**. A JSON file downloads.
4. Create the folder `apps/api/secrets/` (git-ignored) and move the file there as `apps/api/secrets/chat-sa.json`.
5. Note the service account email, e.g. `kairo-chat@kairo-dev.iam.gserviceaccount.com`. You need it in 3.3.

If your organization blocks key creation ("Disable service account key creation" policy), ask your Workspace admin for an exception for this project.

### 3.3 Create the Pub/Sub topic and subscription

1. Left menu: **Pub/Sub > Topics > Create topic**.
2. Topic ID: `kairo-chat-events`. Keep **Add a default subscription** ticked. Click **Create**. This also creates a pull subscription called `kairo-chat-events-sub`.
3. Let Google Chat publish to the topic: on the topic page, open **Permissions** (or the info panel), click **Add principal**:
   - New principal: `chat-api-push@system.gserviceaccount.com`
   - Role: **Pub/Sub Publisher**
   - **Save**.
4. Let Kairo read from the subscription: open **Pub/Sub > Subscriptions > kairo-chat-events-sub > Permissions > Add principal**:
   - New principal: your service account email from 3.2.5
   - Role: **Pub/Sub Subscriber**
   - **Save**.
5. Make sure the subscription's delivery type is **Pull** (the default).

### 3.4 Configure the Chat app

1. Go to **APIs & Services > Enabled APIs > Google Chat API > Manage**, then the **Configuration** tab.
2. Fill in:
   - App name: `Kairo`
   - Avatar URL: any public image URL, e.g. `https://developers.google.com/chat/images/quickstart-app-avatar.png`
   - Description: `Your personal adviser`
3. If you see **Build this Chat app as a Google Workspace add-on**, leave it **unticked** (Kairo understands both formats, the classic one is simpler).
4. **Interactive features**: on. Tick **Receive 1:1 messages**; leave **Join spaces and group conversations** unticked.
5. **Connection settings**: choose **Cloud Pub/Sub** and enter the topic name:
   ```
   projects/kairo-dev/topics/kairo-chat-events
   ```
   (replace `kairo-dev` with your project ID, shown in the project picker).
6. **Visibility**: tick **Make this Chat app available to specific people and groups** and enter your own email.
7. Click **Save**.

### 3.5 Fill in `.env`

```dotenv
GOOGLE_CHAT_SERVICE_ACCOUNT_FILE=./secrets/chat-sa.json
GOOGLE_CLOUD_PROJECT=kairo-dev
GOOGLE_PUBSUB_SUBSCRIPTION=kairo-chat-events-sub
GOOGLE_CHAT_USER=you@your-company.com
```

`GOOGLE_CHAT_SPACE` can stay empty: Kairo learns your DM space when you message the app.

### 3.6 Say hello to Kairo

1. Restart `npm run dev`.
2. Open https://chat.google.com, click **New chat**, search for **Kairo**, and start a chat with the app.
3. Send `hi`. Kairo receives it through Pub/Sub, remembers the DM space and answers.
4. On the Connect page, Google Chat should show **Connected** with the DM space. In Settings, set **Reminder channel** to **Google Chat**.
5. Try a morning brief now (from the app's Chat screen, or with):
   ```bash
   curl -X POST http://localhost:4000/api/reminders/run -H "content-type: application/json" -d "{\"kind\":\"morning_brief\"}"
   ```
6. Reply in the DM, e.g. `AUTH-142 is merged, move PAY-318 to Thursday`. Kairo applies it and confirms in the same thread. Reply `undo` to revert the last update.

### 3.7 If it does not work

| What you see | What to do |
|---|---|
| Kairo is not found in Chat search | Check Visibility (3.4.6) lists your email and that you saved. It can take a few minutes. |
| "Kairo not responding" in Chat | Pub/Sub permission is missing: `chat-api-push@system.gserviceaccount.com` must be Publisher on the topic (3.3.3). |
| Connect page: "Pub/Sub: ... PERMISSION_DENIED" | Your service account must be Subscriber on the subscription (3.3.4), and `GOOGLE_CLOUD_PROJECT` must be the project ID. |
| Connect page: "send the Kairo app a message once" | Kairo does not know your DM yet: do step 3.6.3. |
| "Service account file not found" | `GOOGLE_CHAT_SERVICE_ACCOUNT_FILE` is relative to `apps/api`; check the file name. |

Messages sent while the API was stopped wait in the subscription (up to 7 days) and are processed when it starts again.

---

## 4. Claude update parser (optional)

By default Kairo understands updates with a keyword parser (`KAIRO_AI=rules`). To let Claude (model `claude-opus-5-5`) read your updates instead:

1. Sign in once with the Anthropic CLI: `ant auth login` (opens a browser; no key to copy). Or create an API key in the Claude Console and set `ANTHROPIC_API_KEY` in `.env`.
2. Set `KAIRO_AI=claude` in `.env` and restart.
3. `GET /api/me` (and the app) now reports `aiMode: "claude"`.

If Claude cannot be reached, the credentials are wrong, or it declines a message, Kairo falls back to the keyword parser for that message and logs why.

## 5. Reminder rules

- Morning brief at the time in Settings, on weekdays, in your timezone.
- One nudge at 15:00 for tasks due today that are still open, plus a one-time heads-up for tasks due in 2 days that have not changed since the brief.
- Never more than **Max reminders per day**, nothing during quiet hours, and always one grouped message.

## 6. Security notes (prototype)

- Secrets live only in `apps/api/.env` and `apps/api/secrets/`; both are git-ignored.
- Gmail OAuth tokens are stored unencrypted in SQLite for this prototype. Encrypt them before any shared deployment.
- Kairo never sends email; it only creates drafts for you to review and send.
