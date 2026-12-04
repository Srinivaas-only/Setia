# Extraction accuracy (B33)

Provider: `mock` · Fixtures: 5 · Date: 2026-12-04

## Per-field accuracy

| Field | Accuracy |
|---|---|
| show_dates | 100% (4/4) |
| pax | 100% (4/4) |
| venue | 100% (1/1) |
| item_ref | 100% (20/20) |
| quantity | 100% (7/7) |
| intent | 100% (1/1) |

## By language mix

| Mix | Field checks |
|---|---|
| mixed | 100% (18/18) |
| ms | 100% (19/19) |

## Real vs synthetic

| Origin | Field checks |
|---|---|
| synthetic | 100% (37/37) |

## Per-fixture

| Fixture | Origin | Mix | Result | Failed |
|---|---|---|---|---|
| synthetic-01.json | synthetic | mixed | ✓ | — |
| synthetic-02.json | synthetic | ms | ✓ | — |
| synthetic-03.json | synthetic | mixed | ✓ | — |
| synthetic-04.json | synthetic | ms | ✓ | — |
| synthetic-05.json | synthetic | ms | ✓ | — |
