# ESG Insight

Vue 3 and ECharts frontend with a FastAPI backend for environmental performance analysis of Hong Kong technology companies. Includes multilingual dashboards, comparisons, transition analysis and access controls.

## Run locally

Use Python 3.11+ and install dependencies with `python -m pip install -r requirements.txt`. Set ESG_PORTAL_DB_DSN_FILE to a private text file containing a read-only PostgreSQL DSN. Supply the external companies, reports and report_metric_results tables described by the queries in backend/repository.py.

Run `python -m uvicorn backend.server:create_app --factory --host 127.0.0.1 --port 8088`. Open http://127.0.0.1:8088. Configure ESG_PORTAL_HOSTS and TLS before external access.

Account state defaults to private/accounts.sqlite3. Keep this directory outside static hosting. Configure sample access in backend/policy.json. Extended access requires an active paid account, ESG_FULL_VIEWER_EMAIL and the matching user ID in private/full-viewer.id.

## Optional revenue import

Place the single approved workbook under output/, run `python prepare_workbook_revenue.py`, then move workbook-revenue.json to private/. Set ESG_PORTAL_STATE to the absolute path of the account database before running `python -m backend.workbook_revenue`. On Linux use `python -m backend.revenue_batch --sync-only` for scheduled reconciliation. Legacy browser enrichment requires separate provider infrastructure and is unnecessary for workbook imports.

No datasets, live credentials or account records are included.

## Company reports

Store matching PDF and UTF-8 JSON files under the private account database's sibling directory `publications/`. Use the same filename stem for both. Metadata requires a five-digit `company` code, integer `year`, `title`, `date` string, and explicit `published: true`. The default plan is paid. Use `plan: "free"` only for approved reports. Both plans require the company and year to be in the account's accessible catalog.

Run `python -m unittest backend.test_disclosure` and `node backend/check_frontend.cjs` to check disclosure calculations and the dashboard.
## Environmental report generator

See [the standalone report engine](report_engine/README.md) for internal company research drafts, validation and model usage accounting.
