# Laundromat phone inbox and urgent alerts

This adds a shared inbox to Laundroweb; it does not change the MagicJack line.
Start on a separate Twilio number and forward MagicJack only after a live test.
The feature is disabled by default. No credentials or real telephone numbers
are stored in source control.

## Caller experience

- 1 plays the owner's hours/location/payment information, then returns to the menu.
- 2 records a general message (up to 120 seconds).
- 9 durably logs an urgent request and records the caller's message. All messages, including option 2, enter message triage.
- No selection or an invalid selection ends the call without recording a message.
- After recording/transcription, triage determines whether to alert. If an urgent caller hangs up without recording or analysis is unavailable, human-review escalation starts after a bounded wait (up to three minutes for missing transcription).
- Prompts tell callers to call 911 for immediate threats to life or safety.

Signed-in OWNER and STAFF users can listen, read transcripts, call back using their
phone, acknowledge an alert, and mark a message resolved. Only an OWNER can change
phone settings or destinations. These permissions match this app's single-business
OWNER/STAFF model; this does not introduce multi-tenant telephone routing.

## Setup

1. Create a Twilio account and acquire a US/Canada voice-capable number. A trial
   account may only call verified destinations and plays a trial announcement;
   upgrade and verify calling permissions before using this for real customers.
2. Configure these server environment variables:

   | Variable | Value |
   | --- | --- |
   | `TWILIO_ACCOUNT_SID` | Account SID beginning AC |
   | `TWILIO_AUTH_TOKEN` | Account auth token, server only |
   | `TWILIO_PHONE_NUMBER` | New incoming number, e.g. +19195551234 |
   | `PHONE_PUBLIC_URL` | Exact public HTTPS app origin, without trailing slash |
   | `PHONE_WORKER_ENABLED` | true on the long-running Node app |
   | `PHONE_FALLBACK_NUMBER` | Optional direct on-call cell for when the line is disabled |

3. The normal build generates Prisma. Apply the updated Prisma schema using the
   existing deployment process (`prisma db push`); this change only adds tables.
   The worker starts through Next's Node instrumentation hook and checks pending
   work every five seconds. It is intended for the existing long-running Node
   deployment; a serverless-only deployment would need a separate scheduled worker.
4. In the Twilio number's Voice configuration, set "A call comes in" to POST:
   `https://YOUR-APP/api/phone/webhooks/incoming`.
5. Configure Twilio's **primary handler failure/fallback URL** to an independent
   TwiML Bin that dials a direct on-call cell. Do not point that fallback back at
   Laundroweb: it must work when the app is offline. Do not use the MagicJack
   number or any number that forwards to this line, which would create a loop.
   Example TwiML Bin (replace the sample number with the direct cell):

   ```xml
   <Response><Dial timeout="25">+19195551235</Dial></Response>
   ```

   `PHONE_FALLBACK_NUMBER` is separate: it only handles calls when the app is
   reachable and the feature is disabled. It cannot handle an app outage.
6. Enable HTTP Basic Authentication for Twilio recordings/media in Twilio's
   account settings. Recordings are fetched through a session-protected app route;
   browser users never receive Twilio credentials or a public recording URL.
7. In **Phone inbox > Setup**, fill in the real greeting and business information,
   add one to three named on-call contacts using +1 format, and save. Contacts
   rotate in listed order; defaults are six total calls, two minutes apart.
   Confirm the worker heartbeat says Running, then enable the line and save.
8. Test the scenarios below on the new number. Then forward MagicJack to it.
   No phone-number transfer is required for this setup.

## Urgent escalation behavior

Each outgoing call says there is an urgent laundromat message, gives the caller's
number and transcript if available, and asks the recipient to press 1. Until a
transcript is available, it directs the recipient to the inbox recording.

Only an explicit press 1, or acknowledge/resolve in the app, stops further calls.
A phone ringing, an answered call, and personal voicemail do not acknowledge an
alert. Acknowledgment is distinct from resolution. The operator must contact the
caller and handle the problem; this version does not bridge the caller live.

Retries, attempt counts, delivery errors, and leases are stored in PostgreSQL.
Multiple workers claim work atomically; expired leases recover after a restart.
Attempts are recorded before dialing. An ambiguous provider/network timeout is
shown as DELIVERY_UNCERTAIN and consumes an attempt; it is never retried immediately
because the provider may already have placed the call. The next scheduled attempt
still waits the configured interval. A narrow race can leave one call already in
flight when an operator acknowledges; its prompt checks the message's current state.

At the retry limit, the alert remains OPEN and is prominently marked as needing
attention. No automatic resolution occurs. Disabling the line pauses delivery;
re-enabling resumes open pending alerts. It does not discard any messages.

The worker heartbeat confirms recent operation, not guaranteed future delivery.
An application/database outage interrupts escalation of existing messages until
recovery; the independent Twilio fallback covers new callers. Deployments recover
pending work from the database rather than relying on in-memory timeouts.

## Verification before public forwarding

- General message: recording plays in the inbox; transcript arrives if supported.
- Urgent message: primary rings, backup rings if no acknowledgment, then rotates.
- Let personal voicemail answer: the alert stays OPEN.
- Answer and press 1: further scheduled calls stop; acknowledgment appears in inbox.
- Acknowledge and resolve from the inbox: retries stop and user/time are recorded.
- Hang up immediately after pressing 9: an urgent alert still appears and rings out.
- Restart the app with an alert pending: it resumes after recovery.
- Disable the line: direct fallback works and pending alert delivery pauses.
- Make the primary webhook unavailable: Twilio's independent fallback works.
- Test actual forwarded caller ID from MagicJack: callback numbers depend on what
  MagicJack sends. The greeting also asks callers to speak their callback number.

## Tests

- `node --import tsx --test tests/phone.test.ts` — signature verification, closed
  configuration, explicit acknowledgment, destination validation, rotation, XML escaping.
- After applying the schema to a dedicated disposable PostgreSQL database:
  `PHONE_TEST_DATABASE_URL="$DATABASE_URL" node --import tsx --test tests/phone.integration.test.ts`
  exercises signed callbacks, recording ownership, duplicate menus, competing workers,
  voicemail non-acknowledgment, expired leases, transport failure, retry caps, and replay.
  Provider fetch is mocked; no real calls are made. Never point this at production.
- CI runs both, plus typecheck, the production build, and the existing auth smoke test.

## Scope and operating costs

This first version uses a keypad menu and recorded voicemail. There is no conversational
AI receptionist, SMS escalation, automatic refund, door control, or Alfred write API.
Native Twilio voicemail transcription is best-effort and may be delayed or unavailable;
recordings remain available independently. Voicemail recording/transcription and
incoming/outgoing minutes incur provider charges. Recordings remain in Twilio and
message metadata/transcripts remain in the app database; no automated retention purge
is included. Define retention before expanding access or storing sensitive messages.

## On-call hours

Setup includes editable daily on-call start/end times in America/New_York.
Hours default to 06:00–22:00, with daylight saving changes handled automatically.
The start is inclusive; the end is exclusive. Overnight ranges are supported;
equal start/end is rejected. Uncheck the limit for 24-hour alerts.
Outside coverage, the menu and voicemail remain available. URGENT service alerts
wait without consuming attempts until coverage resumes; CRITICAL hazards and
REVIEW messages bypass quiet hours. An already placed call may finish after closing time.
The provider-side outage fallback is independent of these app hours; configure
its own hours if it must also remain quiet outside coverage.

## Smart message triage and languages

Every recorded message is analyzed, including the general mailbox. ROUTINE
(refunds, isolated vending failures) stays in the inbox without phone alerts.
URGENT service issues alert during on-call hours. CRITICAL hazards and REVIEW
(uncertain/unavailable analysis) alert at any hour using the same bounded,
acknowledged escalation. AI never resolves a message. Obvious current hazard
phrases in English, Spanish or Haitian Creole promote it without waiting for AI;
contextual AI handles other wording, negations and mixed issues. Phrase matching
and AI can make mistakes: live test with real callers before relying on routing.

Set OPENAI_API_KEY in Railway for recorded multilingual speech transcription;
the default PHONE_TRANSCRIPTION_MODEL is gpt-transcribe. Language is auto-detected,
original text is preserved and AI provides an English summary. The same
OPENAI_API_KEY powers structured message classification through the Responses API,
defaulting to gpt-6-luna; PHONE_TRIAGE_MODEL optionally overrides it. The phone
system does not use the manuals module's separate Anthropic credentials/model.
PHONE_TRIAGE_SELF_TEST=true runs one synthetic Sprite classification at startup,
logging only the level/source and never creating a message or dialing a phone. A missing/rejected speech or classification key, malformed output,
unclear language, or provider timeout leads to REVIEW rather than suppressing a
potential emergency. Native Twilio transcription remains a backup source of
hazard phrases, but English-only native transcription is not enough to clear a
multilingual message as routine. Haitian Creole recognition quality must be tested
with fluent speakers; do not represent it as validated from synthetic text tests.

The default menu includes a short Spanish instruction. Setup also accepts a
public HTTPS recorded multilingual menu URL, replacing all synthesized opening
menu speech. Record the full English/Spanish/Haitian Creole menu with a fluent
speaker: 1 information, 2 message, 9 urgent. The app does not pretend an English
or French TTS voice is Haitian Creole. Until supplied, a Creole greeting is not
configured. The recording prompt still uses the app's standard English instructions;
include instructions to leave name/callback/problem in the multilingual recording.

Speech transcription and AI incur usage charges and send message audio/text to
the configured providers. Callers hear a voicemail prompt and beep. The database
stores triage result, source, reason and errors; no automatic retention change is
included. Worker leases and conditional updates prevent duplicate analysis and
never reopen an acknowledged/resolved message. Alert dialing runs independently
of slow analysis, and deferred service-message backlogs cannot hide a critical
alert outside on-call hours.

Outbound call rejections retain Twilio's HTTP status, numeric error code, and a
redacted provider explanation in alert history. Explicit 4xx rejections (except
408) show REJECTED; transport timeouts and ambiguous server failures remain
DELIVERY_UNCERTAIN. Both consume an attempt and retain the bounded retry interval.
Runtime logs include only status/code, never contact numbers or credentials.

## Unread message notifications

Phone inbox navigation shows a red unread-count badge, including a shortcut in
the mobile header. The dashboard shows a matching Phone messages card. Counts
refresh every 30 seconds while the tab is visible, when the window regains focus,
and after inbox actions. One shared poll feeds all indicators. On a failed refresh,
the badge shows an unknown status rather than incorrectly claiming an empty inbox.

Read state is per signed-in user: one staff member reviewing a voicemail does not
clear the owner's unread badge. New badges clear when the user plays the recording,
clicks Mark read, acknowledges, or resolves it. Opening the inbox alone does not
mark unviewed pages/messages read. Resolved messages are excluded from the active
unread count; a pending general call does not count until a recording exists.
Urgent hang-ups still count so they remain visible. Existing unresolved messages
start unread for each user when this feature is deployed.

Reading is separate from acknowledgment: an unacknowledged urgent alert remains
highlighted on the dashboard/navigation even after it is read. It still requires
acknowledgment to stop calls. Counts and receipts use the existing owner/staff
phone permissions, never expose another user's receipt, and are not OS-level
push notifications or installed-app icon badges.

## Customer names and action notes

Each call has a Customer & action notes section, including resolved calls. Owner
and staff users can save a customer name and append action notes (up to 5,000
characters each). Notes retain the author name and time and are appended rather
than replacing earlier entries, including when two staff save concurrently.
Saving notes marks that message read for the author only. It does not acknowledge
an alert, stop its calls or reopen a resolved message. Use the existing acknowledge
and resolve actions separately. These details stay inside the authorized phone
inbox and are not spoken in outbound alerts or sent to AI.


## Outbound customer calls

Owners can use New call or Call customer in Phone inbox. Select a callback phone from saved on-call contacts, enter a US/Canada-format customer number, and tap Call my phone, then connect. Twilio calls that contact from the business number; only pressing 1 within the prompt connects the customer. Personal voicemail or no keypress cannot call the customer. Customer caller ID is explicitly the configured Twilio business number. Native staff telephone links still use their own dialer; outbound CLW calling is owner-only.

Manual callbacks ignore on-call hours but require the phone line enabled. Both call legs consume normal Twilio minutes and destination geographic permissions still apply. The dialer does not record conversations. A bridge is limited to 30 minutes. Recent outbound history and cancel controls are in the dialer, independent of voicemail acknowledgment or resolution. No automatic retry or change to message read state occurs.

PhoneOutboundCall is additive and stores who requested a call, both numbers, provider SID, status and times. Client request keys and serializable reservation prevent duplicate retries, concurrent active calls and rapid repeated calls. A provider timeout is shown as delivery uncertain and blocks a second call until cancellation or final callback; never retry an ambiguous provider POST automatically. Signed callbacks bind both numbers and the provider call ID, expire unconfirmed requests after two minutes, and atomically consume the operator's consent. Cancellation prevents new customer dialing; if provider disconnection is uncertain, hang up the callback phone. Phone APIs require owner authentication and same-origin mutations; no caller IDs or callback URLs come from client input. Existing start process applies the additive schema.

After deployment, live verification: call a separate test phone from the dialer, answer the callback on the owner's iPhone, press 1, and confirm the destination displays the CLW number with two-way audio. No live customer calls are placed during automated tests.


## Editable weekly coverage

Phone Setup has a seven-day schedule, Sunday through Saturday. Each day can be Off, All day, or a time range. Save phone settings to apply changes; turning off Use weekly on-call schedule enables round-the-clock coverage. Times use America/New_York and follow DST. Overnight ranges belong to the starting day and continue into the next day even if that next day is Off. Clear the prior day's overnight shift too if no early-morning coverage is wanted. Existing daily coverage is preserved until edited; no weekend-off assumption is applied automatically.

The worker uses saved weekly coverage when present, falling back to legacy daily hours for existing configurations. Routine messages never cause alert calls. Urgent service messages remain queued outside coverage and resume at the next scheduled period. Critical and uncertain/review messages retain their existing anytime alert behavior. Manual outbound calls remain available outside the schedule. This changes coverage hours, not contact rotation or assignment of different people to specific days.


## Evidence preservation and UniFi Protect

Owners can preserve a selected voicemail from any inbox entry (including resolved
and customer-history results). Confirm **Preserve as Evidence** after saving
the relevant action notes. Laundroweb retrieves the provider's unmodified WAV
representation, checks the format and size, and stores an independent snapshot
in the database with the SHA-256 digest, original metadata, transcript, AI
summary and current signed-in staff action notes. The snapshot is fixed;
later edits to live notes do not alter it. Repeat preservation is idempotent.
The app has no archive update/delete API; the database restricts deletion of
a referenced message. Database administrators still control the underlying
storage, so this is not WORM storage or an independent digital signature.

Download the ZIP for an entire package, or the WAV audio and PDF notes
separately for UniFi Protect Case Manager. The ZIP also contains exact UTF-8
notes and JSON metadata; the PDF represents unsupported font characters as
Unicode escapes to avoid silently dropping them. Upload the supported files
to the relevant UniFi case and verify playback and inclusion before closing
the case. No direct UniFi upload API or automated confirmation is used.
Only owner accounts can preserve or download. No automatic deletion of Twilio
audio or Laundroweb records occurs when exporting. Keep an off-site backup
of important evidence, and distinguish the automated transcript/summary
from the source audio. UniFi's authenticity verification applies to its own
supported exports, not the Laundroweb WAV digest.


### Evidence signature configuration and verification

Before deploying this feature generate a dedicated Ed25519 private key, store
its PKCS#8 DER bytes as Base64 in the server-only Railway secret
PHONE_EVIDENCE_SIGNING_KEY, and keep a secure backed-up copy. One possible
offline setup is OpenSSL 3: use `openssl genpkey -algorithm ED25519 -out private.pem`,
`openssl pkey -in private.pem -outform DER -out private.der`, then encode
private.der to Base64 in a secure local environment without logging its value.
Never place the private key in source control, the database, a client variable,
or an evidence package. Securely transfer only the Base64 value into the
Railway secret. Extract the corresponding public key with
`openssl pkey -in private.pem -pubout -out signing-public-key.pem` and keep it
independently with the evidence custodian (record its DER/SPKI SHA-256 before use).
If the private key is missing or invalid, preservation fails explicitly; no
unsigned record is marked preserved. Rotation must retain each old public key
and its independently trusted fingerprint.

Each archive is signed once over a SHA-256 manifest listing every actual file,
including the WAV, the exact generated PDF, UTF-8 notes, metadata, public key
and a plain-language README. The exact signed report and verification material
are stored, not regenerated on download. The server verifies all digests and the
signature before returning any archived file. The signature verifies content
against the recorded public key; trust in that key requires a separately retained
copy/fingerprint. It is not a trusted timestamp, independent custody log, or
guarantee of legal admissibility. The full signed ZIP should be kept with the case
even if WAV and PDF are attached individually. The README provides independent
OpenSSL verification instructions and identifies limitations of the source
recording, AI transcript, notes and post-export custody.


### Refund request associations

Open **Phone calls & history** on any refund request (including resolved or
denied requests). The owner can explicitly link multiple incoming call records
to a request, including resolved calls. Exact normalized caller numbers and
customer names are suggestions only; they do not create links. Use the search
or select a call from Phone Inbox to connect records even if their numbers
differ. Phone Inbox shows the related requests and links back to the exact
refund. Refunds show linked audio, transcript, timestamped notes and a direct
caller history link. The relationship is many-to-many; correction is an
unlink rather than deletion. Link/unlink events record the authenticated
owner and timestamp. Staff can view but only owners can associate or unlink;
association has no effect on refund decisions, approvals, alert read status
or resolution. Public refund submission never exposes the phone data.

New evidence snapshots include the active associated refund's submitted
description, requested amount, review status/notes and association audit
history as of preservation. This does not alter a previously preserved
snapshot or establish that money was actually paid.
