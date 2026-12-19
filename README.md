# MILAMS Stores demonstration

A standalone Stores workspace for retrospective accountability records using fictional personnel and inert training inventory. The browser simulates identity checks and records the selected outcome without capturing biometric data.

## Start locally with SQLite

Requires Node.js 22.13 or later.

```sh
npm start
```

Open [MILAMS on localhost](http://127.0.0.1:3000) and choose a demo profile. The Super Administrator profile provides access to all demo sections. The app creates and seeds `data/milams.sqlite` on first launch. Set `SQLITE_FILE` to use another file and `PORT` to change the listening port.

```sh
npm test
```

The tests use disposable SQLite databases. They cover authentication checks, role and organisational scope, simulated verification results, append-only reconciliation, persistence, and detection of altered audit entries.

## Run the demonstration with PostgreSQL

PostgreSQL is the production database target for the project. The application remains a demonstration in either database mode. Install dependencies and provision a dedicated empty PostgreSQL database whose connection user can create the event table. Supply the connection string through the process environment.

```sh
npm ci
export DATABASE_URL='postgresql://milams_demo:PASSWORD@localhost:5432/milams_demo'
npm start
```

The application initialises and seeds the destination database. Switching database modes does not copy SQLite data into PostgreSQL. The HTTP server binds to loopback by default. For a local TLS reverse proxy, use `SECURE_COOKIE=1` to mark the session cookie Secure. For a remote PostgreSQL host, use a connection string configured to verify the provider's TLS certificate, such as `sslmode=verify-full` with the appropriate CA.

## Demonstration workflow

- Explore the overview, training asset catalogue, personnel directory and accountability register.
- Use a demo administrative role to append a simulated identity result or a historical training entry. Identity results are recorded independently of the historical register.
- Review reconciliation discrepancies as a supervisor. Reviews append a new event and preserve the original entry.
- Use an authorised reporting profile to filter and export CSV or use the browser's Print dialog to save a PDF.
- Choose an auditor profile to review the event history within its assigned unit.

The server checks demo-role permissions and unit scope. Sessions expire after 30 minutes. Ledger writes are transactional and chained with SHA-256. The chain detects edits and broken links during reads, but a database administrator could rewrite the entire chain or truncate its tail. The selectable profiles are demonstration fixtures. Real identity providers, MFA, login alerting, encryption at rest, scheduled backups, retention enforcement, and an externally anchored audit trail have not been configured.

## Add fictional armoury and personnel data

1. Start the application and choose **Super Administrator** for all demo units or **Armoury Administrator** for a single demo unit.
2. Open **Armoury records → Add training asset**. Enter a fictional name, select an organisational unit and an inert training category, then save. The system generates a `TRN-` reference.
3. Open **Personnel → Add fictional personnel**. Enter a fictional name and select a unit, then save. The system generates a `SIM-` reference.
4. Find the entries by name or reference. They are available in the historical register forms for the same unit. New personnel are also available for simulated identity checks. The demo profile picker continues to use its predefined login fixtures.

Registrations are recorded in the audit history and persisted in the configured database. Use a fresh dedicated database for each isolated evaluation. Keep the demonstration banner visible and use synthetic data throughout.

## Institutional readiness

The current deployment profile is for supervised evaluations with fictional data. Institutional release still requires an approved identity and MFA integration, individually assigned accounts, deployment TLS and encrypted storage, tested backups and restores, monitored security events, enforced retention, and independent security and privacy approval. See the PostgreSQL instructions above when running the evaluation against the production database engine.

Open dashboard and register views check for changes every five seconds while visible. Updates preserve active filters and pause while a form is open or while keyboard focus is within the refreshed results.
# ammory-management-sys-
