---
name: create-cab
description: Use when a partner carrier maintenance notification email (Orange, Sparkle, Lumen, DNA, Syniverse, Skylo, BICS, Velos IoT, Telia, Kigen, Comfone, T-Mobile, AT&T, Infobip, Zayo, Rogers or a new partner) needs an External CAB / change ticket in Jira GNOC, when checking a CAB draft from the Notification Centre dashboard, or when a partner's mail format is not handled by cab-rules/partners.json.
---

# Create an External CAB from a partner maintenance mail

## Overview
GNOC opens an External change ticket (CAB) for partner maintenance that can affect Semtech, and skips the notices the External parties maintenance page excludes. The rules are code: `cab.mjs` reads `cab-rules/partners.json`. **Run the engine first; write by hand only what it leaves as TBD.** Never decide CAB/no-CAB, field values or labels from general judgement.

## Steps
1. Save the mail as `.txt` (`From:`/`Subject:` lines, blank line, body) or `.eml`, then run:
   `node tools/draft-cab.mjs <file>`
2. Act on `DECISION`:
   | Decision | Action |
   |---|---|
   | `skip` | No CAB. Report the `REASON` (it quotes the rules page). |
   | `update` | No new CAB. Find the existing GNOC ticket by the partner ticket number and tell the user it is rescheduled / modified / cancelled. |
   | `review` | Draft it, but put the `REASON` to the user as a decision they must make. |
   | `create` | Use the draft. Fill only the `FILL IN BY HAND` items from the mail. |
   | `ignore` / no partner | Not a known partner notice: use the contract below and propose a `partners.json` entry (see "New partner"). |
3. Check the draft against the mail: UTC times, partner ticket number, activity, impact. Fix wording, never the fixed fields.

## The CAB contract (what a correct draft is)
- **Summary:** `<Partner>: <Planned|Emergency> Maintenance on <Activity> -- <Partner ticket>`. Emergency only when the subject says emergency / unplanned / urgent. No partner ticket: use the start date `dd-Mon-yyyy`.
- **Planned start / end:** UTC. Convert from the zone the mail states (Rome, Paris, Stockholm = CET/CEST; EET for DNA; EST/PST for Syniverse/T-Mobile). Mail gives both? Use the UTC one.
- **Fixed fields:** Change type `External`; Approvers `Asim Khamari`; Change reason `Maintenance` (`Upgrade` for software/firmware upgrades and releases); Assignee = the person creating it.
- **Option fields** take only these values, with partner defaults from `partners.json`:
  System Impact `Minor / Localized | Moderate / Limited | Significant / Large | Extensive / Widespread`;
  Customer Impact `No Impact | Single Customer Impact | Multiple Customer Impact`;
  Change risk `Low | Medium | High | Critical`; Customer Notification Required? `Yes | No`.
- **Labels:** the partner label(s) from `partners.json` only (e.g. `Orange`,`Orange_901`; `Syniverse_IPX` for IPX/Sponsored Roaming). No ticket numbers or places.
- **Description:** exactly these six numbered sections, bullets under each:
  ```
  1. Basic Details   • Type • Nature • Cause
  2. Time Window     • Start Time: 17-Jun-2026 19:30 UTC (local) • End Time • Duration: 4h 30m • Timezone: UTC
  3. Scope           • Geo Area • Platform • Equipment • Services
  4. Activity        • what the partner will do
  5. Impact          • Service Impact • Traffic Impact • Customer Impact • Action Required
  6. GNOC Remarks    • source, partner reference, notes from the rules page
  ```
  A value the mail does not give: `Not specified in the notice`.

## No-CAB rules worth remembering (full list in partners.json `exclude`)
Velos/JT Nomad releases, OSC, CDR, JTM2M, TAP · AT&T AAMG 10DLC provisioning · DNA SOM, EMD, KeyCom · Orange A2P SMS, FTP/E-SAV · Syniverse SMS/MMS (MES), EDT · Infobip EMEA, MMS, AT&T, non-SMS APIs · T-Mobile SDG1/SDG2, Sterling File Gateway · Telia CDR · Cleura Public Cloud/STO · Vodafone SMS · INVERS.
These apply even when the mail describes real downtime.

## New partner or new format
Add an entry to `cab-rules/partners.json` (match, ticket, start/end or window, tz, fields, title, template, defaults, labels; see the `_doc` at the top and an existing partner with a similar format). Then run `node --test cab.test.mjs` and, if `cab-reference/` exists, `node tools/evaluate-cab-rules.mjs`.

## Common mistakes
| Mistake | Correct |
|---|---|
| Creating a CAB because the mail mentions downtime | Run the engine; excluded services get no CAB regardless |
| Free-text System/Customer Impact | One of the option values above |
| Approver "GNOC approvers" / unknown | Asim Khamari |
| Labels with ticket numbers or sites | Partner label(s) only |
| Free-form summary | `<Partner>: Planned Maintenance on <Activity> -- <ticket>` |
| Local time in Planned start | UTC; local time only in brackets in the description |
