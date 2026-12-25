# Monthly Insights: private review and verified natural writing

October and November 2026 feature the owner-reviewed Groq-selected wording from the same verified VAHAN evidence. The national, vehicle-group, state and maker counts and charts are unchanged. Groq chooses among evidence-locked natural paragraphs, including only supported cross-section connections; unknown or rejected responses fall back to the original fact-locked text. There is no free-form claim generation.

## Monthly run

The main-branch private monthly Insights workflow runs on the third day of each month (06:30 UTC / noon IST) for the last closed calendar month in India. It can also be explicitly dispatched for a closed month. It reads saved state summaries and the official registration tables sequentially, using the existing repository Groq credential solely for selecting verified phrasing.

The draft runner writes into the runner's temporary directory, never the public web directory or production database. Both ready and held results are validated against their content hashes. No report text, raw evidence, credential, or public artifact is uploaded. The runner uses the designated owner review public key to encrypt the report and receipt; the GitHub logs contain only encrypted chunks and a generic success or failure message. The private key is not in this repository, and no credential is copied from GitHub. The owner review service verifies the run identity, decrypts and checks review status and hashes, and sends the HTML and receipt privately. A held or missing result does not become a published edition. The owner review service handles bounded retries and notifies the owner about unresolved missing evidence or a rule-based fallback.

## Publishing

Publication is a separate owner-approved change. Validate the exact reviewed edition and release HTML, update the published-only archive and test its immutable release hashes. Do not merge a draft, place its evidence in public files, or publish automatically on a schedule. A new reviewed release is required for every new published edition.
