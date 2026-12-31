# External CAB reference analysis

Source: 106 GNOC Change tickets, `Change type = External`, created since 2026-11-01 (exported with `tools/export-cab-reference.mjs`, kept locally in `cab-reference/`, not committed). 89 have the partner mail attached (77 `.msg`, 12 `.eml`). The other 19 were looked up in Outlook by partner ticket number (`tools/outlook-reference.ps1`): 18 found, 1 missing (GNOC-13922, Velos PW38255). So 105 of 106 tickets have their source mail.

## 1. Fields: what is constant, what varies

| Field | Rule | Evidence |
|---|---|---|
| Change type | Always `External` | all 106 |
| Approvers | Always Asim Khamari | 105/106 |
| Change reason | `Maintenance`; `Upgrade` only when the mail is a software/firmware upgrade or release, as some past tickets did | 92 Maintenance, 10 Upgrade |
| Request type | `14` "Request a Service Change" | 98 set, 8 blank |
| Priority | `P4-Low`; `P3-Medium` was used for a few emergency mails | 99 P4, 7 P3 |
| Planned start / end | From the mail, converted to UTC | all |
| Labels | Partner label (table below) | most |
| System Impact, Customer Impact, Risk, Customer Notification | Per partner, from history (table below) | see below |

## 2. Per-partner defaults (most common value in history)

| Partner | Sender | n | System Impact | Customer Impact | Risk | Notify | Label |
|---|---|---|---|---|---|---|---|
| DNA | efecte-no-reply@dna.fi | 21 | Minor / Localized | No Impact | Low | No | DNA |
| Orange | orange.support@orange.com, infos.wholesale@orange.com | 15 | **varies** (see §4) | Multiple Customer Impact | Medium | Yes | Orange / Orange_901 (?) |
| Lumen | ticketing_noreply@lumen.com | 10 | Minor / Localized | No Impact | Medium | No | Lumen |
| Syniverse | notification@syniverse.com | 10 | Minor / Localized (IPX: Moderate / Limited) | No Impact | Low (IPX: Medium) | No | Syniverse_IPX for IPX / Sponsored Roaming, Syniverse for SS7 |
| Skylo | noc-team@skylo.tech | 10 | Minor / Localized | No Impact | Low | No | Skylo |
| Telia | controlcenter.cm@teliacompany.com, Telia Infra staff @teliacompany.com | 7 | Minor / Localized | No Impact | Low | No | Telia, Telia_Company |
| Velos IoT | noreply@velosiot.com | 7 | Minor / Localized | No Impact | Low | No | VelosIoT |
| Kigen | @kigen.com (named staff) | 6 | Minor / Localized | No Impact | Low | No | Kigen |
| BICS | plannedmaintenance.noreply@bics.com | 6 | Moderate / Limited | Multiple Customer Impact | Medium | Yes | BICS |
| Sparkle | serviceplatform@tisparkle.com | 3 | Moderate / Limited | Multiple Customer Impact | Medium | Yes | Sparkle |
| Comfone | noc@comfone.com | 3 | Minor / Localized | No Impact | Low | No | Comfone |
| T-Mobile | tmobile@service-now.com | 3 | Minor / Localized | No Impact | Medium | No | T-Mobile |
| AT&T | G02689@att.com | 2 | Minor / Localized | No Impact | Low | No | AT&T |
| Infobip | no-reply@notifications.infobip.com | 1 | Moderate / Limited | Multiple Customer Impact | Medium | Yes | Infobip |
| Zayo | mr@zayo.com | 1 | Moderate / Limited | No Impact | Low | No | Zayo |
| Rogers | (Rogers for Business) | 1 | Moderate / Limited | No Impact | Medium | No | Rogers |

## 3. Mail formats per partner (where each value sits)

All partners send a fixed template, so the values can be read with label-based rules.

| Partner | Subject pattern | Partner ticket | Start / End | Timezone | Other values |
|---|---|---|---|---|---|
| DNA | `Advance notice, Information, CT0xxxxx, Information / Tiedoksi: <title>` | `TICKET ID:` (CT…) + `CHANGE ID:` (DNA-CHG/SCHG-…) | `BREAK START TIME:` / `BREAK END TIME:` | gives both EET and UTC → take the UTC part | `DETAILS:` Finnish then English after ` / `; title after `Tiedoksi:` |
| Orange (RLCOR4) | `PW;…` (Planned work) or `OWR;…` (Operation with Risk) `;RLCOR4 - CSC OWF LIMOGES;T6xxxxxxx;MOBIQUITHINGS;<start>;<end>;<duration>;;<impact>` | `T6…` in subject and `N° T6…` | `Beginning:` / `End:` `Tuesday 12/Jan/2027 at 06:00 (UTC + 01:00 )` | offset given in the mail | `Type:`, `Nature:`, `Cause:`, `Duration:`, `Impact:`, `Number of impacted services:`, `Comment for operator affected by traffic:` (often French), product table (e.g. ORT-MOBIQUITHINGS TP) |
| Orange (wholesale portal) | `[Espace Operateur- "Mes demandes"] …` (French) | none | in the French body | Paris time | portal release, not network work |
| Lumen | `Lumen Scheduled Maintenance #: <n>, Scheduled \| Modification \| Postponed` | `Scheduled Maintenance #:` | `Start End` row: `2027-01-14 05:00 GMT …` | GMT row = UTC | `Summary:` paragraph, `Maintenance Location(s):`, circuit table (Circuit ID, bandwidth, A/Z location, Impact Type, Maximum Duration) |
| Syniverse | `[PT2] Partner Initial/Final Planned Maintenance (CN:x-n) -IPX`, `Syniverse Initial\|Interim\|Final Planned\|Unplanned Maintenance (CN:x-n) -<product>` | `CN:…` | `Start Date/Time (GMT\|EST):` / `End Date/Time (…):` | **GMT or EST**: read the label | `Customer Impact`, `Impacted Products`, `Notes`, `Expected Duration`, Circuit ID in notes |
| Skylo | `Planned \| Unplanned Network Maintenance Notification - <date>; <time> UTC` / `External Planned Maintenance Activity Notification - …` | none in body (summary used activity/date) | subject time + "Change notification" table | UTC | `Summary of Impact:` bullets. **The "Change notification" table (activity start and end, regions, elements, impact) is an embedded image.** The rules do not use the subject time; both times come from the image, read by Claude (or by hand from the image shown on the CAB page) |
| BICS | `BICS [Emergency] Planned Maintenance [MTT yyyy-nnnnnnn] <date> - Announcement` | `Our reference MTT …` | `Start time of the event (UTC)` / `End time …` | UTC | `Description of the Planned Maintenance:`, services list with Impacted / Not Impacted, DRA host table |
| Sparkle | `INC… \| TIS-yy-PWnnnn - Sparkle Planned - [EMERGENCY] <title> - * PLANNED \| RESCHEDULE *` | `TIS-…-PW…` (+ `INC…`) | `MAINTENANCE WINDOW: start` / `end` | `Rome, Italy Time` → CET/CEST | `AFFECTED CAPACITY`, `LOCALIZATION`, `PLATFORM`, `TYPE OF WORK`, `REMARKS` |
| Velos IoT | `Velos IoT Service Update Maintenance - Velos IoT <Planned Work Notification \| Monthly Release x> - PWnnnnn - <date>` (Statuspage) | `PW…` | `Start Time:` / `End Time:` `December 17, 2026 09:00 UTC` (or `Start time` + `Estimated duration`) | UTC | `Service Impacted:`, `Change Summary:`, `Expected Impact:`, `Components affected`; updates say "cancelled / rescheduled" |
| Telia (control center) | `Planerat arbete NMCPnnnnnn, information från Telia Company till Wireless Maingate Nordic AB <start> - <end>` (Swedish) | `Referensnummer:` NMCP… | `Startar:` / `Slutar:` `(Svensk tid)` | Swedish time (CET/CEST) | `Orsak:` cause, `Plats för arbete:` location, `Abonnemang/Produkt/Påverkan` |
| Telia (Infra releases) | `Extra deployment \| Planned deployment Release on <day> yyyy-mm-dd, from hh:mm to hh:mm`, `IME Upgrade - …` | none | in subject | Swedish time | free text body |
| Kigen | `Kigen <…> Maintenance Window: dd/mm/yy`, `Emergency Maintenance Window Notification - dd/mm/yy` | none | `Date of maintenance`, `Window start`, `Window end` | UTC | `Services affected`, free-text paragraph |
| Comfone | `Comfone [Emergency] Maintenance Announcement in <site>`, `Maintenance Window <site> <device> …` | none | `Maintenance time start:` / `end:` `dd.mm.yyyy, hh:mm` (12h or 24h) | `(UTC)` / `(GMT/UTC±00)` | `Location`, `Impact:`, SPC tables |
| T-Mobile | `Outage Alert: Wholesale Services-Outage Outage` (ServiceNow) | `Ref:MSG…` | `Begin Date:` / `End Date:` `2026-11-14 06:00:00 PST` | PST/PDT | `System:`, `Planned or Unplanned:`, first line = description |
| AT&T | `CHGnnnnnnn <title> (MW …)`, `AAMG maintenance - provisioning - CHG… …` | `CHG…` | free text (`8pm CT thru 5am CT`) | **CT, free text** → needs manual check | free text |
| Infobip | `Infobip Maintenance - <region> - Planned Maintenance: <title> - <date>` (Statuspage) | none | Statuspage times | UTC | `Affected services` list |
| Zayo | `***<customer>***ZAYO TTN-nnnnnnnnnn Planned MAINTENANCE NOTIFICATION***` | `TTN-…` | `( GMT )` line of the window | GMT = UTC | `Reason for Maintenance`, `Location of Maintenance`, `Expected Impact`, circuit table |

## 4. Inconsistencies found, and the decisions taken

1. **Summary format.** Past tickets use at least three forms (`Partner: … -- Ticket`, `Partner | Ticket # | Service Impact | Activity`, and free-form like `Orange: Planned work N° T… impacting Orange's network`). New tickets will use `<Partner>: Planned|Emergency Maintenance on <Activity> -- <PartnerTicket>`.
2. **Planned vs Emergency.** Emergency is used when the mail says Emergency / Unplanned / Urgent (BICS "Emergency Planned", Sparkle "EMERGENCY", Skylo "Unplanned", Kigen "Emergency", Comfone "Emergency", Syniverse "Unplanned"). Orange `OWR` (Operation with Risk) was sometimes written up as Emergency and sometimes as Planned.
3. **Orange label** `Orange` vs `Orange_901` had no clear pattern. **Decision: every Orange CAB gets both labels.**
4. **Orange impact fields** vary for the same `Without disruption` mail: System Impact Minor 7 / Moderate 4, Notification Yes 6 / No 5. `Mini-failure` mails were consistently Moderate / Multiple / Medium / Yes. **Decision: `Without disruption` → Minor / Localized, Multiple Customer Impact, Medium, Notify Yes; `Mini-failure` → Moderate / Limited, Multiple, Medium, Yes.**
5. **Velos and Skylo labels** were often left blank (3 of 7, 2 of 10).

## 5. Mails that update an existing CAB

Several mails are follow-ups to a notice that already has a ticket. Creating a new CAB for them would duplicate it:
- Lumen `, Modification` / `, Postponed` (same `#`)
- Syniverse `Interim` / `Final` / CN suffix `-2`, `-3`
- Sparkle `* RESCHEDULE *`
- Velos "has now been cancelled / rescheduled"
- Skylo "Updated Notification"

Past practice was inconsistent: some got a new ticket (Lumen 35378420 has 4 tickets), others did not. **Decision: no CAB is drafted for a follow-up. The dashboard looks up the existing GNOC ticket by partner ticket number and tells the user its key and whether the work is rescheduled, cancelled or modified. The user takes the action.** If no existing ticket is found, the mail is drafted as a new CAB.

## 6. CAB / no-CAB rules (from "External parties maintenance" page)

**Skip (no CAB)**, with the reason shown on the dashboard:
- T-Mobile: SDG1/SDG2 maintenance; Sterling File Gateway; wholesale BG reporting server patching
- JT / Velos IoT: Nomad (monthly release) (history differs: 4 Velos Nomad release tickets were created (e.g. GNOC-13959). See question below. Also OSC, CDR records, provisioning, JTM2M, Nextgen Clearing SFTP/FTP for TAP; **decision: follow the rules page and skip**)
- Orange: A2P SMS; E-SAV / FTP service (unless planned maintenance on the E-SAV platform → CAB, label Orange_901)
- Telenor Connexion: API / provisioning platform (unless it affects SMPP bind / VPN in Amsterdam or Stockholm); voice services
- Syniverse: MES / SMS / MMS / OCSMS / PMG / SMS-IP / MMS-IP / IMN / EDT
- Infobip: EMEA (EU) or MMS; AT&T operator maintenance; HTTP API, email API, voice, Conversations
- INVERS: all (customer)
- DNA: SOM / SOM EOC; EMD repair batch; DNA KeyCom / Espoo KeyCom (history differs: GNOC-13855 (KeyCom break) was created; **decision: follow the rules page and skip**)
- Cleura: Public Cloud; Stockholm (STO)
- Telia: CDR
- Vodafone: SMS
- AT&T: AAMG 10DLC provisioning API (history differs: GNOC-13542 and GNOC-13911 (AAMG provisioning) were created. See question below.; **decision: follow the rules page and skip**)

**Struck-through on the page, so now a CAB is needed:** Telia GSMAHS provisioning, NHF/NWE (GNOC-5604, confirmed by GNOC-13648).

**Flag for review (person decides):**
- Telenor Connexion: Roaming Profile 91 → email Marine Massara to confirm the impact
- Telia: provisioning services → read the description for impact
- Cleura: KNA1 Karlskrona network → CAB
- Syniverse: IPX/GRX, firewall, BGP → CAB only for Chicago / Dallas data centers
- Rogers: APN/PGW maintenance → CAB without status page unless the listed APNs are included
- Kigen M2M: CAB, no status page for about 3 hours
- Etisalat: CAB, no status page
- Circuit maintenance towards roaming partners → also send the courtesy email
