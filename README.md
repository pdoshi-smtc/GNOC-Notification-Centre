# Local Outlook dashboard

Double-click **Start Dashboard.cmd** on Windows. Keep the launcher window and Outlook (classic) open under the same Windows account, at normal privileges. The launcher opens a private local browser tab. Close the launcher to stop polling.

This uses Windows PowerShell 5.1, Node.js 22 or newer and the Classic Outlook desktop profile. No npm install, app registration or Microsoft Graph account is needed. New Outlook alone cannot supply this desktop connection.

If prompted, sign in to the work mailbox in Outlook (classic). Wait for the Inbox to sync and click Refresh. If Outlook cannot sign in, resolve the desktop Exchange connection with your IT team. Do not change organizational security settings. The dashboard reads the default profile’s default Inbox and all nested folders, limited to what Classic Outlook makes available locally.

The dashboard checks on launch, retries every 15 seconds for the first two minutes if needed, then checks every five minutes while the launcher runs. A failed refresh retains the last successful view. Refreshing does not mark mail as read. Clicking a message opens it in Classic Outlook, where normal read settings apply.

Mail metadata is held in memory. The service listens only on the local loopback address and requires a per-launch token. Do not share the startup URL. Restart the launcher to open a new session.

A refresh that finds unread mail plays a short chime and shows an on-screen banner with the current unread count.

## Open Alerts (JSM)

The right-hand column shows currently open alerts from Jira Service Management, refreshed on the same cycle as mail. It's optional: without Jira credentials configured, that column just stays empty.

To enable it, create a `.env` file (git-ignored, never commit it) in the project root with:

```
JIRA_BASE_URL=https://<your-site>.atlassian.net
JIRA_USER_EMAIL=you@example.com
JIRA_API_TOKEN=<a Jira Cloud API token>
```

Alerts are filtered server-side to currently open, P1–P3, Production/Operations-environment alerts that haven't already been auto-routed to an owner/responder, plus anything from the External NOC integration (see `jsm.mjs` for the exact query). Each alert shows its priority, message, source, and age; this column is view-only (no click-to-open).

Run **node --test** to test with synthetic mail and **node server.mjs --check** to check local access without displaying subjects or senders. The latter exits with code 1 if Outlook is unavailable.

## CAB drafts (External change tickets)

When an unread maintenance notice arrives from a partner carrier (Orange, Sparkle, Lumen, DNA, Syniverse, Skylo, BICS and others), the dashboard drafts an External CAB for it. Open **CAB drafts** in the header to review them. It uses the same Jira settings as Open Alerts.

Each draft shows the partner mail next to the ticket that would be created: summary, planned start and end in UTC, System/Customer Impact, risk, reason, customer notification, labels and the six-section description. Change type (External), approver (Asim Khamari) and assignee (the Jira user in `.env`) are fixed. Edit anything that is wrong, tick **I have checked these details against the partner mail**, then **Create in Jira**. The ticket is created and the original mail is attached as a `.msg`. Nothing is sent to Jira until you click Create.

- **New CAB** means the rules found a maintenance notice that needs a CAB. Fields the mail does not give (for example Skylo's end time, which is only in an image) are listed at the top for you to fill in.
- **Needs decision** means the External parties maintenance page says a person must judge (for example Telenor Roaming Profile 91, Syniverse IPX outside Chicago/Dallas).
- **Follow-up** means the mail reschedules, modifies or cancels an earlier notice. The page shows the existing GNOC ticket so you can update it there.
- **No CAB needed** lists notices the maintenance page excludes, with the reason.
- If a CAB already mentions the partner ticket number, the draft links to it so you do not create a duplicate.
- **Copy for Claude** copies the mail, draft and rules as a prompt you can paste into Claude Desktop to double-check a draft.

Created and dismissed drafts are remembered in `cab-state.json` (git-ignored). The rules live in `cab-rules/partners.json` and are explained in `cab-rules/ANALYSIS.md`. To re-check them against past tickets, export the reference set with `node tools/export-cab-reference.mjs` and run `node tools/evaluate-cab-rules.mjs`.
