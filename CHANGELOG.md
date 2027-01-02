# Changelog

Notable changes, newest first. Each entry is dated by its commit.

## 2027-01-02
- 21:29: `@zp-worker/telemetry` 1.4.0: logs hide payment data by default, and match whole field names only. The other Zenith packages are on their newest releases.

## 2026-12-28
- The Zenith packages `@zp-web/http` 1.1.0 and `@zp-worker/rpc` 1.5.0 replace the earlier releases.

## 2026-12-27
- `pnpm mail` manages the mailboxes from a terminal: latest, search, read, download, delete to Trash, or delete for good after a typed confirmation.
- The project moved from Wrangler to Cloudflare's `cf` CLI: the config is `cloudflare.config.ts`, types come from `cf workers types`, `pnpm deploy` runs `cf deploy --prebuilt`, and the Cloudflare Vite plugin is 2.x. `wrangler.jsonc` and the `wrangler` dependency are removed.
- The rich text editor now loads when a message is first composed, so the mailbox pages download less.
- The Worker moved to the current Zenith packages, installed by version from the CDN registry: `@zp-worker/app` 1.1.0, `@zp-worker/telemetry` 1.2.0, `@zp-worker/rpc` 1.4.0 and `@zp-web/http` 1.0.0. In the request log, `zp.client_asn`, `zp.client_as_organization` and `zp.session_id` are now `client.as.number`, `client.as.organization` and `session.id`; the `error.type` of a failed MCP tool result is `_OTHER` instead of `tool_error`; headers and query parameters whose names look like credentials are masked.
- Dependencies updated, including `agents` 0.38.1, `@cloudflare/ai-chat` 0.12.7 and wrangler 4.177. The chat agent's stored data is migrated in place on its first start after deploy, and a rollback to the earlier `agents` release is not supported.

## 2026-12-24
- Saving or updating a draft no longer deletes a message that is not a draft.

## 2026-12-06
- Dependencies updated to their latest releases, including `agents` 0.34.1, `ai` 7.1, TipTap 3.35.1, `@modelcontextprotocol/sdk` 1.32.2 and wrangler 4.171. `@modelcontextprotocol/server` 2.4.0 is now listed, because `agents/mcp` needs it. The AI agent uses `createAI` from `agents/models/ai-sdk` in place of the deprecated `workers-ai-provider`, with the AI Gateway log turned off. TypeScript stays on 6.0.3 and `hono-problem-details` on 0.12.4, because `typescript-eslint` and the shared packages do not support the newer releases yet.

## 2026-12-05
- The Worker moved to the `zp-*` header names: `@zp-shared/hono-app` 0.11.1, `@zp-shared/observability` 0.16.1, `@zp-shared/errors` 0.1.3, `@zp-shared/rpc` 0.11.0 and the new `@zp-shared/headers` 0.2.0. Every response carries `zp-request-id` only, and the Worker always makes its own request id because browsers reach it; the mailer's RPC contract is unchanged.

## 2026-11-28
- The Worker moved from `@zp-shared/logger` and `loglayer` to `@zp-shared/observability` 0.12.0 and `@zp-shared/hono-app` 0.7.4 (and `@zp-shared/rpc` 0.7.3), so it logs, traces, reports errors and audits like the other Zenith Workers, and one log viewer shows them all.
- The root app is built with `createZpApp`. The Access check still runs after it, but its 403 and 500 answers are now problem JSON instead of plain text. Every request line is `zp.http.request` with OpenTelemetry field names; the old `http_request` entry and its `trace_id`, `req.*` and `resp.*` fields are gone, and the request's trace span carries the request id, route, status code and address.
- Every other log line has a stable message, an `event.name` from one map (`zp.app.email.received`, `zp.app.rpc.email_sent`, `zp.app.email.forward_failed` and others) and `zp.*` fields; the old snake_case event names are gone. The `email()` handler and the RPC mailer write their lines under their own `zp.request_id`, and the mailer reuses the caller's id when `send` receives one.
- Each MCP tool call writes one `zp.mcp.request` line and one trace span.
- Browser errors from the page are reported to `POST /api/client-errors` (`installBrowserErrorReporter` and `handleClientErrors`, rate limited by the `CLIENT_ERROR_LIMITER` binding) and log at error level, which opens a Cloudflare Issue. The three `console.error` calls in the page now use `reportBrowserError`.
- Mailbox and folder changes (create, delete, change settings, including forwarding) are recorded in the shared `zp-telemetry` audit table through the new `AUDIT_DB` binding, kept 60 days. Messages sent, replied to, forwarded, deleted or moved are not audited. No address, subject or body is written to an entry.
- `wrangler.jsonc` has the standard observability block (traces sampled at 25%, source maps uploaded, version metadata); `pnpm run check:observability` verifies it and is part of `pnpm check`. `zpObservabilityConsoleBan` is on in the lint config.

## 2026-11-24
- The Cloudflare Access sign-in check now comes from `@zp-shared/hono-app` 0.5.0 (`@zp-shared/hono-app/cloudflare-access`), shared with the other Zenith Workers, instead of a copy in `workers/app.ts`. The status codes are unchanged (500 when `POLICY_AUD` or `TEAM_DOMAIN` is missing, 403 when the token is missing or invalid; the 500 text is now `Cloudflare Access is not configured. Set POLICY_AUD and TEAM_DOMAIN.`), and the check is still skipped in local development. The key set is now reused across requests instead of being created for each one.

## 2026-11-21
- Moved `@zp-shared/logger` from 0.8.16 to 0.8.17. Request log entries now also record the W3C `traceparent` header in their `zp` field; nothing else changes.
- Every request has an id, as in the other Zenith Workers: a valid inbound `x-zp-request-id` header is reused, otherwise one is generated. It is the `trace_id` of the request's log entry and the `x-zp-request-id` header of every response. It comes from `@zp-shared/hono-app` 0.4.0, which needs `@zp-shared/errors` and `hono-problem-details` as peers.

## 2026-11-20
- The Worker now logs through `@zp-shared/logger`, like the other Zenith Workers: one JSON entry per request (`http_request`) and one per event with a snake_case name and its details in fields (`email_received`, `email_forward_failed`, `rpc_email_sent`, `auto_draft_skipped` and others). Every `console.*` call in `workers/` and the server render error handler was replaced; mail addresses are no longer written into log text.
- Turned off Cloudflare's automatic per-call log lines, so the Worker's own entries are the only ones.

## 2026-11-02
- Moved `@zp-shared/rpc` from 0.6.3 to 0.7.0. The new version only changes the playground contract, which this Worker does not use; the email types are unchanged.
- Updated dependencies within their ranges (React 19.3.1, React Router 8.5.1, Hono 4.13.16, Kumo 2.16, wrangler 4.156, ESLint 10.14, knip 6.44 and others). TipTap (3.32.0) and `@modelcontextprotocol/sdk` (1.32.1) stay on their exact pins, `agents` stays on 0.28.1, and TypeScript stays on 6.0.3 because `typescript-eslint` does not support TypeScript 7 yet.

## 2026-10-15
- Moved `@zp-shared/rpc` from 0.5.0 to 0.6.3. The email types used here are unchanged; the environment types became uppercase (`SBX`, `UAT`, `PRD`), which this Worker does not use.
- Moved every other dependency to its latest version (React 19.3, React Router 8.4, TipTap 3.32, agents 0.28, wrangler 4.151, zod 4.6 and others). TypeScript stays on 6.0.3 because `typescript-eslint` does not support TypeScript 7 yet.

## 2026-10-08
- Merged the repeated send steps of the reply and forward endpoints into one shared function in `workers/routes/reply-forward.ts`. Replies and forwards behave exactly as before; only the duplicated code is gone.
- Moved `@zp-shared/rpc` from 0.4.0 to 0.5.0. The new version only adds a contract for the Status Server's data feed, which this Worker does not use, so nothing here changes.
- Fixed the Sent copy of an RPC send when a recipient is written as `{ email, name }` instead of a plain address: the copy failed (single recipient) or listed `[object object]` (several); it now files the recipient's email address.
- Fixed the send itself for the same recipients: an RPC send with a `{ email, name }` recipient (or a mixed list of plain and object addresses) in `to`, `cc`, `bcc`, `from` or `replyTo` is now passed to the Cloudflare send binding as a plain address or `{ email, name }` (`name` left out when not given), where before the objects were forced through a string cast and reached the binding unchanged.
- Replaced `@zp-shared/emails` with `@zp-shared/rpc` 0.4.0 as the direct dependency (nothing here imports the emails package any more, so it was removed rather than upgraded to 0.2.0). The mailer contract (`EmailRpcContract`, `EmailMessage`, `EmailAddress`, `EmailRpcSendData`) is now imported from `@zp-shared/rpc`, and the result type is its shared `RpcResult<T>` (was `EmailRpcResult<T>`); the shape on the wire is unchanged.

## 2026-10-07
- Upgraded the shared email package `@zp-shared/emails` from 0.1.5 to 0.1.6; the package now lives in the `ZP-Packages` repo and is published from there. Entry points and RPC send types are unchanged.

## 2026-09-30
- Upgraded the shared email package `@zp-shared/emails` from 0.1.3 to 0.1.5; the RPC send types the mailer uses are unchanged.

## 2026-09-13
- Inbound mail is now forwarded to a configured address after filing, and the AI agent no longer auto-drafts a reply to every new message by default (`add64d2`).

## 2026-08-28
- Added a lint, type-check, unused-code and duplicate-code gate that runs before every commit and push (`bbc79d5`).
- The default set of mailboxes created on first load no longer lists the no-reply address twice (`9d1dbae`).
- RPC sends are now filed into the sending system's own mailbox (when provisioned) instead of always landing in the shared default mailbox (`0596858`).

## 2026-08-27
- Moved the build and scripts from npm to pnpm and upgraded the main dependencies, including React Router 7 to 8 (`7f54905`, `311078d`).
- Successful RPC email sends are now copied into the Sent folder, so service-sent mail is visible in the Agent Inbox UI (`0ca42ba`).
- Added a configurable default mailbox for inbound mail and a light/dark theme toggle in the UI (`f13c00c`).
- Exposed a private `EmailMailerEntrypoint` service binding so other Workers can send mail directly, restricted to an allowlist of system sender addresses (`18f3670`, `ea0147c`, `c4e1feb`).

## 2026-04-16
- Cloudflare Access setup now accepts a full certificate URL for `TEAM_DOMAIN` and no longer requires `POLICY_AUD`/`TEAM_DOMAIN` to be hardcoded at deploy time (`0d8e52e`).
- Initial release: a self-hosted email client with an AI agent, running on Cloudflare Workers (`cff1a79`).
