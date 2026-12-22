# Marola leaves Google Analytics 4

A repeatable rehearsal of a whole move: an agent that has never seen Vane moves an invented company from Google Analytics 4 in one sitting, then works five days here. Everything is synthetic. It runs against the built Worker, its local database and the real agent door.

```sh
rer build
node --test tests/ga4-move/ga4-move.journey.mjs
GA4_MOVE_FULL=1 GA4_MOVE_TRACE=/tmp/move.jsonl node --test tests/ga4-move/ga4-move.journey.mjs
```

The first takes about a minute and a half and starts the breakdowns later. The second brings every row and takes about three minutes. The trace holds every call, answer, question and person's step, then a summary. This journey is run by hand and is not part of the test suite.

| File | What it holds |
| --- | --- |
| `company.mjs` | The company and what Google recorded for any day of three years |
| `exports.mjs` | The seven files its people hand over. Call `everything()` to write them out |
| `live.mjs` | The visitors both products see from 2 to 13 November 2026, and how each counts them |
| `move.mjs` | The sitting on moving day |
| `week.mjs` | Monday to Friday of the week after |
| `log.mjs` | The count of calls, refusals, questions and people's steps |

## The company

Marola runs kayak tours from Lagos, Portugal, and a small shop with dry bags, shirts and gift cards. Eleven people work there in August and four in winter.

- **Teresa Vaz** owns it. Teresa reads one Monday report on a phone at eight, before the first tour, and looks at one thing: last week against the same week last year.
- **Duarte Pinto** runs the office. Duarte pastes a year of Google Sheets under the year before, plans the December rota from last December's gift cards, and sends the newsletter.
- **Inês Mourato** looks after the website two days a month.
- **Farol Digital** is the outside agency, with Kofi Brandt on the account. It runs the ads and reads one Google dashboard.

Habits nobody wrote down:

- Three people tagged the same summer sale `summer_sale`, `Summer-Sale` and `summersale`. Everyone adds the three up by head.
- One newsletter carried a guest's address in its campaign tag. It still sits in the reports.
- The property counts days in Los Angeles, because nobody changed the default. Bookings after midnight there fall on another day than in Lagos.
- `whatsapp_click` is a key event whose button left the site in March 2026. Its tag is paused and named "do not delete".
- The property is called "Marola - site novo". There was an older one.

Work open on the morning of Monday 2 November 2026:

- A price test on the caves tour, 45 against 52 euros, runs until 30 November.
- The gift-card newsletter goes out on Wednesday the 11th, half tagged by Duarte and half by the agency.
- The Monday report must arrive once, not twice.

## The files

| File | What is wrong with it |
| --- | --- |
| `daily.csv` | Three years in one sheet, a second heading row in the middle, New Year's Day 2025 twice, the old `conversions` column beside `keyEvents` |
| `canais-por-dia.csv` | Out of Explore in an account set to Portuguese, with a totals row |
| `campaigns.csv` | Three spellings and the guest's address |
| `key-events-by-day.csv` | No row on a day without a key event |
| `Traffic_acquisition.csv` | A phone download with totals for a month and no days |
| `Pages_and_screens.csv` | 60,000 page addresses with tracking queries, over 2 MB, no days |
| `GTM-MAROLA0_workspace.json` | The Tag Manager container, one tag paused |

The formats follow Google's pages as read on 2026-12-22:

- [Reports Builder for Sheets](https://developers.google.com/analytics/devguides/reporting/data/v1/sheets-addon/usage) (dated 2026-12-10) and [dimension and metric names, with dates as YYYYMMDD](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema) (2026-12-10)
- [Columns of the standard reports](https://developers.google.com/analytics/devguides/reporting/data/v1/predefined-reports) (2026-12-16) and [downloading them](https://support.google.com/analytics/answer/9317657) (no date shown)
- [Explorations](https://support.google.com/analytics/answer/7579450) and [how far back they reach](https://support.google.com/analytics/answer/7667196) (no date shown)
- [Tag Manager container export](https://support.google.com/tagmanager/answer/6106997) (no date shown)

Google does not document the comment lines above a CSV, its blank lines, where a totals row sits, or its translated headings. Those are assumed. If you have a real export, compare it with these first.

## Who does what

The agent uses only the tools and the public guide. The journey plays a person where the step is truly theirs and records who and why: Teresa grants access, sets retention, subscribes to the report, shares a link and turns off Google's mail. The agency publishes the tags. The visitors are visitors. How often Google and Vane see each of them follows each product's own rules in `live.mjs`: 14 in 100 people decline Google's tag.
