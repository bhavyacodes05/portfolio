# DevDock

**A developer workspace for issues, workflow automation, and focused work.**

DevDock is a complete frontend + backend project. It combines a responsive Kanban interface with authenticated REST APIs and a persistent SQL database. It is designed as an interview-friendly software development project with no finance domain dependency.

## Run locally

Install **Node.js 24 or newer**. No npm packages, database server, API keys, or external services are required.

```bash
cd projects/devdock
npm start
```

Open **http://localhost:3000** and create an account. Each account starts with eight editable sample issues. There are no preconfigured credentials. Data is saved in `data/devdock.db` and persists across restarts.

```bash
npm run dev   # Restart backend when source files change
npm test      # Backend integration tests with a temporary database
```

On Windows, open PowerShell or Command Prompt in the cloned repository before running these commands. If Node is already installed but older than 24, update it before running this project.

## What you can do

- Create, edit, delete, and drag issues between Backlog, In progress, In review, and Done.
- Group work by project; filter by priority, issue type, and free-text search.
- Classify issues as features, bugs, or chores with four priority levels.
- Enable a server-enforced automation that blocks critical issues from skipping review.
- Inspect issue completion, project progress, and logged focus minutes.
- Run a 25-minute focus session with pause, resume, and reset. Keep the tab open; completed sessions are saved to the backend. Closing the dialog keeps the timer running, while refreshing the tab discards an incomplete session.
- Review the latest 30 activity events.
- Create multiple accounts with isolated workspaces.

Keyboard shortcuts: **N** creates an issue, **B** opens the board, and **/** focuses search when focus is outside a form control or button. Native dialogs support Escape. Editing the status field provides an alternative to drag and drop on touch devices and with a keyboard.

## Stack and architecture

| Layer | Implementation |
|---|---|
| Frontend | Semantic HTML, responsive CSS, vanilla JavaScript modules and Fetch API |
| Backend | Node.js HTTP server with REST routes and input validation |
| Persistence | SQLite using Node's built-in `node:sqlite`; foreign keys and WAL mode |
| Authentication | Salted scrypt password hashes and random server-side sessions |
| Testing | Node's built-in test runner; integration tests against a real isolated SQLite database |
| Packaging | Dockerfile with a persistent database volume |

The browser serves from the same origin as the backend. UI actions make authenticated JSON requests, the backend checks input and issue ownership, and prepared SQL statements write the database. Refreshing the UI reads the current workspace from the server.

```text
projects/devdock/
  public/
    index.html       Interface and accessible forms
    style.css        Theme and responsive layouts
    app.js           Rendering, REST client, drag/drop, focus timer
    favicon.svg
  server.js          REST API, auth, SQL schema, workflow rule
  test/api.test.js   Integration tests
  Dockerfile
  compose.yaml
  package.json
  README.md
  data/             Created automatically; excluded from the download
```

## API reference

Mutating requests use `Content-Type: application/json`. Authentication uses the HttpOnly `session` cookie; passwords and session tokens never appear in workspace responses. API errors use `{ "error": "message" }`.

| Method | Endpoint | Behavior |
|---|---|---|
| GET | `/api/health` | Health check |
| POST | `/api/auth/register` | Create account and seeded workspace: `{name,email,password}` |
| POST | `/api/auth/login` | Sign in: `{email,password}` |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/logout` | Invalidate session |
| GET | `/api/workspace` | Issues, activity, focus totals, and rules |
| POST | `/api/tasks` | Create an issue |
| PATCH | `/api/tasks/:id` | Update selected issue fields |
| DELETE | `/api/tasks/:id` | Delete owned issue |
| PATCH | `/api/rules` | `{critical_review: true}` |
| POST | `/api/focus` | Log a completed session: `{minutes:25}` |

Example issue payload:

```json
{
  "title": "Build release checklist",
  "description": "Document acceptance criteria before shipping.",
  "project": "DevDock",
  "status": "backlog",
  "priority": "high",
  "type": "feature"
}
```

Valid statuses: `backlog`, `progress`, `review`, `done`. Priorities: `low`, `medium`, `high`, `critical`. Types: `feature`, `bug`, `chore`.

With the review rule enabled, a critical issue must be in `review` before a transition to `done`. Creating a critical issue directly in `done` is rejected. This is a workflow guardrail, not a separate approver system: the owner can move an issue to review and then complete it.

## Security and practical limits

The backend uses parameterized SQL, enforces ownership on every issue mutation, escapes rendered user content, rejects cross-origin browser mutations, requires JSON payloads, limits request size, and rate-limits authentication attempts per IP. Session cookies are HttpOnly and SameSite=Strict; sessions expire after seven days. Registration creates its user and seeded workspace in a SQL transaction.

This is a runnable portfolio MVP for individual developer workspaces. It does not implement team memberships, real-time collaboration, password reset, email verification, external integrations, or distributed deployment. Focus durations are client-reported productivity records. Activity events reflect application changes and are not a tamper-proof audit system. There are no invented performance or usage metrics.

For public hosting, place the app behind HTTPS and set `COOKIE_SECURE=true`. Persist `data/`, use a single app instance, and add account recovery and monitoring before using it with real users. The in-memory sign-in limiter resets on restart. Node 24's built-in SQLite API may emit an experimental warning on some minor versions.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address; use `0.0.0.0` in a container |
| `DB_PATH` | `data/devdock.db` | Database file location; parent directory must exist for custom paths |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |

Docker:

```bash
docker compose up --build
```

Open http://localhost:3000. The named Docker volume stores the database. This local Docker configuration uses HTTP; set secure cookies when deploying behind HTTPS.

GitHub Pages serves only static files and cannot run this backend. Use a Node-capable host with persistent storage if you want a live link. This repository contains the source and local setup instructions, not a hosted demo.

## Test coverage

Integration tests exercise authentication, duplicate registration, wrong credentials, JSON validation, origin checks, account isolation, creation, review enforcement, rule toggling, activity logging, focus storage, server restart persistence, deletion, and logout. They start their own server and never modify your local development database. All 13 backend tests passed in the build environment. Frontend JavaScript syntax was checked, but browser interaction and visual checks could not run because a browser binary was unavailable and its download was blocked. Verify the UI in your local browser before presenting the project.

## Resume bullets — after running and understanding the project

- Built DevDock, a full-stack developer workspace using JavaScript, Node.js, and SQLite, with issue tracking, project filters, and a responsive Kanban interface.
- Implemented authenticated REST APIs with salted password hashing, session management, input validation, and user-level data isolation.
- Developed server-enforced workflow automation, activity logging, and focus analytics; verified API behavior and database persistence with integration tests.

Discuss the session lifecycle, ownership checks, SQL schema, and why workflow validation belongs in the backend. Customize or extend the project yourself before claiming independent authorship.

Useful next extensions: team roles, issue comments, optimistic concurrency, a React frontend, WebSocket updates, and a Java/Spring Boot version of the same API.
