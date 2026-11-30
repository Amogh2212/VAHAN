# VAHAN single-query repair

Query understanding stays local-first. Results always come from VAHAN data, not
from the model. The four paths are:

| What the parser finds | What the chat does |
| --- | --- |
| Clear registration query | Run it locally with no model call. |
| Only the RTO is unclear | Show catalog choices and **Other** without calling the model. Verify the selected office or code against the catalog. |
| Only non-RTO wording is unclear | Ask the configured provider for a filter plan. Keep an exact locally verified state or RTO and ignore Groq’s geography fields before validating the non-geographic filters. An unverified location is never accepted from the model. |
| An unclear RTO and unclear filters | Show the RTO picker immediately. At the same time, ask the configured provider to repair only the rest of the query, with the ambiguous office phrase removed. Wait for both before querying registration records. |

For example, `4w reg in noda in 2026` offers Noida and Doda without an AI call.
**Other** lets the user type a different office name or code. The server matches
that entry against its catalog; if it only finds a fuzzy match or more than one
office, the user must confirm a choice.

Mixed queries use an opaque, short-lived repair reference bound to the original
query. Retrying the office choice reuses the same in-flight or finished repair.
The provider receives a filter-only prompt that explicitly says the user is
confirming the RTO separately. Already-resolved fuel, vehicle, date, and norm
filters are locked by the server; the model can only fill unresolved dimensions.
The model cannot set the RTO, and a plan that
does not resolve any of the other
filters does not trigger a broader search. The cache is bounded and
process-local; after a process restart, expiry, or an instance change, re-run the
original query. Groq plans enter the query cache only after the server accepts
the repair and validates the final filters. A rejected plan can be retried
after the normal provider cooldown. If the provider isn't configured, is unavailable, or the text
cannot be separated reliably, the service asks for exact filters instead.
Detected personal details and links are not sent to the repair provider.
Missing registration data and zero counts do not trigger AI repair.

## Tests

- `npm run check:query-phase1`: all four paths, verified office changes, concurrent
  repair, tampered references, provider failure, and preserved dates and filters.
- `npm run check:query-phase1:browser`: real chat UI with a mocked Groq transport
  and no live data refresh.
- `npm run check:query-acceptance`: the existing 200-query routing contract and
  provider-failure scenarios.

No provider credentials or production data connections are needed for these
tests. To evaluate the real Groq adapter separately, use a private test
environment with `AI_QUERY_PROVIDER=groq` and a test `GROQ_API_KEY`. Keep live
refresh and the query-agent shadow worker off. Leave at least 30 seconds between
cold adapter calls at the default settings. This change does not enable AI in
production or add a Gemini adapter.
