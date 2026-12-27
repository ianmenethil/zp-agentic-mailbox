# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Related docs: [README.md](README.md) (setup, features, RPC send guide), [CHANGELOG.md](CHANGELOG.md) (notable changes).

## What this is

Self-hosted AI email client running entirely on Cloudflare Workers. Inbound mail arrives via Cloudflare Email Routing (catch-all → the Worker's `email()` handler in `workers/app.ts`, which calls `receiveEmail` in `workers/index.ts`). After filing, `receiveEmail` forwards the message to `FORWARD_TO` when that var is set, and triggers the agent's auto-draft only when `AUTO_DRAFT` is `"true"` (both in `cloudflare.config.ts`; auto-draft is off by default). Each mailbox is an isolated Durable Object with its own SQLite database; attachments live in R2. A React Router v8 SPA (SSR) is served by the same Worker via Hono.

Single-package project — no monorepo, no workspaces (`pnpm-workspace.yaml` only configures pnpm's dependency catalog/overrides, not multi-package workspaces).

Architecture: Browser (React SPA + Agent panel) → Hono Worker (API + SSR, `workers/app.ts`) → `MailboxDO` (SQLite via Drizzle + R2). Hono also routes `/agents/*` → `EmailAgent` DO (AI chat, WebSocket) → Workers AI, and `/mcp` → `EmailMCP` DO (Model Context Protocol server).

## Key commands

- `pnpm dev` — local dev (`react-router dev`); Cloudflare Access auth is skipped in dev (`import.meta.env.DEV` check in `workers/app.ts`).
- `pnpm typecheck` — runs `cf-typegen` (`cf workers types`, which writes `.cloudflare/types/index.d.ts`) → `react-router typegen` → `tsc -b`. Always regenerates types first; don't hand-edit the generated file. Binding types come from `cloudflare.config.ts`: its text vars are declared `bindings.text<string>(…)` so each types as `string`, not the literal value (comparing a literal type against any other value is a no-overlap error), and its Durable Object bindings point at the `defineWorker` definition with the `cf-worker` import, which types them with their classes.
- `pnpm lint` / `pnpm lint:fix` — ESLint code quality checks and auto-fix.
- `pnpm knip` — finds unused files, dependencies, and exports.
- `pnpm jscpd` — checks for copy/pasted duplicate code across the codebase.
- `pnpm test:rpc` — runs the RPC test files via Node's native test runner through `tsx --test` (`rpc-send-policy`, `rpc-sent-mailbox`, `request-id`, `email-mailer`). **Not Vitest** — no Vitest config exists.
- `pnpm test:observability` — runs the MCP, audit and inbound-email tests the same way, with `workers/test-support/register-cloudflare-workers-stub.mjs` preloaded: Node cannot resolve `cloudflare:workers`, which `@zp-worker/telemetry/mcp` imports for `tracing`, so a resolve hook points it at a stub whose spans are never traced.
- `pnpm mail <command>` — `scripts/mail.ts`, a CLI over the deployed app's API (commands in `scripts/mail-commands.ts`): list, search, read, download, delete to Trash or `--forever`. It signs in with `cloudflared access token` and sends a browser user agent. `MAIL_URL=http://localhost:<port>` points it at `pnpm dev`.
- `pnpm test:mail` — its tests, the same Node test runner through `tsx --test`.
- `pnpm check:observability` — `zp-check-observability --browser-errors --no-invocation-logs cloudflare.config.ts`: fails unless `cloudflare.config.ts` has the standard observability block with `invocationLogs` explicitly `false`, `version_metadata` and a `ratelimits` entry.
- `pnpm check` — the full gate: frozen-lockfile install → `test:rpc` → `test:observability` → `test:mail` → `typecheck` → `lint` → `knip` → `jscpd` → `build` → `check:observability`. This is what `lefthook` runs on pre-push. The push is also refused when one of our `@zp*` packages is behind.
- `pnpm build` / `pnpm deploy` (`build && cf deploy --prebuilt`) / `pnpm preview`. The Cloudflare config is `cloudflare.config.ts` (the `cf` CLI and the Cloudflare Vite plugin 2.0); the build writes `.cloudflare/output`. Cloudflare Workers Builds is connected to the GitHub repo, so a push starts a build there.

## Durable Objects (`workers/`)

- `MailboxDO` (`workers/durableObject/index.ts`) — per-mailbox SQLite storage via Drizzle ORM (`drizzle-orm/durable-sqlite`), migrated via `workers/durableObject/migrations.ts`. Owns email CRUD, threading (`getThreadedEmails` — raw SQL with subject-normalization + window functions), folders, attachments, search, send rate-limiting.
- `EmailAgent extends AIChatAgent` (`workers/agent/index.ts`) — AI chat backend, exposes email tools (`workers/lib/tools.ts`) via Workers AI. Models are reached through `createAI` from `agents/models/ai-sdk` on the `AI` binding, which runs them through the account's `default` AI Gateway; `collectLog: false` keeps prompts and replies (mail bodies) out of the gateway log.
- `EmailMCP extends McpAgent<Env>` (`workers/mcp/index.ts`) — MCP server at `/mcp`, lets external MCP clients (Claude Code, Cursor, etc.) operate on any mailbox by passing `mailboxId`. `agents/mcp` needs both `@modelcontextprotocol/sdk` and `@modelcontextprotocol/server` listed in `package.json` at the exact versions the installed `agents` release names (they are optional peers, so pnpm does not install them).

## RPC send path (service binding)

Other Workers can send mail via a service binding to `EmailMailerEntrypoint` (`workers/entrypoints/`, exported from `workers/app.ts`), bypassing HTTP/Access entirely. Sender allowlist enforced in `workers/lib/rpc-send-policy.ts` — separate from the UI's `validateSender()` rules. Successful RPC sends are copied into Sent on the from-address mailbox for allowlisted system senders (`no-reply@`, `noreply@`); other senders use their mailbox when provisioned, else `DEFAULT_MAILBOX`.

## Logging

All logging goes through `@zp-worker/telemetry`; never `console.*` (the `zpObservabilityConsoleBan` lint rule enforces it in `app/`, `workers/` and `shared/`) and never a direct `loglayer`, `pino`, `winston`, `consola` or `@sentry/*` import. In the page, a caught error goes through `reportBrowserError`. `workers/app.ts` builds the root app with `createZpApp` (`@zp-worker/app`), which registers the problem-details error handler and 404, the request id and the request logger, in that order; `createCloudflareAccessMiddleware` comes after it. The logger writes a `zp.http.request` line for every request that fails or changes something (a read that works writes none; its trace span still records it) and passes `setActiveSpanAttributes`, so the request's span carries the request id, route, status code and address. Every request has an id, always made by the Worker itself (`requestId: { reuseInboundId: false }`, because browsers reach it on `mail.zenithpayments.support`): an id a visitor sends in `zp-request-id` is logged only as `zp.client_request_id`. It is `zp.request_id` on the line and the `zp-request-id` header (`ZP_HEADERS.requestId` from `@zp-web/http`) of every response, rejected requests included. The RPC mailer takes the caller's id from `RpcCallContext`, not from a header.

Every other line comes from a module-scope `createLogger<RequestLogFields>({ "zp.component": "…" })`: `logger.<level>("stable message", { "event.name": EVENTS.x, "zp.field": value, error })`. The message has no ids or data in it (Cloudflare Issues groups error lines by message); the data goes in `zp.*` fields, and a caught error goes in `error`. Every `event.name` is spelled once, in the `EVENTS` map in `workers/lib/log.ts`. Inside a route use `c.var.logger`, so the line carries the request id. The `email()` handler and the RPC mailer are not HTTP requests: each makes its own `zp.request_id` (the RPC mailer takes the caller's, from the `RpcCallContext` argument of `send`) and puts it on its lines with `logger.with`. Levels: a normal event is `info`, a problem the code recovers from is `warn`, a failure is `error`. Never log a mail address, subject or body: a mailbox id is an address, so use message ids and counts.

`observability.logs.invocationLogs` is `false` in `cloudflare.config.ts`: Cloudflare's own per-call log records the request URL (mailbox addresses are in the API and agent paths) and, for inbound mail, the recipient. Keep it off; `redactQueryString` covers only the query string. So the Worker writes `zp.app.email.received`, `zp.app.rpc.email_sent` and the failure events itself.

Each MCP tool is registered through `createObservedTool` (`workers/mcp/observed-tool.ts`), a wrapper around `server.tool` that runs the handler in `observeMcpRequest`: one span and one `zp.mcp.request` line per tool call, with no arguments or results. The Durable Object has no `Request` and never receives the Access subject, so the line has no visitor fields and no `user.id`.

Browser errors: `app/entry.client.tsx` calls `installBrowserErrorReporter` with `credentials: "same-origin"` (the page is behind Access), and `workers/app.ts` mounts `handleClientErrors` at `/api/client-errors`, before the React Router catch-all, with the `CLIENT_ERROR_LIMITER` rate limit binding (`namespace_id` 7001, account-wide, so no other Worker uses it).

## Audit

Only mailbox and folder changes are audited, in `workers/lib/audit.ts`: creating, deleting or changing a mailbox (its settings include forwarding) and creating, renaming or deleting a folder, including the catch-all mailbox that the first inbound mail creates. Sending, replying, forwarding, deleting and moving messages are not; they get ordinary log lines. Entries go to the `zp_audit` table of the shared `zp-telemetry` database, bound as `AUDIT_DB`, through `@zp-worker/telemetry/audit`, and are kept `AUDIT_RETENTION_DAYS` (60). The table and its migrations belong to ZP-Apex-Redirector's `telemetry-db/`, so this repo has no `migrations_dir` and no cron: other Workers prune the table. `cloudflare.config.ts` has no modes, so what `pnpm deploy` ships, so it binds the production database; local development runs on an empty emulated D1, where the write fails and only `zp.audit.write_failed` is logged. A failed audit write never fails the change. An entry never holds a mail address, subject or body: the mailbox is its Durable Object id, the request path is the route pattern, and the actor is the `sub` of the Access token (the middleware has already verified it).

## Security model — read before touching auth

Cloudflare Access JWT is the **single trust boundary**. Any user passing the Access policy can access **every mailbox**, including via `/mcp` — there is no per-mailbox authorization. This is an intentional design choice per the README, not a bug.

People sign in through ZP-Auth-Server, like every other Zenith app behind Access: the Access application for `mail.zenithpayments.support` has one login method, the Generic OIDC provider "Zenith Auth Server" (auth server client `zp-cloudflare-access`, scopes `openid email profile roles`), with automatic redirect on, so the browser goes straight to the auth server's sign-in page. Access reads the email and `roles` from the auth server's ID token for its policy and then issues its own Access JWT, which is the only token this Worker checks. The login method and policy live in Cloudflare Zero Trust and the auth server's client list, not in this repo.

The check is `createCloudflareAccessMiddleware` from `@zp-worker/app/cloudflare-access`, registered in `workers/app.ts` after `createZpApp`'s request id and request logger and before `/mcp`, the API routes and `/agents/*`. It needs `jose`, which the app installs because the shared entry takes it as an optional peer. Production fails closed: 500 if the `POLICY_AUD` / `TEAM_DOMAIN` secrets aren't set, 403 for a missing or invalid token; `createZpApp`'s error handler answers both as problem JSON. The middleware does not expose the token's subject, so the request line has no `user.id`; the audit helper reads the `sub` claim itself. Local dev bypasses Access entirely: `workers/app.ts` does not register the check when `import.meta.env.DEV` is set.

## Gotchas

- `tsconfig.cloudflare.json` sets `noImplicitAny: false`, weaker than the root `tsconfig.json`'s `strict: true` — applies to `app/**`, `workers/**`, `shared/**`.
- The `@zp-worker/*` and `@zp-web/*` packages are installed by version from the Zenith CDN registry declared in `pnpm-workspace.yaml` (not the npm registry), so `pnpm install --frozen-lockfile` depends on the CDN staying up. The mailer contract (`EmailRpcContract`, `EmailMessage`, `EmailAddress`, `RpcResult`) lives in `@zp-worker/rpc`. This repo does not depend on `@zp/email`; its callers (Auth-Server, API-Server, Status-Server) send to this mailer with `@zp/email/send`.
- Tests cover the RPC send policy and Sent folder (`rpc-send-policy`, `rpc-sent-mailbox`, `email-mailer.entrypoint`, `request-id`), the MCP tool line (`observed-tool`), the audit of mailbox and folder changes (`audit`) and the inbound email lines (`inbound-email`). `MailboxDO`, `EmailAgent`, `EmailMCP` itself and the frontend have no automated tests, because they import `cloudflare:workers` or run in a browser.
- `server.tool` is marked deprecated in `@modelcontextprotocol/sdk` 1.32.2 (use `registerTool`); `createObservedTool` wraps the call the tools already used.
