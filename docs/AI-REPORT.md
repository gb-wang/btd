# AI day report plan

> **Superseded on November 16, 2026.** btd no longer writes report prose: the API key, the
> Haiku and OpenRouter writers, the spending cap, Rewrite and past-report backfill were
> removed, and the owner's rakazo bot redar publishes the written report as a page
> ([REDAR.md](REDAR.md)). The computed report, the shared engine and the rendering of
> reports stored earlier, described below, remain. The rest is kept as history.

Status: implemented and tested with a fake writer, November 2, 2026. The owner
picks Anthropic or OpenRouter in web Settings → Security & API and pastes that
provider's key; both run Claude Haiku 5.5 (`claude-haiku-5-5` on Anthropic,
`anthropic/claude-haiku-5.5` on OpenRouter, same price). `ANTHROPIC_API_KEY` or
`OPENROUTER_API_KEY` in `config/server.env` remains a fallback. Without a key the server serves computed
reports and makes no API calls.

Owner decisions: `claude-haiku-5-5`, a $2 monthly cap, window titles may be
sent, automatic daily reports, and imported reports render in their own shape.

The day report becomes a server feature. The server computes the facts, the
score and the badges for every client, and Claude writes the prose on top. The
Mac keeps its local Swift report only as the offline fallback.

## What the AI writes, and what it does not

Numbers stay deterministic. The model never grades the day or awards badges;
it reads the computed facts and writes words about them.

| Field | Source |
|---|---|
| Score, figures, curve, period boundaries and scores, best period | Computed |
| Badges earned and locked | Computed |
| Persona chip ("Night owl") | Computed |
| Headline and emoji | AI, computed fallback |
| Summary paragraph | AI, computed fallback |
| Period titles and one line summaries | AI, computed fallback |
| What went well, For tomorrow (three each) | AI, computed fallback |
| Badge flavor line ("70 minutes of Quizlet review for your final") | AI, optional |
| Footer | "Written by <model> · <time>" or "Computed from recorded activity. No AI." |

If generation fails, is refused, is over the cap or is turned off, the client
shows the computed report. Nothing on the page depends on the AI succeeding.

## Architecture

1. **Shared engine.** Port `ScreenDayReport` from BtdKit to
   `shared/lib/screenReport.ts`. Server and browser use it directly. A shared
   fixture day in `shared/fixtures/` runs through both the TypeScript and Swift
   tests so the two engines stay identical (same score, periods, badges).
2. **Server route.** `GET /api/v1/screen-time/report?date=YYYY-MM-DD` returns
   `{ computed, ai: { status, model, writtenAt, fields } | null }`. `computed`
   is always fresh from the stored day; `ai` comes from `screenReports`.
   `POST .../report/rewrite` regenerates one day (the "Rewrite" button).
3. **Clients.** Web gets a report view on its Screen time page. iPhone gets the
   same sheet as the Mac, built from BtdUI. The Mac renders the server report
   when online and falls back to the local engine offline.
4. **Generation.** One request per day to the Messages API from the Bun server
   with `@anthropic-ai/sdk`. Input is the computed facts plus aggregates: top
   apps, sites and window titles per period, the badge list and the last week
   of scores. Raw spans are never sent. Output is enforced with structured
   output (`output_config.format` with a JSON schema derived from a zod schema,
   which the server already uses), then validated again before storing.
5. **Trigger.** The server's existing hourly lifecycle timer checks for a
   finished local day that has an upload and no report, at most once per day,
   after 4 am in the day's time zone. Rewrite is the only on-demand path.
6. **Storage.** The existing `screenReports(account, date, payload)` table holds
   `{ status, model, writtenAt, inputHash, fields, usage }`. The input hash
   skips regeneration when the uploaded day has not changed. Imported
   historical rows stay untouched.

## Spending cap

- New table `aiUsage(account, at, date, model, inputTokens, outputTokens, costMicros)`.
- Settings gain `aiReports` (off by default), `aiMonthlyCapCents` and `aiModel`.
  `reportsAvailable` turns true only when a key is configured and the cap allows it.
- Before each call, count input tokens with `messages.countTokens` and reserve
  the worst case (input plus `max_tokens` of output at the model's price). If the
  month's spend plus the reservation would pass the cap, skip and record
  `status: "capped"`. Record actual usage from `response.usage` afterwards.
- Rewrite is limited to three per day. Settings show this month's spend.

Estimated cost at about 5k input and 3k output tokens (thinking included) per day:

| Model | Per day | Per month |
|---|---|---|
| `claude-opus-5-5` ($4 / $20 per MTok) | about $0.08 | about $2.40 |
| `claude-haiku-5-5` ($0.10 / $0.50 per MTok) | about $0.002 | about $0.06 |

The imported historical reports were written by `claude-haiku-5-5`. The model
is a setting, so switching later is a config change.

## Safety and privacy

- The key set in Settings is stored in the server database (`settings`, key
  `ai-key`), inside the mode 600 data directory and its backups. Reads return
  only whether a key is set and its last four characters; no client, token list
  or settings response contains it. Changing it takes effect on the next report.
- Window titles and site names leave the server for Anthropic, as the owner
  chose. Excluded apps are never recorded, so they never appear.
- The prompt treats titles as data. They can contain arbitrary text, so the
  output schema allows prose only and the server ignores anything else.
- `stop_reason: "refusal"` or `max_tokens` stores a failed status and keeps the
  computed report. Errors are retried on the next lifecycle tick, not in a loop.

## Tests

All synthetic. The SDK client is injected so tests use a fake that returns fixed
JSON, a refusal, a malformed body and a 429. Tests cover the cap reservation,
the input hash skip, the rewrite limit, fallback to computed fields, the setting
that removes titles from the prompt, and engine parity with Swift. No test calls
the real API.

## Phases

1. Shared TypeScript engine, parity fixtures, the server report route, and the
   web and iPhone report views. No AI.
2. AI generation, the usage ledger and cap, settings and the Rewrite button.
3. Render the 20 imported historical reports. This needs their payload shape,
   which is only on the production server.
4. Docs and the production env entry, with deployment only when authorized.

## Past days

Settings → Security & API → Past reports writes every recorded day in a range
that has no report yet, in the background, within the monthly cap (about $0.002 a
day). Imported reports are kept. Rewrite still redoes one day.

## Imported report shape

Read from production as keys and types only. Each row is `{ date, status, score,
model, costUsd, attempts, error, createdAt, updatedAt, report }` and `report` holds
`title, mood, emoji, summary, highlights[3], suggestions[3], badges[{ name, emoji,
reason }], periods[{ start, end, label, emoji, score, verdict, activeSeconds,
categories, apps, titles, sites }], model, generatedAt, version`. All 20 are `ready`.
New rows reuse the envelope with `report.format: "btd-ai"`. A rewrite of an imported
day keeps the imported payload under `previous`.

## Decisions taken (were open)

- Model: `claude-opus-5-5` or `claude-haiku-5-5`.
- Monthly cap amount.
- Whether window titles may be sent to Anthropic.
- Automatic daily generation, or Rewrite only.
- Permission to read one imported report's field names on production (keys
  only, no content) so phase 3 renders them faithfully.
