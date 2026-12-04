# Setia: Product Requirements Document

| | |
|---|---|
| **Product** | Setia, a backstage secretary for service SMEs |
| **Version** | PRD v1.1 (4 Dec 2026; reconciled with RESEARCH.md and TECH_SPEC v1.1) |
| **Source of truth** | `Setia.md` (Foundational Idea v2) and `STACK.md` (fixed technical decisions). If this PRD conflicts with either, they win. |
| **Hackathon** | ILMUcode: Jom Bina (YTL AI Labs) |
| **Judging** | 40% working product · 30% a real user used it · 20% creativity · 10% demo video (≤ 2:00) |
| **Deadline** | Team target **10:30am MYT, 8 Dec 2026**. Hard deadline 11:59am MYT, 8 Dec 2026. |
| **First real user** | Team Sound & Light (TSL), live event production |

> **Data caveat.** All TSL gear, rates, rules, quantities and scenarios in this document (e.g. "16 moving lights", "RM45,000 package", "rehearsal days at 50% equipment rate", "6m × 3.5m P4.8 LED") are **illustrative**. They are placeholders until the Day 1 TSL interview and must be replaced with TSL's real rate card, inventory and rules. No requirement may depend on an illustrative figure being true.

---

## 1. Overview

### 1.1 Problem
Malaysian service SMEs run on WhatsApp and Excel. Clients send messy voice notes in BM, English or rojak, often from noisy venues. The owner or a junior coordinator has to turn each one into a priced quote by hand. For a live-event company, a quote is also an engineering blueprint, a logistics schedule and a financial contract, so mistakes cost real money on show day. The pain points we expect, to be validated with TSL on Day 1:

1. **Show-site Manglish to engineering specs.** Numbers get misheard and vague phrases ("big LED screen") get quoted wrongly.
2. **Finite inventory.** Gear is owned in fixed quantities. When a date moves, someone has to check clashes by hand against a whiteboard or spreadsheet.
3. **Change-order chaos.** Each revision means recalculating discounts, crew, SST, deposit and balance by hand.
4. **Scattered approvals.** After a show, nobody can quickly prove what the client approved, or when.

### 1.2 Solution
The owner forwards a client's voice note to Setia over Telegram or the web app. Setia transcribes it with the ILMU speech model and extracts a structured job with the ILMU LLM. Plain, unit-tested TypeScript then prices the job using the owner's own rate card and checks inventory and bookings. Where something is unclear, Setia asks **one** tappable question. The owner approves with one tap and receives a ready-to-send reply plus a PDF and quote link, all branded as the owner's business. Each later change is another voice note, which Setia turns into a full re-price with a red/green diff. Every version is linked to its transcript and approval time.

### 1.3 One-liner
Forward a client's voice note; get back a priced, itemised quote in under a minute, priced by your own rules, and approved by you.

### 1.4 Tagline
*Anda urus show, Setia urus kertas.* (You run the show. Setia runs the paperwork.)

### 1.5 Positioning
- **The anti-chatbot.** Setia **never talks to clients**. It drafts and the human approves and sends. It never impersonates the owner and never messages a client by itself.
- **The owner stays the face.** Everything a client sees (reply text, PDF, quote page) is branded as the owner's business, never as Setia.
- **The AI understands; the code calculates.** ILMU handles transcription, extraction, the clarifying question and the reply draft. Pricing, SST, deposit, balance, clashes and diffs are deterministic code.
- **Built for how Malaysians speak.** Manglish, BM-English rojak and show-site slang, which is where we expect a Malaysia-built model like ILMU to have an edge.
- **Gap in the market.** From our scan of public product pages (VoiceQuote, Kvota, Wati, respond.io, SleekFlow, Curate, dapor), we found no tool that combines all of these: client voice in, owner's-rules pricing, change-order re-pricing, capacity checks, and the owner as the face.

### 1.6 One engine, any business
The pipeline is the same for every business: **listen → understand → price → check capacity → diff changes → log approvals**. Each business loads its own **setup**: rate card, capacity/inventory, rules (SST, deposit, discounts, surcharges) and "shopping list" (gear and crew, ingredients, materials). Each company gets its own private workspace. TSL is the first real user and our proof. Demo AV Co and Demo Dapur (a caterer) show in the sandbox that the same engine prices a concert and a kenduri.

---

## 2. Goals and Non-Goals

### 2.1 Hackathon goals mapped to the rubric

| Rubric (weight) | Goal | Evidence |
|---|---|---|
| Working product (40%) | The golden path (voice note → quote → question → approve → change-order diff → clash alert) works end to end on the live URL, in the TSL workspace and both demo workspaces. | Live URL, Playwright smoke tests in CI, engine unit tests at 100% coverage |
| Real user (30%) | TSL handles **≥ 5 real enquiries and ≥ 2 real change orders** in Setia by 6 Dec. | `/bukti` real-only metrics, TSL screen recording, testimonial, written consent |
| Creativity (20%) | Anti-chatbot positioning, brain view, "git diff for a show", one engine across verticals via the company switcher | Sandbox `/cuba`, demo video |
| Demo (10%) | ≤ 2:00 video, English subtitles, every scene labelled "Real TSL usage" or "Demo data" | Unlisted video, tested while logged out |

### 2.2 Product goals
- G1: Cut median time from voice note to approved quote well below TSL's baseline, measured and not assumed.
- G2: Zero arithmetic errors in pricing, SST, deposit and balance (deterministic engine).
- G3: Never invent gear or items absent from the workspace's inventory and rate card.
- G4: Any judge can see the product work for two different businesses within 60 seconds, without logging in.

### 2.3 Non-goals (explicitly out of scope)
- **WhatsApp Business API** integration (approval delays). Telegram and the web are the only channels.
- **Payment gateway** or any money movement. Quotes say "payment details sent separately".
- **Client-facing chat.** Setia never messages, replies to or converses with a client.
- **Voice-cloned replies** or any output that impersonates the owner.
- Collecting IC numbers, client phone numbers or bank details.
- Full accounting, invoicing ledgers, e-invoicing (LHDN) or SST filing.
- Native mobile apps (responsive web and Telegram only).
- Automatic sub-rental ordering from suppliers. Setia drafts the request and a human sends it.

---

## 3. Users and Personas

### 3.1 Owner / Project Manager at TSL (primary)
Runs sales and operations. Gets enquiries as WhatsApp voice notes from agencies and promoters, often while on site. Knows the rate card by heart but has no time. Values accuracy, speed and keeping client relationships personal.
- **JTBD:** "When a client sends a messy voice note, I want a correct, branded quote I can send in a minute, so I win the job without sitting at a laptop."
- **JTBD:** "When a client changes the job three days out, I want the new balance due and gear list instantly, so I don't under-charge or over-commit gear."
- **JTBD:** "When a client disputes a charge, I want proof of what they approved and when."

### 3.2 Junior coordinator
Prepares quotes and checks the gear whiteboard. Can mishear numbers or forget technical details (e.g. wireless frequency coordination, LED pixel pitch).
- **JTBD:** "When I'm unsure what the client meant, I want the system to ask the right question instead of me guessing."
- **JTBD:** "When a date moves, I want to know immediately whether we have enough gear."

*Role note:* for the hackathon, every TSL member is given the `owner` role, so all members have the same permissions (the schema also has `manager`/`viewer`, unused). Coordinator-drafts/owner-approves roles are P2.

### 3.3 The client (indirect)
An agency, promoter or individual (e.g. a kenduri host). **Never interacts with Setia.** Sees only the owner's branded reply text, PDF and (P1) the branded quote page.
- **JTBD:** "I want a clear, itemised quote I can open on my phone and accept."

### 3.4 Hackathon judge (sandbox user)
Evaluates dozens of submissions with limited time. Uses `/cuba` without logging in.
- **JTBD:** "I want to verify, in under 60 seconds, that this really works, works for more than one business, and has a real user."

### 3.5 Future verticals (e.g. caterer)
Same engine, different setup: price per pax per menu, capacity of e.g. 600 pax per Saturday, deposit %, peak-season surcharge. Represented now by **Demo Dapur**. A second real user is a stretch goal.
- **JTBD:** "I want to load my existing price list and start quoting without any coding."

---

## 4. User Journeys

### J1. First-time onboarding of a business (P1 path; P0 fallback is a seeded setup)
1. Owner signs in with an email magic link and creates a workspace (business name, logo, brand colour).
2. Owner uploads a file or photographs the existing price list and inventory.
3. Setia extracts candidate items (name, unit, rate, quantity owned, category) and candidate rules (SST rate, deposit %, multi-day or rehearsal rules) into an editable table. Every value is marked "needs confirmation".
4. Owner edits or confirms each row. Nothing goes into the live rate card until it is confirmed.
5. Owner confirms. Setia saves the rate card and inventory as version 1 and shows a test-quote button.
*Fallback (P0):* the team enters TSL's rate card and inventory through a seed script or admin form after the interview.

### J2. New enquiry via Telegram
1. Owner links Telegram to their workspace once (a one-time code from the web console).
2. Owner forwards the client's voice note to the Setia bot.
3. Bot replies "Diterima / Received" within 3 s.
4. Setia transcribes the note (ILMU speech), deletes the audio, extracts the job (ILMU LLM, Zod-validated), prices it in the engine and checks capacity.
5. Bot sends a draft summary: event, date, venue, pax, line items with reasons, subtotal, SST, total, deposit, warnings. It includes **Approve**, **Edit** and **Open in web** buttons.
6. The web console shows the same draft in the brain view: waveform → transcript with language highlights → spec chips → line items printing like a receipt.

### J3. Clarifying question ("Tak pasti")
1. Extraction marks a field ambiguous (e.g. "big LED screen" with no size).
2. Setia sends **one** question with 2–4 tappable options taken only from the workspace inventory (e.g. "Standard 6m × 3.5m P4.8 backdrop" / "Widescreen setup" / "Other…").
3. Owner taps an option. Setia re-prices and shows the updated draft. Approval stays disabled until every blocking question is answered.

### J4. Approval and send
1. Owner taps **Approve**.
2. Setia saves quote v1 as immutable, timestamped with the approver.
3. Setia returns (a) reply text in the client's language, signed as the business, (b) a PDF branded as the business, and (P1) (c) a quote-page link.
4. Owner copies the text and attaches the PDF in WhatsApp **themselves**. Setia sends nothing to the client.

### J5. Change order with diff
1. Owner forwards a new note: "Cancel the 4 follow-spots, add 2 rehearsal days, 3-ton lorry on standby." The owner picks the job from a list, or Setia suggests the most likely open job and asks to confirm.
2. Setia extracts the change operations (remove, add, modify, move date) and applies them to the latest approved version.
3. The engine re-prices: lines, rehearsal rule, SST, total, deposit already paid, new **Balance Due Before Load-Out**, gear list and crew.
4. Setia shows a red/green diff by section. Owner taps **Approve v2**, and a new PDF and reply are generated.

### J6. Date move with clash and sub-rental
1. Note: "Client moved it to Saturday."
2. Engine checks the new date range against all other confirmed bookings in the workspace.
3. Shortfall found: "This job needs 12 moving lights; 12 of 16 are booked at [other job] on Saturday, so only 4 are free. Shortfall: 8."
4. Owner chooses **Approve + draft sub-rental for 8** or **Cancel change**. The sub-rental draft is text for the owner to send to a supplier.

### J7. Dispute lookup in the audit trail (P1)
1. Client claims "I never approved the extra generator."
2. Owner opens the job's **Audit trail**: v1 → v2 → v3. Each version shows the source transcript, the diff from the previous version, and the approval timestamp and approver.
3. Owner searches "generator" and finds the version that added it, the transcript sentence that caused it, and the approval time. This takes under 30 s.

### J8. Judge uses `/cuba` with the company switcher
1. Judge opens `/cuba` (no login). Default workspace is Demo AV Co.
2. Judge taps a sample voice note (Manglish promoter, BM agency, vague "big LED", change order). The brain view plays from cache in under 15 s.
3. Judge answers the "Tak pasti" question, approves, and sees the PDF.
4. Judge switches the company to **Demo Dapur** and taps the kenduri sample. The same engine prices per pax and menu.
5. Optionally, the judge records their own note. It is processed live (rate-limited) and the audio is never stored.

### J9. Viewing `/bukti`
1. Anyone opens `/bukti` (public, no login).
2. They see real TSL usage stats (anonymised), each with its definition and a last-updated time. Sandbox activity is shown in a separate, clearly labelled panel and never mixed in.

---

## 5. Functional Requirements

Priority: **P0** = must ship (Setia.md features 1–6). **P1** = ship if the golden path is solid (features 7–10). **P2** = stretch. Acceptance criteria use Given/When/Then.

### 5.1 Ingestion and channels

**FR-1 (P0) Telegram voice intake.** The bot accepts forwarded voice notes and audio files linked to a workspace. A WhatsApp voice note shared into Telegram usually arrives as an audio file or a document (`.opus`), not as a Telegram voice message, so all three (`voice`, `audio`, `document` with an `audio/*` type or audio file extension) are accepted. The webhook verifies Telegram's secret-token header, ignores repeated `update_id`s, acknowledges immediately and does transcription and pricing after the response (Next.js `after()`).
- Given a Telegram account linked to workspace W, when the owner forwards a voice note, then a job draft is created in W and the bot acknowledges within 3 s.
- Given a WhatsApp voice note forwarded as an `.opus` document, then it is processed exactly like a voice message.
- Given Telegram re-sends the same update, then no second job or run is created.
- Given a request without the correct secret header, then it is rejected (401) and nothing is processed.
- Given audio over 20 MB (Telegram's bot download limit), then the bot replies politely and processes nothing.
- Given an unlinked Telegram account, when it sends audio, then the bot replies with linking instructions and processes nothing.

**FR-2 (P0) Web intake.** The owner console accepts audio upload, in-browser recording and pasted text.
- Given a signed-in owner, when they paste a text enquiry, then the pipeline runs without the speech step.

**FR-3 (P0) Audio retention.** Raw audio is deleted from storage immediately after a successful transcription. Sandbox audio is never written to storage.
- Given a transcribed note, when the transcript is saved, then the audio object no longer exists in Supabase Storage. A test asserts this.

### 5.2 Understanding (ILMU)

**FR-4 (P0) Transcription.** ILMU speech (`ilmu-asr-v4.2` at `https://api.ilmu.ai/v1/audio/transcriptions`, which accepts Telegram OGG/Opus and browser webm directly, so no conversion) transcribes BM, English and rojak. Extraction, questions and replies use `ilmu-mini-v3.3`; rate-card photos use `ilmu-vision-v1.3`. The provider sits behind `lib/ai/provider.ts` with an env-switchable fallback.
- Given the provider is unavailable, when a note arrives, then the configured fallback is used and the job is logged with the provider name.

**FR-5 (P0) Structured extraction.** The ILMU LLM extracts into a fixed, Zod-validated schema: client alias, event type, date(s), venue, pax, requested items (mapped to inventory SKUs or flagged unknown), crew, logistics, and per-field confidence.
- Given output that fails Zod validation, when parsing, then the system retries once and otherwise shows "Couldn't read this note. Please type the key details" with the transcript.
- Given a requested item not in the workspace inventory, when mapping, then it is **not** priced and appears as "Not in your inventory: <phrase>". Setia never invents gear.

**FR-6 (P0) Language highlights.** The transcript shows BM and English segments in different colours in the brain view.

### 5.3 Pricing engine (deterministic)

**FR-7 (P0) Rate-card pricing.** `lib/engine` prices every line from the workspace rate card: quantity × unit rate × days with the applicable rules (multi-day discount, rehearsal-day rule, crew rates, transport). All money is in integer sen.
- Given a fixed job and rate card, when priced twice, then the outputs are byte-identical.
- Given any line, then it shows a human-readable reason, e.g. "LED 6m × 3.5m P4.8 × 1 day @ rate tier B".

**FR-8 (P0) SST, deposit, balance.** The engine computes subtotal, SST, total, deposit, deposits paid, and **Balance Due Before Load-Out**. SST is configured per workspace as an **SST-registered yes/no** switch plus a **rate per line category**, because rates differ by service type: rental of equipment is 6% since 1 Jan 2026, most other taxable services (e.g. crew/labour) are 8%, and F&B is 6%. Many SMEs are below the registration threshold and charge no SST. All rates are data, editable in the rules form, and flagged "confirm with TSL / your accountant". Deposit is a % of either the pre-SST subtotal or the total (`deposit_basis`, per workspace).
- Given total T, a deposit already paid D and a new version, then balance = new total − D. A unit test covers this.
- Given a workspace that is not SST-registered, then no SST line appears and total = subtotal.
- Given demo rates (equipment 6%, crew and transport 8%) and the illustrative RM45,000 package (RM35,000 equipment, RM10,000 crew and transport), then SST = RM2,100 + RM800 = RM2,900, total = RM47,900, and the 50% deposit on the pre-SST subtotal = RM22,500.

**FR-9 (P0) Engine test coverage.** 100% line and branch coverage in `lib/engine`, enforced in CI.

### 5.4 Clarifying questions

**FR-10 (P0) "Tak pasti" question.** When a pricing-relevant field is ambiguous or below the confidence threshold, Setia asks exactly **one** question at a time, with 2–4 tappable options drawn from the inventory plus "Other".
- Given an ambiguous LED size, when the draft is produced, then Approve is disabled and one question is shown in both Telegram and web.
- Given the owner taps an option, then the job re-prices within 3 s and the question and answer are logged.
- Given several ambiguities, then they are asked one after another, most price-impacting first.

### 5.5 Approval and outputs

**FR-11 (P0) One-tap approval.** Approve creates an immutable quote version (vN) with approver and timestamp.
- Given an approved vN, when anyone attempts to edit it, then a new draft vN+1 is created and vN stays unchanged.

**FR-12 (P0) Reply draft.** The ILMU LLM drafts a short reply in the client's detected language, signed as the business. It never mentions Setia or AI, and its numbers are inserted from engine output, not generated.
- Given a reply draft, then every RM figure in it equals the engine's figure (checked by a string-match test).

**FR-13 (P0) Branded PDF.** `@react-pdf/renderer` generates a PDF with the workspace's name, logo and colours, line items, SST, total, deposit, balance, version number and "Payment details sent separately".
- Given any PDF, then it contains no IC number, phone number or bank account field, and no "Setia" branding except an optional tiny footer that the owner can toggle off.

**FR-14 (P0) No outbound client messaging.** No code path sends a message to a client.
- Given a code review or grep, then the only Telegram send targets are linked owner chat IDs.

### 5.6 Change orders

**FR-15 (P0) Change-order extraction.** A follow-up note is parsed into operations (add, remove, modify qty, modify days, move date, add logistics) against the latest approved version.
- Given "cancel the 4 follow-spots", then the operation is `remove_line` targeting the follow-spot line (TECH_SPEC §4.2), its operators disappear with it, and the diff shows both lines in red.

**FR-16 (P0) Diff view.** A red/green before/after covering line items, subtotal, SST, total, deposit paid, balance due, gear list and crew list, with net change in RM.
- Given v1 and v2, then the diff totals reconcile: v1 total + Σ(changes) = v2 total, to the sen.

### 5.7 Capacity and clashes

**FR-17 (P0) Inventory clash detection.** For each SKU on the job's date range, available = owned − Σ(quantities on other bookings overlapping those dates). Confirmed bookings cause a clash; tentative holds (approved but deposit not yet paid) are shown separately as "tentative conflict" so the owner can confirm or release them.
- Given 16 owned, 12 booked elsewhere on Saturday and 12 needed, then Setia shows "only 4 free, shortfall 8" and names the conflicting job by its internal alias.
- Given no shortfall, then no warning appears.

**FR-18 (P0) Sub-rental draft.** On shortfall, the owner can approve with a generated sub-rental request text (SKU, qty, dates, venue) for a supplier.
- Given a shortfall of 8, then the draft requests exactly 8 for the exact dates. The quote marks those units as sub-rented.

### 5.8 Brain view

**FR-19 (P0) Animated brain view.** Waveform → transcript with highlights → spec chips → receipt lines printing (Framer Motion). It is skippable and respects `prefers-reduced-motion`.

### 5.9 Sandbox `/cuba`

**FR-20 (P0) No-login sandbox.** `/cuba` works without auth, with a **company switcher** (Demo AV Co, Demo Dapur), each backed by its own workspace with RLS.
- Given a judge on Demo Dapur, then no Demo AV Co data or TSL data is ever visible or queryable.

**FR-21 (P0) Sample notes.** One-click samples: Manglish promoter, BM agency, vague "big LED" (triggers FR-10), change order (triggers FR-16), date move (triggers FR-17), kenduri enquiry (Demo Dapur). Results are cached.
- Given a cached sample, when tapped, then the full result renders in < 15 s.

**FR-22 (P0) Record-your-own.** A judge can record a note of up to 60 s, which is processed live and never stored. The rate limit is per visitor (see NFR-12). Sandbox state resets per session.

**FR-23 (P0) Sandbox labelling.** Every sandbox screen shows a "Demo data" badge, and sandbox events are tagged `source=judge_sandbox`.

### 5.10 Proof `/bukti`

**FR-24 (P0) Public real-usage page.** Shows the metrics in §7.1 for the TSL workspace only, anonymised, with definitions and last-updated time. Sandbox and team-test activity is excluded from real numbers and shown separately. Sources (set by server code, never by the request): `real_user`, `real_revoiced` (disclosed separately), `team_test`, `judge_sandbox`, `seed`.
- Given a sandbox quote is approved, then no TSL metric on `/bukti` changes.
- Given a quote created by a team member's test account in TSL (membership flagged as team), then it is tagged `source=team_test` and excluded.

### 5.11 P1 features

**FR-25 (P1) Teach Setia the rate card.** Upload a CSV or photograph a price list and inventory (photo read by `ilmu-vision-v1.3`, resized in the browser to stay under Vercel's 4.5 MB request limit; PDFs are not accepted, so photograph or screenshot the page); extract it to an editable table; save only on confirmation (J1).
- Given an extracted row, then it cannot be used in pricing until confirmed.

**FR-26 (P1) Audit trail.** Per job: transcript ↔ quote version ↔ approval time ↔ approver, plus clarifying Q&A, with search across a job's versions.
- Given a search term, then matching versions are highlighted with the transcript sentence that introduced the item.

**FR-27 (P1) Branded quote page.** A mobile-friendly, unguessable link branded as the business, showing the current approved version and an **Accept** button. Acceptance records a timestamp. No payment.
- Given a superseded version link, then the page shows "This quote has been updated" and links to the latest.

**FR-28 (P1) Margin guardrail.** If the workspace configures cost or minimum-margin data, warn when the margin is below threshold or a billable rule (e.g. crew overtime) is unapplied.
- Given margin < threshold, then a non-blocking warning shows the computed margin % and the reason.

### 5.12 P2 (stretch)
- **FR-29** Crew call sheet and load-out list from the approved quote.
- **FR-30** Lorry and transport plan.
- **FR-31** A second real user (e.g. a caterer) in their own workspace.
- **FR-32** Coordinator and owner roles (coordinator drafts, owner approves).

### 5.13 Workspace and setup

**FR-33 (P0) Multi-tenant workspaces.** Every row carries `workspace_id`, and Supabase RLS enforces isolation. Seeded: Demo AV Co, Demo Dapur. Real: TSL.

**FR-34 (P0) Workspace setup data.** Rate card items, inventory quantities, rules (SST, deposit %, multi-day, rehearsal, surcharges), branding, and bookings are stored per workspace, versioned, and editable through an admin form at minimum.

**FR-35 (P0) Data deletion.** The owner can delete a job (transcripts, versions, PDFs) or the whole workspace. Deletion is hard and completes within 24 h.

---

## 6. Non-Functional Requirements

### 6.1 Performance
- **NFR-1** Voice note (≤ 2 min audio) to draft on screen: **p50 < 30 s, p95 < 60 s**, in the TSL workspace.
- **NFR-2** Cached sandbox sample to full result: **< 15 s** (including animation). Live record-your-own: p95 < 60 s.
- **NFR-3** Re-price after a question answer or change edit: < 3 s. PDF generation: < 5 s.
- **NFR-4** Telegram acknowledgement: < 3 s.

### 6.2 Accuracy
- **NFR-5** Field-level extraction accuracy **≥ 90%** on the eval set (§7.3).
- **NFR-6** Pricing arithmetic errors: **0**. Guaranteed by the deterministic engine and unit tests. Any error found is P0.
- **NFR-7** Invented items: **0**. Every priced line maps to an existing SKU.

### 6.3 Availability
- **NFR-8** Live URL and `/cuba` up from submission through **14 Dec 2026** and through Finals if we reach the Top 10. Target ≥ 99% uptime, with an external uptime ping every 5 min. Supabase free projects pause after 7 days without activity, so a keep-warm job (GitHub Actions every 6 h + a daily Vercel cron, both touching the database) runs through judging.
- If ILMU is unavailable, cached samples still work, and the provider fallback (FR-4) keeps the live path working.

### 6.4 Usability
- **NFR-9** Mobile-first: all owner flows are usable at 360 px width. Tap targets ≥ 44 px.
- **NFR-10** UI in **BM and English** with a toggle. Client-facing outputs follow the workspace language setting or the detected client language.
- **NFR-11** Accessibility basics: WCAG AA contrast, keyboard-navigable web console, labelled controls, non-colour cues on diffs (+/− icons as well as red/green), reduced-motion support.

### 6.5 Privacy (PDPA)
- Written consent from TSL for recordings, screenshots and use of the business name before any real usage.
- Store **transcripts only**. Delete audio after transcription. Never store sandbox audio. Never commit real audio to GitHub.
- Anonymise clients as "Client A/B…" in stored data shown on `/bukti` and in the video.
- **No IC numbers, client phone numbers or bank details** anywhere. Setia never asks for an IC. The extraction schema has no fields for them, and a redaction pass strips phone-number and IC patterns from transcripts.
- Data deletion per FR-35. A privacy note on the site explains what is stored.

### 6.6 Security
- **NFR-13** RLS on every table. An automated test signs in as workspace A and asserts zero rows from B for every table.
- Supabase uses the new key names: `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`, browser, RLS applies) and `SUPABASE_SECRET_KEY` (`sb_secret_…`, server-only, bypasses RLS). No API keys in the repo (CI secret scan with gitleaks).
- The Telegram webhook is verified with a secret token. Quote-page links use unguessable IDs.

### 6.7 Cost and rate limits
- **NFR-12** Sandbox: max **5 live recordings per visitor per hour** (20 per day), a global daily cap and a global per-minute cap. Once a cap is reached, only the cached samples are offered, with a friendly message.
- ILMU allows **60 requests per minute per model**, shared by every key in our organisation. Setia keeps its own calls under 50 RPM, retries a 429 only when `x-ilmu-error-code` is `rate_limit.exceeded` (honouring `Retry-After`), and never retries `billing.token_quota_exhausted` (429) or `billing.no_allocation` (402).
- All sample notes are pre-computed and cached so judges cannot exhaust the ILMU quota.
- Log ILMU calls per workspace for cost tracking.

### 6.8 Engineering
- Next.js 15, TypeScript strict, Supabase, Vercel. Vitest unit tests, Playwright smoke tests and GitHub Actions CI, all green before each deploy. Small daily commits. All product code written 1–8 Dec.

---

## 7. Success Metrics

### 7.1 Product metrics on `/bukti` (TSL workspace, `source=real_user`; `real_revoiced` shown separately with a label)

| Metric | Definition | How measured |
|---|---|---|
| Quotes generated | Count of jobs with ≥ 1 draft created from a real enquiry | `quote.version_created` events with version 1 |
| Quotes approved | Count of quote versions with an approval | `approval.granted` events (`approvals.approved_at`) |
| Median time to approved quote | Median of (v1 approved_at − note received_at), shown next to the baseline | `inbound_messages.received_at` → `approvals.approved_at`, vs the baseline in §8 |
| Change orders handled | Count of applied change requests | `change.applied` events |
| Clarifying questions asked | Count of "Tak pasti" questions shown, with % answered | `question.asked` / `question.answered` events |
| Clashes / sub-rental alerts | Count of shortfall warnings, and sub-rental drafts generated | `capacity.clash_detected` / `subrental.drafted` events |
| Total RM quoted | Sum of latest approved totals per job | Engine output, in sen |
| Field-level extraction accuracy | Correct fields ÷ labelled fields, as marked by TSL | Per-field ✓/✗ widget on each draft |

Every metric shows its definition, its N, and a last-updated time. Metrics are never seeded. Sandbox numbers appear in a separate panel.

### 7.2 Hackathon success criteria
- Submitted by 10:30am MYT on 8 Dec, with every checklist item in Setia.md done.
- TSL usage: ≥ 5 real enquiries and ≥ 2 real change orders by 6 Dec, with a screen recording and testimonial.
- The live golden path passes the Playwright smoke test in all three workspaces on submission day.
- A judge completes J8 in ≤ 60 s (tested with 3 people outside the team).

### 7.3 Eval methodology
- **Eval set:** N ≥ 20 notes: 3–5 past TSL enquiries (consented or de-identified) plus TSL-re-voiced and team-recorded notes covering BM, English, rojak, noisy audio, vague phrases and change orders. Real enquiries are labelled separately from synthetic ones.
- **Labelling:** TSL marks the ground truth for each schema field (date, venue, pax, each item and quantity, crew, logistics). The team transcribes these labels into a fixture file.
- **Scoring:** field-level exact match (with normalised dates, numbers and SKUs). Reported in a README table, split by language mix and real vs synthetic. Ambiguities answered via "Tak pasti" count as correct only if Setia asked rather than guessed.
- **Pricing:** checked by unit tests, not by the eval. We assert expected totals for every fixture.

---

## 8. Real-User Validation Plan (TSL)

1. **Consent (Day 1, before anything else).** Explain the hackathon. Get written consent for recordings, screenshots, use of the business name and the testimonial. Agree client-data rules (transcripts only, anonymised, no IC, phone or bank details).
2. **Interview (Day 1).** Ask the eight questions in Setia.md: last enquiry walkthrough and time; revisions and worst case; how gear availability is checked; pricing rules for rehearsal, multi-day, overtime, transport and SST; deposit and balance tracking; disputes; rate card and inventory; 3–5 past enquiries.
3. **Baseline (Day 1–2).** Time TSL quoting 2 real enquiries their usual way. Record the time, revision count and any errors.
4. **Setup (Day 2).** Load TSL's real rate card, inventory, rules and branding (seed or FR-25). Replace every illustrative figure. TSL reviews 3 test quotes for correctness.
5. **Live usage (Day 2–6 Dec).** TSL forwards real enquiries via Telegram. Target **≥ 5 real enquiries and ≥ 2 real change orders by 6 Dec**. A daily check-in collects bugs and the ✓/✗ field labels.
6. **Evidence (6–7 Dec).** Screen recording of a real enquiry and a real change order, a short testimonial, and a `/bukti` snapshot.
7. **Fallback.** If real enquiries are scarce, TSL re-voices recent real enquiries with details removed. These are logged as `source=real_revoiced` and disclosed as such on `/bukti` and in the video.

---

## 9. Scope and Release Plan

| Day | Focus | Exit criteria |
|---|---|---|
| **Fri 4 Dec** | Repo, CI, Supabase schema + RLS, seeded demo workspaces, engine (pricing, SST, deposit, balance) with tests, AI provider interface; **TSL interview + consent + baseline (Day 1)** | Engine tests green; RLS isolation test green; deployed to Vercel; consent on file |
| **Sat 5 Dec** | TSL rate card, inventory and rules loaded (replacing illustrative figures); extraction + Zod; "Tak pasti"; approval + versions; PDF; Telegram intake | J2–J4 work end to end in the TSL workspace; TSL handles its first real enquiry |
| **Sun 6 Dec** | Change-order diff; clash + sub-rental; brain view; `/cuba` + switcher + cached samples; `/bukti`. TSL usage target deadline | ≥ 5 enquiries and ≥ 2 change orders; **feature freeze for P0 at 23:59** |
| **Mon 7 Dec** | P1 only if P0 is stable (audit trail, quote page, rate-card upload, margin); bug bash; eval run; record and edit video. **Video locked by end of day** | Video ≤ 2:00 with subtitles and labels; eval table in README |
| **Tue 8 Dec** | Bug fixes only (no features); final smoke tests; README, architecture diagram, checklist | **Submitted by 10:30am MYT** (hard deadline 11:59am) |

Rule: P1 work starts only when every P0 acceptance criterion passes on production. After the freeze, only bug fixes merge.

---

## 10. Risks, Open Questions, Assumptions

### 10.1 Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| ILMU speech quality or availability issues on noisy rojak audio | Core flow breaks | Provider interface with env fallback; text-paste path; cached samples |
| TSL can't give enough real enquiries by 6 Dec | 30% criterion weakened | Interview on Day 1 (4 Dec); Telegram makes forwarding effortless; disclosed re-voiced fallback |
| TSL pricing rules more complex than the schema | Wrong quotes | Interview Q4 first; rules as data plus code; TSL reviews 3 test quotes before going live |
| Extraction maps to wrong SKU | Silent mis-quote | Confidence threshold → "Tak pasti"; never invent; owner approval gate |
| Judges exhaust quota or hit cold starts | Sandbox looks broken | Cache, rate limits, uptime ping, warm-up |
| Privacy breach (third-party voices, PII) | Disqualification or harm | Transcripts only, redaction, consent, no PII fields, secret scan |
| Scope creep | Golden path unfinished | Strict P0/P1 gates; feature freeze 6 Dec |
| Cross-tenant leak | Trust and judging failure | RLS plus automated isolation tests |

### 10.2 Open questions for the TSL interview
1. What does a real enquiry look like (voice, text, both)? How long does quoting take today?
2. How many revisions does a typical job have?
3. Real rate card: day-rates, tiers, crew rates, OT rules, transport, rehearsal-day rule, multi-day discount?
4. Is TSL SST-registered? If so, which rate does their accountant apply to equipment rental (6% since 1 Jan 2026), crew/labour and technical services (8%?), and transport? Are any clients B2B-exempt?
5. Deposit % and when the balance is due (before load-out?).
6. Real inventory quantities, and how bookings are tracked today (whiteboard, Excel)?
7. Who approves quotes: owner only, or the PM too?
8. Preferred language for client replies, and branding assets (logo, colours, letterhead)?
9. Do they track cost or margin data, which FR-28 needs?
10. Which sub-rental suppliers and what message format?
11. Will they allow 3–5 past enquiries for the eval, and on what consent basis?

### 10.3 Assumptions
- TSL agrees to participate and gives written consent on Day 1 (4 Dec).
- ILMU API access (`ilmu-asr-v4.2`, `ilmu-mini-v3.3`, `ilmu-vision-v1.3` at `https://api.ilmu.ai/v1`, verified in RESEARCH.md) is available throughout build and judging, within the 60 RPM per-model limit.
- The owner forwards notes manually. Telegram forwarding is acceptable to TSL.
- One currency (RM). Event date ranges are whole days in MYT.
- All TSL figures in this PRD are illustrative until replaced after the interview.

---

## 11. Glossary

| Term | Meaning |
|---|---|
| **Pax** | Number of people or guests at an event; the basis for catering prices and system sizing |
| **Kenduri** | A Malay feast or gathering (e.g. wedding, thanksgiving), typically catered |
| **SST** | Malaysia's Sales and Service Tax. Configured per workspace (registered yes/no) and per line category (e.g. equipment rental 6%, services 8%, F&B 6%); always confirmed with the business's accountant |
| **Load-out** | Moving gear out of the warehouse to the venue (or back after the show). "Balance Due Before Load-Out" is the amount payable before gear leaves |
| **Sub-rental** | Renting gear from another supplier to cover an inventory shortfall |
| **Rate card** | A business's price list: unit rates, tiers and rules |
| **Rojak** | Mixed-language speech, typically BM and English switching mid-sentence |
| **Manglish** | Malaysian English, including local slang and particles |
| **Tak pasti** | "Not sure": Setia's single clarifying question with tappable answers |
| **Change order** | A client's change to an approved quote, which produces a new version |
| **Diff** | Red/green before/after comparison between two quote versions |
| **Brain view** | Animated visualisation of the pipeline from waveform to priced receipt |
| **Workspace** | A business's private, isolated tenant (rate card, bookings, quotes, audit trail) |
| **Rehearsal day** | A non-show day using gear and crew; priced by a workspace rule |
| **Pixel pitch (P4.8)** | Distance in mm between LED pixels; lower means sharper |
| **Follow-spot** | A manually operated spotlight that tracks a performer |
| **Crew call** | Crew roster with call times for a job |
| **MYT** | Malaysia Time (UTC+8) |
| **/cuba** | "Try": the public no-login sandbox |
| **/bukti** | "Proof": the public real-usage stats page |
| **PDPA** | Malaysia's Personal Data Protection Act 2010 |
