<div align="center">
  <h1>Agentic Inbox</h1>
  <p><em>A self-hosted email client with an AI agent, running entirely on Cloudflare Workers</em></p>
</div>

Agentic Inbox lets you send, receive, and manage emails through a modern web interface -- all powered by your own Cloudflare account. Incoming emails arrive via [Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/), each mailbox is isolated in its own [Durable Object](https://developers.cloudflare.com/durable-objects/) with a SQLite database, and attachments are stored in [R2](https://developers.cloudflare.com/r2/).

An **AI-powered Email Agent** can read your inbox, search conversations, and draft replies -- built with the [Cloudflare Agents SDK](https://developers.cloudflare.com/agents/) and [Workers AI](https://developers.cloudflare.com/workers-ai/).

![Agentic Inbox screenshot](./demo_app.png)


Read the blog post to learn more about Cloudflare Email Service and how to use it with the Agents SDK, MCP, and from the Wrangler CLI: [Email for Agents](https://blog.cloudflare.com/email-for-agents/).

## How to setup

**Important**: Clicking the 'Deploy to Cloudflare' button is only one part of the setup. You must follow the **After deploying** steps as well. For a full step-by-step guide with screenshots, refer to this comment: 
https://github.com/cloudflare/agentic-inbox/issues/4#issuecomment-4269118513

### To set up

1. Deploy to Cloudflare. The deploy flow will automatically provision R2, Durable Objects, and Workers AI. You'll be prompted for **DOMAINS**, which is the domain (yourdomain.com) you want to receive emails for (email@yourdomain.com).

     [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cloudflare/agentic-inbox)

2. **Configure Cloudflare Access** -- Enable [one-click Cloudflare Access](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/) on your Worker under Settings > Domains & Routes. The modal will show your `POLICY_AUD` and `TEAM_DOMAIN` values. `TEAM_DOMAIN` can be either your Access team URL or the full `.../cdn-cgi/access/certs` URL. **You must set these as secrets for your Worker.**
3. **Set up Email Routing** -- In the Cloudflare dashboard, go to your domain > Email Routing and create a catch-all rule that forwards to this Worker
4. **Enable Email Service** -- The worker needs the `send_email` binding to send outbound emails. See [Email Service docs](https://developers.cloudflare.com/email-routing/email-workers/send-email-workers/)
5. **Create a mailbox** -- Visit your deployed app and create a mailbox for any address on your domain (e.g. `hello@example.com`)

### Troubleshooting Access

1. If you see `Invalid or expired Access token`, that usually means `POLICY_AUD` or `TEAM_DOMAIN` secrets are incorrect.
   * Resolution: [turn Access off and back on for the Worker to get the Access modal again](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/), then reset your Worker secrets to the latest `POLICY_AUD` and `TEAM_DOMAIN` values shown there.
2. If you see `Cloudflare Access is not configured`, this application is intentionally enforcing Cloudflare Access so your inbox is not exposed to anyone on the internet.
   * Resolution: enable Access using [one-click Cloudflare Access for Workers](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/), then set the `POLICY_AUD` and `TEAM_DOMAIN` Worker secrets from the modal values.

## Features

- **Full email client** — Send and receive emails via Cloudflare Email Routing with a rich text composer, reply/forward threading, folder organization, search, and attachments
- **Per-mailbox isolation** — Each mailbox runs in its own Durable Object with SQLite storage and R2 for attachments
- **Built-in AI agent** — Side panel with 9 email tools for reading, searching, drafting, and organising. The agent can only save drafts; it cannot send mail, so a person sends each draft from the UI
- **Auto-draft on new email** — Off by default (`AUTO_DRAFT` in `cloudflare.config.ts`). Set it to `"true"` and the agent reads each inbound email and generates a draft reply, always requiring explicit confirmation before sending
- **Forward a copy on arrival** — Set `FORWARD_TO` in `cloudflare.config.ts` to a verified Email Routing destination and every inbound message is filed in the mailbox *and* forwarded there, so domain mail still lands in a normal client. Leave it empty to disable
- **Configurable and persistent** — Custom system prompts per mailbox, persistent chat history, streaming markdown responses, and tool call visibility

## Stack

- **Frontend:** React 19, React Router v8, Tailwind CSS, Zustand, TipTap, `@cloudflare/kumo`
- **Backend:** Hono, Cloudflare Workers, Durable Objects (SQLite), R2, Email Routing
- **AI Agent:** Cloudflare Agents SDK (`AIChatAgent`), AI SDK v7, Workers AI (`@cf/zai-org/glm-4.7-flash`), `react-markdown` + `remark-gfm`
- **Auth:** Cloudflare Access JWT validation (required outside local development); Access's only login method is the Zenith auth server (ZP-Auth-Server, Generic OIDC)

## Getting Started

```bash
pnpm install
pnpm dev
```

### Configuration

1. Set your domain in `cloudflare.config.ts`
2. Create an R2 bucket named `agentic-inbox`: `cf r2 buckets create --name agentic-inbox`

### Deploy

```bash
pnpm run deploy
```

## Prerequisites

- Cloudflare account with a domain
- [Email Routing](https://developers.cloudflare.com/email-routing/) enabled for receiving
- [Email Service](https://developers.cloudflare.com/email-service/) enabled for sending
- [Workers AI](https://developers.cloudflare.com/workers-ai/) enabled (for the agent)
- [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) configured for deployed/shared environments (required in production)

Any user who passes the shared Cloudflare Access policy can access all mailboxes in this app by design. This includes the MCP server at `/mcp` -- external AI tools (Claude Code, Cursor, etc.) connected via MCP can operate on any mailbox by passing a `mailboxId` parameter. There is no per-mailbox authorization; the Cloudflare Access policy is the single trust boundary.

## Mail from the command line

`pnpm mail` reads and manages the deployed mailboxes through the app's API. It needs [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/tutorials/cli/) on the PATH and the same Access sign-in as the browser; the first command opens it.

```bash
pnpm mail latest                      # newest mail in inbox@
pnpm mail search invoice              # or --from / --subject
pnpm mail read <id>
pnpm mail download <id>               # body and attachments, into Downloads/mail
pnpm mail delete <id>                 # to Trash
pnpm mail delete <id> --forever       # for good, after you type yes
pnpm mail mailboxes                   # then add --mailbox <address>
pnpm mail help
```

The downloaded `message.html` is the sender's HTML as received: do not open one from a sender you don't trust in a browser.

## Private transactional send (RPC)

Other Cloudflare Workers can send outbound mail through this Worker **without** calling the public HTTP API or passing a Cloudflare Access JWT. Auth and similar consumers use a **service binding** to the `EmailMailerEntrypoint` entrypoint, which validates the `from` address and sends via the `send_email` binding (`env.EMAIL`).

**Entrypoint:** `EmailMailerEntrypoint` (exported from `workers/app.ts`)

**Consumer wrangler snippet** (same Cloudflare account):

```jsonc
"services": [
  {
    "binding": "EMAIL_RPC",
    "service": "agentic-inbox",
    "entrypoint": "EmailMailerEntrypoint"
  }
]
```

Call from the consumer with `@zp/email/send`:

```ts
import { sendEmail, rpcTransport } from "@zp/email/send";

await sendEmail(
  { to, from, subject, html, text },
  rpcTransport(env.EMAIL_RPC),
);
```

**Allowed `from` addresses (RPC allowlist):** `noreply@zenithpayments.support`, `no-reply@zenithpayments.support` (see `workers/lib/rpc-send-policy.ts`). This list is separate from mailbox UI `validateSender()` rules.

**Sent folder:** Successful RPC sends are copied into **Sent** on the **from-address mailbox** for allowlisted system senders (`no-reply@`, `noreply@`). Other senders use their own mailbox when provisioned; otherwise the copy falls back to `DEFAULT_MAILBOX` (`inbox@zenithpayments.support`).

**Access ≠ RPC auth:** Cloudflare Access protects the Agent Mailbox UI, API, and MCP over HTTP. Service-binding RPC is Worker-to-Worker inside your account and does not use Access JWTs. Deploy `agentic-inbox` with `EmailMailerEntrypoint` **before** binding consumers (e.g. Auth `EMAIL_RPC`).

## Architecture

```
┌──────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   Browser    │────>│  Hono Worker     │────>│  MailboxDO      │
│  React SPA   │     │  (API + SSR)     │     │  (SQLite + R2)  │
│  Agent Panel │     │                  │     └─────────────────┘
└──────┬───────┘     │  /agents/* ──────┼────>┌─────────────────┐
       │             │                  │     │  EmailAgent DO  │
       │ WebSocket   │                  │     │  (AIChatAgent)  │
       └─────────────┤                  │     │  9 email tools  │
                     │                  │────>│  Workers AI     │
                     └──────────────────┘     └─────────────────┘
```

## More documentation

- [CLAUDE.md](CLAUDE.md) — commands, structure and gotchas for working in this repository (`AGENTS.md` links to it)
- [CHANGELOG.md](CHANGELOG.md) — notable changes, newest first

## License

Apache 2.0 -- see [LICENSE](LICENSE).
