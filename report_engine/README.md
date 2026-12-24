# Company environmental report engine

Standalone review workflow for ESG Insight. It reads the portal or a local snapshot. It never publishes, edits the source database or starts a new revenue search. Run commands in this directory with Python 3.11+. On Windows, PDF export uses a private Word COM instance. Elsewhere use --docx-only.

## Setup

    python -m pip install -r requirements.txt
    python -m unittest -q

The tests use synthetic amounts and a loopback model stub. No credentials or documents are required for tests. For generation, place the authorised five-page Word template in local/master.docx or use --template. Its structure must match layout.py (50 paragraphs, five native tables and five inline shapes). The template, private research instructions, business rules, evidence and client data stay outside Git. Use --skill to supply approved writing guidance.

## Generate

Start the existing portal on loopback. Set ESG_EMAIL and enter the password at the prompt. For an existing tunnel set ESG_PORT to its local port, e.g. 18088. The default is 8088. Use a separate local cache per authorised user.

    python batch.py --year 2025 --codes 00762 --docx-only
    python batch.py --year 2025 --industry "Telecommunication Services" --writer qwen --pdf-only
    python batch.py --year 2025 --snapshot local/snapshot.json --all --rules local/review.json
    python costs.py local/runs/RUN_ID

Snapshot keys concatenate five-digit stock code and four-digit year. Values follow the portal company response. See fixtures.py for a minimal example. Supply whole industry cohorts and prior years. Each run processes the specified year only. Missing years are not backfilled. Review rules use the same keys. See ruleset() for holds, comparability breaks, editorial evidence and revision binding. Supply optional candidate evidence via --evidence local/evidence.jsonl and local issuer PDFs via --reports PATH. Numeric matches are review hints only.

Draft mode uses deterministic text for layout review. Edited mode reads approved prose from rules. Qwen mode calls qwen4-max on DashScope using a hidden prompt or REPORT_QWEN_KEY. Generic model mode requires OPENAI_API_KEY and ESG_MODEL. Only select a remote writer when authorised to send the selected research facts and writing instructions. Never commit credentials, reports or request logs.

Each local/runs directory contains a private input snapshot and manifest, company facts, review summaries, output documents and page images. PDF-only removes the intermediate Word file after PDF checks. A nonzero exit indicates a blocked job. Review pages, source scope, permissions and actual year approval manually before release. The usage ledger covers Qwen calls including retries. costs.py assumes Beijing realtime CNY 10 and 30 per million input and output tokens respectively. Verify current tariffs and pass a cache rate as an optional second argument. Estimates exclude account credits and calls without usage data.
