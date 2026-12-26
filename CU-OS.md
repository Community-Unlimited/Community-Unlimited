# CU-OS — the Community Unlimited capacity engine

> Coffee is the first use case. The product is the capacity engine.

Built from `Community_Unlimited_Master_CU-OS_AI_Dashboard_Designer_Handoff.md`
(v1.0, 28 Aug 2026) and `20260620 Community Unlimited Brandguide v0.7.pptx`.

Section references below (e.g. `5.2`) point at the handoff.

---

## Run it

Two terminals. **One API instance only** — reminder sweeps will be an
in-process loop, so a second worker double-sends.

```bash
# 1. API  (http://127.0.0.1:8010, docs at /docs)
cd backend
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -e ".[dev]"
cp .env.example .env
CU_DATABASE_URL="sqlite:///./cuos.db" ./.venv/Scripts/python.exe -m alembic upgrade head
CU_DATABASE_URL="sqlite:///./cuos.db" ./.venv/Scripts/python.exe seed.py --demo
CU_DATABASE_URL="sqlite:///./cuos.db" ./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8010 --workers 1

# 2. UI  (http://localhost:5173, proxies /api to 8010)
cd frontend
npm install
npm run dev
```

Sign in with `admin@communityunlimited.sg` / `cuos-admin` (from `seed.py`;
change both before this leaves your machine).

Run backend tests from `backend` with `./.venv/Scripts/python.exe -m pytest -q`.

Drop `--demo` to seed reference data without the six fake people.

---

## Administrator workspace and rollback

The React administrator workspace uses the existing FastAPI API, staff sign-in,
and SQLAlchemy database. The mobile tabs, tablet menu, and desktop sidebar open
the same pages and API-backed records. Classic uses the same session and data.

| Route | Workspace |
|---|---|
| `/kopinity` | Command Centre and Launch Control findings |
| `/kopinity/tasks` | Shared Action Queue |
| `/kopinity/members`, `/kopinity/members/:personId` | Directory and Member 360 |
| `/kopinity/signups`, `/kopinity/people` | Registration and qualification views within Members |
| `/kopinity/events`, `/kopinity/events/:eventId` | Academy schedule, rosters, and capacity planner |
| `/kopinity/feedback`, `/kopinity/whatsapp` | Feedback analytics, follow-up, and communications |
| `/kopinity/deployment`, `/kopinity/reports` | Asset readiness and report downloads |
| `/kopinity/admin/users`, `/kopinity/admin/audit`, `/kopinity/admin/settings` | Staff directory, audit history, and programme configuration |

Public registration, Passport, and session feedback still use their existing
routes. The confirmed QR-feedback workflow awards Passport stamps automatically.
Staff-recorded attendance continues to create pending qualifications for review.

Feedback & Analytics exports the current response filters in Excel or CSV.
Reports offers a programme-wide feedback download in both formats. Both exclude
QA records by default.

### Switch interfaces

- Select **Switch to Classic UI** in the administrator account menu.
  Select **New UI** in the Classic header or mobile menu to switch back. The preference is stored in the
  browser. The `ui=classic` and `ui=redesign` URL parameters also set the
  preference.
- To force Classic on a deployment, build the frontend with
  `VITE_CUOS_FORCE_CLASSIC=true`. With Docker, pass
  `--build-arg VITE_CUOS_FORCE_CLASSIC=true`. The flag overrides browser
  preferences and URL parameters. Remove it or set it to `false` on the next
  build to re-enable interface switching.
- Keep migration `a9e4c712b8f0` applied for either interface on this code
  version. Switching interfaces keeps shared task history, manual contact
  history, and QA flags in the database.

### Revert the schema

Migration `a9e4c712b8f0` adds action tasks, contact logs, and the member QA flag.
For a full code and schema rollback, first stop writes and back up the database
using [backup_db.py](backend/scripts/backup_db.py) or a database snapshot. Run
`alembic downgrade f3a81d4c90e2` from the redesign release and return the service
to the prior code version. The downgrade removes the two new tables and QA
flags. It retains existing member, qualification, enrolment, and feedback
records. The upgrade and downgrade are covered by a file-backed SQLite test.

### Programme rules and permissions

- The existing capacity rule waitlists members when a session fills. Staff can
  review and promote a waitlisted member after a seat opens.
- Critical and high Launch Control findings can be tracked as tasks. Closing a
  task leaves the finding visible while its underlying condition persists.
- WhatsApp review uses the selected session roster and existing messaging
  consent. An uncertain send stays in the outbox for review with its deduplication
  key intact.
- The administration screens display configurations and roles from the existing
  backend. Editing programme rules, provisioning accounts, and enabling Fitness
  depend on the approved configuration and permission model.

---

## What is built

| Area | State |
|---|---|
| Registration — self + assisted, consent, availability | ✅ |
| Event scheduling — CB modules and community events | ✅ |
| Tier tracking — CB1–CB7, deployable gate, Disciple status | ✅ |
| Qualification rule engine with human approval + audited overrides | ✅ |
| Launch Control — derives the capacity gap | ✅ |
| Asset registry + 12-point Site Ready Gate | ✅ structure only |
| WhatsApp invite / acknowledgment | ✅ offline seam + live Twilio transport + WAHA stop-gap |
| Rostering, partners, programmes, equipment, incidents, impact | ⬜ modelled or deferred |

### The chain that works end to end

`register → enrol → attend → complete → approve → deployable → next module`

Verified against a live server: attendance alone leaves someone
`deployable=false` with four pending approvals; only after a human approves all
four does the tier flip to *Deployable Community Barista* with `next: CB5`.

---

## Decisions worth knowing

**Launch Control derives, it does not restate.** The 480-seat gap is computed
from the locked calendar rules, not typed in:

```
72 slots × 10 seats = 720 learner-seats available
300 people × 4 modules = 1,200 required
→ short 480; ceiling of 180 people completing CB1–CB4      [RED]
```

The generator independently reproduces the handoff's own 68 + 4 = 72 count.
Change a rule — parallel classes, another venue, Sundays — and the verdict
moves on its own. `calendar_capacity(seats_per_slot=20)` clears the target;
there is a test proving it. Nothing assumes which fix CU will choose (`22.1`).

**The brand's primary colour cannot carry text.** Harmony Green `#3CBFB8` is
2.25:1 on white — it fails WCAG AA for any text size, while `18` and slide 25
both demand high contrast for older users. The brand deck already solves this
quietly, using `#0E6E68` wherever teal carries type. So `#3CBFB8` is retained
as an identity fill only, and `#0E6E68` (6.09:1) is the interactive teal. Same
for RAG chips: the deck's `#2BB673` / `#F4BF4F` fail on white, so status uses
darkened equivalents on pale tints. Every pair in `index.css` was measured.

| Token | Hex | On white |
|---|---|---|
| `cu-teal` (fill only, never text) | `#3CBFB8` | 2.25:1 |
| `cu-teal-ink` (links, buttons) | `#0E6E68` | 6.09:1 |
| `cu-orange-ink` (primary action) | `#A83C17` | 6.32:1 |
| `cu-green` / `cu-amber` / `cu-red` | `#17804F` / `#845C00` / `#C62828` | 4.96 / 5.98 / 5.62 |

**Codes drive logic; titles are display only.** `4.3` says the public naming
ladder (Brew Kaki, Café Maestro…) is unconfirmed. Permissions key off `CB5`,
never off a label. `Module.display_title` exists and is deliberately empty.

**No invented sites.** `2.2` says the authoritative 17-asset register does not
exist. The seed creates 17 clearly-marked placeholders and prints the six
candidate Kopi Corner locations for a human to assign. Readiness is 12 separate
booleans, not a score — `2.3` rejects a black-box number, so the UI shows
*which* gates are open.

**The machine never awards a qualification.** Attendance records a completion
as `pending_approval`. An override is refused without a written reason and
writes an `AuditEvent` naming the approver (`11.3`, `17.2`).

**No health data.** `11.2` is explicit: focusing on robust seniors is not a
reason to store a frailty label. There is no such field.

---

## WhatsApp

Four transports, **one message shape**. `app/whatsapp/templates.py` renders
the Meta Cloud API body, and that is what every provider receives and what
`outbound_messages.payload` stores, whichever transport is live:

| `CU_WHATSAPP_PROVIDER` | Transport | Notes |
|---|---|---|
| `fake` (default) | none | Renders the real body, no network. Mounts `/api/dev`. |
| `cloud` | Meta WhatsApp Cloud API | Posts the body verbatim. |
| `twilio` | Twilio WhatsApp | Translates the body to `ContentSid` + `ContentVariables`. |
| `waha` | Self-hosted WAHA, linked device | Stop-gap. The invite becomes a poll. See below. |

Keeping one canonical shape in the database means switching provider does not
split `payload` into two dialects that every later reader has to branch on,
and it keeps the fake provider representative of both. An unrecognised
provider value is **rejected at startup** — a silent fallback to `fake` in
production discards every invite with no error anywhere.

Offline, the whole round trip is still exercisable with no account at all:

```bash
curl -X POST localhost:8010/api/dev/simulate-reply \
     -H 'Content-Type: application/json' \
     -d '{"phone":"91234567","response":"yes"}'
```

That signs a Meta-shaped envelope and pushes it through the *same*
`webhook_handler.handle_payload` the live routes use. The dev endpoints
disappear automatically once a real provider is configured.

### Twilio

Set `CU_WHATSAPP_PROVIDER=twilio` plus the `CU_TWILIO_*` values in
`.env.example`, and point Twilio at:

| Twilio console field | URL |
|---|---|
| *When a message comes in* | `POST /api/whatsapp/twilio/webhook` |
| *Status callback* (optional) | `POST /api/whatsapp/twilio/status` |

Templates are managed from the repo, not the console:

```bash
python scripts/twilio_setup.py --status     # what exists, and its approval
python scripts/twilio_setup.py --create     # create + submit for approval
python scripts/twilio_setup.py --recreate   # after a rejection
```

Four things about this integration are load-bearing:

- **The ContentSid is looked up by name, not pinned.** A rejected WhatsApp
  template cannot be edited, only replaced, and the replacement gets a *new*
  ContentSid. Pinning it means every approval iteration is a config change in
  three places, and a stale pin fails at send time with a 404 that reads like
  a credentials problem. `CU_TWILIO_CONTENT_SID_EVENT_INVITE` still pins it
  when that is wanted.
- **Signature validation is keyed on the auth token**, never the API key
  secret — even though sends prefer the API key pair, which can be revoked on
  its own.
- **The signature covers the URL Twilio called.** Render terminates TLS, so a
  URL rebuilt from the request arrives as `http://` and never matches, which
  surfaces as a 401 that looks like bad credentials. Set
  `CU_TWILIO_WEBHOOK_URL` to the exact registered URL.
- **Quick-reply button ids must equal `ACK_PAYLOADS`** (`ack_yes`, `ack_no`,
  `ack_maybe`). `scripts/twilio_setup.py` imports them rather than retyping
  them; a mismatch arrives as an unrecognised payload and the acknowledgment
  is silently dropped.

The Twilio **sandbox** sender (`whatsapp:+14155238886`) needs each recipient
to send its join code first, and business-initiated templates need an approved
WhatsApp sender. Inside the 24-hour session window a quick-reply template
sends without approval, which is what makes the sandbox testable today.

### WAHA (stop-gap until Meta verification clears)

[WAHA](https://waha.devlike.pro) is a self-hosted container that logs in to an
**ordinary WhatsApp number as a linked device**, the same way WhatsApp Web
does. The phone keeps working normally, so staff can still chat from it. It
needs no Meta or Twilio account, which is the whole point: it runs while
business verification is pending.

Non-Business accounts cannot send quick-reply buttons, so the `cu_event_invite`
body is sent as a **single-choice poll** whose options are the button labels
(`Yes, I'll come` / `Can't make it` / `Maybe`). A vote arrives on
`POST /api/whatsapp/waha/webhook` and is rewritten into the same `ack_*` button
reply the Meta handler records, so acknowledgments, change-of-mind and
dedupe behave identically. Changing a vote updates the answer; retracting one
leaves it alone.

Setup on Render (`render.yaml` defines the `cu-os-waha` service and wires its
URL, API key and HMAC key into the app):

1. Deploy the blueprint, then set `WHATSAPP_HOOK_URL` on `cu-os-waha` to
   `https://<app>/api/whatsapp/waha/webhook`.
2. Open `https://cu-os-waha.onrender.com/dashboard` (user `admin`, password
   in `WAHA_DASHBOARD_PASSWORD`) and scan the QR code from the phone:
   *WhatsApp → Linked devices → Link a device*.
3. Set `CU_WHATSAPP_PROVIDER=waha` on `cu-os-api`.

Load-bearing details:

- **This is against WhatsApp's terms and the number can be banned**, with no
  appeal. Bulk messages to people who have never messaged the number are
  what triggers it. Keep `CU_WAHA_SEND_INTERVAL_SECONDS` (default 3) and ask
  registrants to message the number first. Switch to `cloud` the day Meta
  approves.
- **The operator's own messages and votes are dropped** (`fromMe`), or a tap
  on the phone would acknowledge on a member's behalf.
- **Chat from unregistered numbers is never stored.** The number is also a
  personal phone.
- **The webhook refuses (503) until `CU_WAHA_WEBHOOK_HMAC_KEY` is set.** WAHA
  signs the raw body with HMAC-SHA512 in `X-Webhook-Hmac`.
- **`provider_message_id` is the bare WhatsApp key id**, not WAHA's
  `true_<chat>_<id>`: a vote can name the poll's chat as an `@lid` privacy id
  rather than the `@c.us` number it was sent to. An `@lid` voter is resolved
  through that poll's outbound row, then WAHA's LID lookup.
- **Keep the phone online.** Linked devices are logged out if the phone has
  not connected for about 14 days.

### Meta

Set `CU_WHATSAPP_PROVIDER=cloud` plus the four `CU_WHATSAPP_*` credentials and
point Meta at `POST /api/whatsapp/webhook`. Submit `cu_event_invite` as a
**UTILITY** template with three quick-reply buttons (`ack_yes`, `ack_no`,
`ack_maybe`) and four body variables: name, event title, when, venue.

### Constraints that exist because of specific past bugs

- `outbound_messages.dedupe_key` is UNIQUE — that is what stops a double send.
  Cancelling **mangles** the key, or the cancelled row blocks that message
  forever.
- `inbound_messages.provider_message_id` is UNIQUE — both Meta and Twilio
  redeliver on any non-2xx, so both webhooks always return 200 on a
  well-formed body.
- The acknowledgment guard rejects only **strictly older** timestamps. Meta
  timestamps are whole seconds, so two taps inside one second share a
  timestamp; requiring strictly-greater would discard a real change of mind.
  Duplicates are already handled by the UNIQUE above, so this is safe.

Meta signature verification hashes the **raw request bytes** — re-serialising
the parsed JSON produces different bytes and never matches. Twilio signs
something else entirely (URL + sorted form fields, HMAC-SHA1); the two live in
`webhook_handler.py` and `twilio_webhook.py` respectively.

---

## Layout

```
backend/
  app/
    models/        base.py has UtcDateTime + the naming convention
    services/      calendar · qualification · launch_control · audit
    whatsapp/      provider (fake|cloud|twilio|waha) · templates · outbox
                   webhook_handler (Meta) · twilio_webhook · twilio_content · waha_webhook
    api/           auth · public · people · academy · assets · launch · whatsapp · dev
  alembic/         render_as_batch + render_item hook for UtcDateTime
  tests/           146 tests
  seed.py
frontend/
  src/index.css    design tokens, every contrast ratio measured
  src/components/  ui.tsx — status colour lives here and nowhere else
  src/pages/       CommandCentre · People · Events · Register · Login
```

### Two things that will bite if changed carelessly

- **All datetimes go through `UtcDateTime`** (`app/models/base.py`). SQLite
  drops `tzinfo`; a plain `DateTime(timezone=True)` returns naive values and
  the first comparison against an aware `now()` raises `TypeError` at query
  time, far from the code that stored it. Naive input is rejected at the API
  boundary too.
- **`PRAGMA foreign_keys=ON` is set per connection** (`app/db.py`). SQLite
  defaults it off, and without it every `ON DELETE` in the schema is
  decorative.

---

## Open questions the build deliberately did not answer

These are `[TO CONFIRM]` in the handoff. The system tolerates them being open;
none is silently invented.

1. **How the 480-seat gap gets closed.** Parallel classes, more venues, extra
   Saturdays, train-the-trainer — the model supports any of them, and picks
   none.
2. **The real 17 assets** — site, address, zone, precinct, owner, readiness,
   launch order.
3. **Public identity titles** — the naming ladder.
4. **CB5–CB7 selection rules** — who nominates, what Disciple contribution is
   required, assessment, renewal.
5. **Volunteer workload** — is one session a week a preference, a default, or a
   hard cap?
6. **Data custodian** — who is the legal controller.
7. **Donations** — deliberately absent. `3.1` locks free, donation-supported,
   **no sales**, and a beverage is never conditional on a donation.

---

## Not yet built

Rostering (`Shift` / `DeploymentAssignment` are modelled but have no UI or
assignment engine), partner registry, hybrid programmes and Community
Stewards, equipment, incidents, and the impact/learning report. The generic
pathway engine is in place — `Pathway` and `Module` are configurable, so Sound
Stewards or Digital Buddies need seed rows, not new tables.
