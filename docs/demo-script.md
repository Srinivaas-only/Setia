# Demo script — synthetic company

Everything in the `tsl-demo` workspace is invented. Label it **"Demo data"** on screen.
It is flagged as seed data, so it never shows up as real usage on `/bukti`.

## Set up
```
npx tsx --env-file=.env.local scripts/tsl-demo/seed.ts --db --owner <your login email>
```
Re-run it any time to reset. Dates assume the demo is filmed around 5–8 December 2026.

## Scenes (Telegram, about 2 minutes)

| # | You do | Setia shows | Pain it answers |
|---|---|---|---|
| 1 | `/gear 19 dec` | Line array fully booked, who to call first | "bro, got this for these days?" |
| 2 | Send voice note A | Itemised quote, 50/30/20 plan, gear clashes with shortfalls, LightWave first | double booking |
| 3 | Tap Approve | Reply text and PDF; date on hold | date locks only on deposit |
| 4 | Reply to the PDF: `/paid` | Deposit recorded, date locked | forgotten bookings |
| 5 | Reply with voice note B | Setup day added: before/after, balance after deposit | change orders |
| 6 | `/out` | What is out today and when it is due back | where is my gear |
| 7 | `/money` | Last 7 days and six-week forecast | the numbers the boss wants |
| 8 | `/supplier lighting` | Call order, in-house partner first | sourcing |

**Voice note A**
> Eh bro, client from an insurance company wants dinner at MITEC on 19 December 2026, around 1500 pax. Dia nak sound besar line array, 6 moving head spot, 4 wireless mic tangan, and one LED backdrop 6m by 3.5m. Berapa?

**Voice note B** (reply to the PDF)
> Bro client add 2 more wireless mic tangan, and add one setup day on 18 December.

**"It asks instead of guessing"** (spare scene)
> Annual dinner at Sunway Pyramid Convention on 20 January 2027, 500 pax. Client wants a big LED screen behind the stage and dinner sound.

More lines: `data/tsl-synthetic/voice_notes.json`.
Rehearse them against the real AI (cleans up after itself):
```
npx tsx --env-file=.env.local scripts/tsl-demo/rehearse.ts
```

## Rehearsal notes
- These lines were rehearsed as **typed text**. Say them aloud on your phone before filming; speech recognition can mishear venue and gear names.
- The AI can occasionally add one extra question. Answer it with the buttons.
- Tap **Skip / Not something we offer** for things the company does not stock.

## Data files (`data/tsl-synthetic/`)
rate_card, package_tiers, equipment, suppliers, staff, venues, events (54, Oct 2026 – Jan 2027),
costing_lines, equipment_bookings, sub_rentals, payments (50/30/20), crew_assignments, expenses
(meals, per diem, petrol), damage_repairs, voice_notes.

Crew assignments, expenses and damage records are data files only; the app does not use them yet.
