# GNOC Notification Centre

A local, private dashboard for the GNOC desk that brings together, in one browser tab:

- **Unread Outlook mail** from your Inbox and all its subfolders
- **Unread Slack conversations** (optional)
- **Open Jira Service Management alerts** (optional)
- **CAB drafts**: External change tickets drafted automatically from partner carrier maintenance notices, ready to check and create in Jira GNOC

Everything runs on your own PC. There is no npm install, no app registration and no Microsoft Graph account. Mail is read through the Classic Outlook desktop app that is already signed in.

---

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration (.env)](#configuration-env)
- [Mail](#mail)
- [Open Alerts (JSM)](#open-alerts-jsm)
- [Slack](#slack)
- [CAB drafts](#cab-drafts-external-change-tickets)
- [Security and privacy](#security-and-privacy)
- [Testing and command-line tools](#testing-and-command-line-tools)
- [Project layout](#project-layout)
- [Troubleshooting](#troubleshooting)

---

## Requirements

| Requirement | Notes |
|---|---|
| Windows with **Windows PowerShell 5.1** | Built in to Windows 10/11. |
| **Node.js 22 or newer** | No packages to install; only Node's built-in modules are used. |
| **Outlook (classic)** desktop, signed in to the work mailbox | *New Outlook* cannot supply the desktop connection the dashboard relies on. |
| *Optional:* Jira Cloud API token | Needed for Open Alerts and for creating CABs. |
| *Optional:* Slack app client ID and secret | Needed for the Slack view. |
| *Optional:* Claude Code, signed in | Lets Claude write CAB descriptions from the full partner mail. |

Run Outlook and the dashboard under the **same Windows account at normal privileges** (not "Run as administrator").

## Quick start

1. Make sure Outlook (classic) is signed in and the Inbox has synced.
2. *(Optional)* Create a `.env` file in the project folder (see [Configuration](#configuration-env)).
3. Double-click **`Start Dashboard.cmd`**.
   - It starts Outlook if it isn't already running, then starts the local server.
   - A private browser tab opens on the dashboard.
4. Keep the launcher window open. **Close it to stop the dashboard.**

To run it from a terminal instead:

```powershell
node server.mjs              # start and open the browser
node server.mjs --no-browser # start and print the private URL instead
node server.mjs --check      # check Outlook access only (exits 1 if Outlook is unavailable)
```

## Configuration (.env)

All integrations except mail are optional and are configured in a `.env` file in the project root. The file is git-ignored: **never commit it.**

```ini
# Jira (Open Alerts and CAB drafts)
JIRA_BASE_URL=https://<your-site>.atlassian.net
JIRA_USER_EMAIL=you@example.com
JIRA_API_TOKEN=<a Jira Cloud API token>

# Slack (optional)
SLACK_CLIENT_ID=<Slack app client ID>
SLACK_CLIENT_SECRET=<Slack app client secret>
SLACK_CALLBACK_PORT=53682          # default; must match the app's redirect URL

# Claude-written CAB descriptions (optional)
CAB_CLAUDE=off                     # set to turn it off; on by default when Claude Code is installed
CAB_CLAUDE_MODEL=sonnet            # model to use (default: sonnet)
CAB_CLAUDE_CLI=<path to claude>    # only if Claude Code is installed somewhere unusual
```

| Variable | Used by | Required |
|---|---|---|
| `JIRA_BASE_URL`, `JIRA_USER_EMAIL`, `JIRA_API_TOKEN` | Open Alerts, CAB drafts, reference tools | For those features |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | Slack view | For Slack |
| `SLACK_CALLBACK_PORT` | Slack sign-in | No (default `53682`) |
| `CAB_CLAUDE`, `CAB_CLAUDE_MODEL`, `CAB_CLAUDE_CLI` | Claude-written CAB descriptions | No |

Restart the launcher after changing `.env`.

## Mail

- Reads the default profile's default **Inbox and all nested folders**, limited to what Classic Outlook has available locally.
- Checks on launch, retries every **15 seconds for the first two minutes** if Outlook isn't ready, then checks **every five minutes**.
- A failed refresh keeps the last successful view on screen.
- Refreshing **does not mark mail as read**. Clicking a message opens it in Classic Outlook, where your normal read settings apply.
- When a refresh finds unread mail, the dashboard plays a short chime and shows a banner with the unread count.

If Outlook asks you to sign in, do so, wait for the Inbox to sync and click **Refresh**. If Outlook cannot sign in, ask IT to fix the desktop Exchange connection; do not change organizational security settings.

## Open Alerts (JSM)

The right-hand column lists currently open alerts from Jira Service Management, refreshed on the same cycle as mail. Without Jira settings in `.env` the column simply stays empty.

Alerts are filtered server-side to open **P1–P3**, Production/Operations-environment alerts that have not already been auto-routed to an owner or responder, plus anything from the External NOC integration. The exact query is in [jsm.mjs](jsm.mjs). Each alert shows its priority, message, source and age. The column is view-only.

## Slack

The Slack view lists conversations (channels, private channels, group and direct messages) that have unread messages. Clicking one opens it in the Slack app.

Setup, once:

1. Create a Slack app (or use your team's) with these **user token scopes**:
   `channels:read, groups:read, im:read, mpim:read, channels:history, groups:history, im:history, mpim:history`
2. Add the redirect URL `http://127.0.0.1:53682/slack/callback` (change the port if you set `SLACK_CALLBACK_PORT`).
3. Put the app's client ID and secret in `.env` and restart the launcher.
4. Click **Connect Slack** in the dashboard header and approve.

The resulting user token is saved in `slack-token.json` (git-ignored). Delete that file to disconnect. On large workspaces Slack may rate-limit reads; any conversations that could not be checked are reported on screen and retried on the next refresh.

## CAB drafts (External change tickets)

When an unread maintenance notice arrives from a partner carrier (Orange, Sparkle, Lumen, DNA, Syniverse, Skylo, BICS, Velos IoT, Telia and others), the dashboard drafts an External CAB for it. Open **CAB drafts** in the header to review them. It uses the same Jira settings as Open Alerts.

### Reviewing and creating a CAB

Each draft shows the partner mail next to the ticket that would be created: summary, planned start and end in **UTC**, System/Customer Impact, risk, reason, customer notification, labels and the six-section description.

Fixed fields: change type **External**, approver **Asim Khamari**, assignee **the Jira user in `.env`**.

1. Check the draft against the mail and correct anything wrong.
2. Tick **I have checked these details against the partner mail**.
3. Click **Create in Jira**. The ticket is created and the original mail is attached as a `.msg`.

Nothing is sent to Jira until you click **Create in Jira**.

### Draft types

| Label | Meaning |
|---|---|
| **New CAB** | The rules found a maintenance notice that needs a CAB. Fields the mail does not give (for example Skylo's end time, which is only in an image) are listed at the top for you to fill in. |
| **Needs decision** | The External parties maintenance page says a person must judge (for example Telenor Roaming Profile 91, or Syniverse IPX outside Chicago/Dallas). |
| **Follow-up** | The mail reschedules, modifies or cancels an earlier notice. The existing GNOC ticket is shown so you can update it there. |
| **No CAB needed** | Notices the maintenance page excludes, with the reason. |

If a CAB already mentions the partner ticket number, the draft links to it so you don't create a duplicate. **Copy for Claude** copies the mail, draft and rules as a prompt you can paste into Claude Desktop to double-check a draft.

### Descriptions written by Claude

If Claude Code is installed and signed in on this PC, Claude writes each new draft's description from the full partner mail, about 10–20 seconds after the draft appears. It uses your Claude account; no API key is needed.

- The **rules** still decide CAB or no CAB and set the planned times, partner ticket and Jira fields.
- **Claude** writes the six description sections and the activity in the summary, and flags anything in the mail that disagrees with the rules (for example a different end time).
- Images in the mail body (such as Skylo's notification table) are shown under the mail and sent to Claude with the text, so details that exist only in an image are read too.
- Planned start and end always come from the mail body or its images, never from when the mail was sent.
- Claude runs with **no tools and no project files**: it only sees the mail text and images it is given.

The draft shows **Description written by Claude** with any warnings; **Re-write with Claude** runs it again.

Setup, once per user:

```powershell
npm install -g @anthropic-ai/claude-code
claude               # sign in with your Claude account
claude setup-token   # so the sign-in doesn't expire every few weeks
```

Without Claude Code the drafts use the rules' description. See [Configuration](#configuration-env) for `CAB_CLAUDE`, `CAB_CLAUDE_MODEL` and `CAB_CLAUDE_CLI`.

### Adding a mail the dashboard missed

Click **+ Add a mail** on the CAB drafts page. A mail added this way always gets a full draft, even when the rules say no CAB (the reason is shown so you can decide).

- **Search Outlook:** type the partner ticket number (fastest and most exact, e.g. `T611228636`, `CN:120040-1`, `TIS-26-PW0227`), subject words or the sender, pick a period and click **Search**. It searches the Inbox and subfolders, Sent Items and Deleted Items, read or unread. Tick **Also search the message body** if nothing turns up (slower). Click **Draft CAB** on the right mail.
- **Drop a .msg / .eml file:** drag a mail from Outlook, or a saved file, onto the drop area. Use this for mail outside your mailbox, such as a shared NOC mailbox or a forward. The file is attached to the CAB.
- **Paste text:** paste the sender, subject and body. The original mail cannot be attached this way.

If the sender is not a known partner, choose the partner and click **Re-draft with this partner**. A partner with no rules yet gets a generic draft to complete by hand.

### CAB rules and adding a partner

- Rules live in [cab-rules/partners.json](cab-rules/partners.json) and are explained in [cab-rules/ANALYSIS.md](cab-rules/ANALYSIS.md). The engine that applies them is [cab.mjs](cab.mjs).
- To add a new partner's mail format, ask Claude Code in this folder (the [create-cab skill](.claude/skills/create-cab/SKILL.md)) to add it to `partners.json`, so the next notice is drafted automatically.
- Created and dismissed drafts are remembered in `cab-state.json` (git-ignored).

## Security and privacy

- The server listens **only on the loopback address** (`127.0.0.1`) and every request needs a per-launch token. **Don't share the startup URL.** Restart the launcher for a new session.
- Mail metadata is held in memory only.
- Secrets live in `.env` and `slack-token.json`, both git-ignored. Local working data (`cab-state.json`, `cab-reference/`) is git-ignored too.
- The dashboard never marks mail as read and never sends anything to Jira without an explicit **Create in Jira** click.

## Testing and command-line tools

```powershell
node --test                  # run all tests with synthetic mail (no Outlook or network needed)
node server.mjs --check      # check local Outlook access without showing subjects or senders
```

| Command | Purpose |
|---|---|
| `node tools/draft-cab.mjs <mail.txt\|mail.eml>` | Draft a CAB for one saved mail and print the decision and fields. |
| `node tools/eml-to-text.mjs <mail.eml>` | Convert an `.eml` to the plain-text format the tools read. |
| `node tools/export-cab-reference.mjs [JQL]` | Export past External CABs from Jira GNOC into `cab-reference/` (needs Jira settings). |
| `node tools/evaluate-cab-rules.mjs [GNOC-12345]` | Compare the rules' drafts with the real tickets in `cab-reference/`; pass a key to see one draft in full. |
| `tools/outlook-reference.ps1` | Read-only Outlook helper used by the reference export to find and save the original mails. |

Re-run the export and evaluation after changing `partners.json` to check the rules still match past tickets.

## Project layout

```
Start Dashboard.cmd     Launcher: starts Outlook if needed, then the server
server.mjs              Local HTTP server, refresh loop, Slack sign-in callback
outlook.ps1             Reads mail from Classic Outlook (PowerShell / COM)
dashboard.mjs           Search and filtering of the message list
index.html, client.mjs  Dashboard page
style.css               Shared styles
jsm.mjs                 Open Alerts query (Jira Service Management)
slack.mjs               Slack unread conversations
cab.mjs                 CAB engine: classify a partner mail and draft the ticket
cab-service.mjs         CAB drafts state, Outlook search, mail import
cab.html, cab-client.mjs  CAB drafts page
jira-cab.mjs            Creates the change ticket in Jira GNOC
claude-fill.mjs         Writes CAB descriptions with Claude Code
cab-rules/              Per-partner rules and their analysis
tools/                  Command-line drafting and rule-evaluation tools
*.test.mjs              Tests (node --test)
.claude/skills/         create-cab skill for Claude Code
```

## Troubleshooting

| Symptom | What to do |
|---|---|
| "Outlook unavailable" or no mail | Make sure **Outlook (classic)** is open, signed in and synced, under the same Windows account, not as administrator. Then click **Refresh**. `node server.mjs --check` confirms access. |
| Open Alerts column is empty | Check the three `JIRA_*` values in `.env` and restart the launcher. |
| No **Connect Slack** link | `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` are missing, or Slack is already connected. |
| "Slack connect is off: port … is in use" | Another dashboard is probably running. Close it, or set a different `SLACK_CALLBACK_PORT` (and update the Slack app's redirect URL). |
| CAB description not written by Claude | Run `claude` in a terminal to check it is installed and signed in; check `CAB_CLAUDE` is not `off`. |
| "Jira is not configured" on CAB drafts | Add the `JIRA_*` values to `.env` and restart. |
| The launcher window closes straight away | Check Node.js 22+ is installed (`node --version`). If an error appears, the window pauses so you can read it. |
