# VAHAN single-query search repair

The dashboard still supports the existing registration-total request, with no
conversation history or follow-up context. The local parser, catalog and data
coverage checks are authoritative. Clear queries and safe local spelling fixes
run without a model. Conflicting or unsupported requests fail locally. If the
location is already known to match multiple offices, the dashboard offers
verified office choices instead of asking the model to pick. Confirming an
office resubmits the same question; the server verifies that the office is a
candidate for that exact scope.

For unresolved wording, one configured provider may propose filters. AI is
never called because rows are missing or the count is zero. The existing
validation remains mandatory. Short, unidentified location tokens such as
`noda` receive additional catalog checks: Noida and Doda are both one edit away,
so a Noida proposal does not by itself authorize an office selection. The UI can
show the catalog choices even if the provider is unavailable. If a response tries
to broaden a location typo into a state or national total, the query asks for
clarification instead. Detected personal contact details and links in repair
requests are not forwarded to the provider.

## Testing

- `npm run check:query-phase1` runs local routes and a mocked Groq transport
  against checked-in catalog and CSV fixtures.
- `npm run check:query-phase1:browser` runs the dashboard in Chromium against an
  isolated local server with a mocked Groq response and no live source refresh.
- Neither test uses production data connections, credentials, or model quota.

## Isolated live evaluation

Set `AI_QUERY_PROVIDER=groq`, supply a test `GROQ_API_KEY` through the
environment (never in browser code or the repository), and use
`GROQ_MODEL=openai/gpt-oss-20b` if overriding the new default. Disable the
independent query-agent shadow worker and live data refresh. Replay a small,
labeled sample of genuinely unresolved queries with at least 30 seconds between
cold adapter calls at the default settings. Record accepted filters, safe
clarifications, latency, rate-limit events and outbound call counts. Compare
against local-only controls. Changing the checked-in default model does not
enable the provider: the production blueprint remains `AI_QUERY_PROVIDER=none`.
