import { bindings, defineConfig, defineWorker, exports } from "cf/config";
import * as entrypoint from "./workers/app" with { type: "cf-worker" };

// The part its own Durable Object bindings refer to, so they are typed with the classes.
const self = defineWorker({
	name: "agentic-inbox",
	compatibilityDate: "2025-11-28",
	entrypoint,
	exports: {
		MailboxDO: exports.durableObject({ storage: "sqlite" }),
		EmailAgent: exports.durableObject({ storage: "sqlite" }),
		EmailMCP: exports.durableObject({ storage: "sqlite" }),
	},
});

export default defineConfig({
	worker: {
		...self,
		compatibilityFlags: [
			"nodejs_compat",
		],
		workersDev: true,
		previewUrls: true,
		// The standard block of `@zp-worker/telemetry/wrangler`, checked by `pnpm run check:observability`.
		// `invocationLogs` is off: Cloudflare's per-call log records the request URL and, for inbound mail, the recipient, which here hold mailbox addresses (`check:observability` passes `--no-invocation-logs`). The Worker logs its own events through `createLogger`.
		observability: {
			enabled: true,
			headSamplingRate: 1,
			redactQueryString: true,
			logs: {
				enabled: true,
				invocationLogs: false,
				headSamplingRate: 1,
				persist: true,
			},
			traces: {
				enabled: true,
				headSamplingRate: 0.25,
				persist: true,
			},
			issues: {
				enabled: true,
			},
		},
		domains: [
			"mail.zenithpayments.support",
		],
		env: {
			// Required in production, set on the Worker. TEAM_DOMAIN may be the base Access URL or the full /cdn-cgi/access/certs URL. The Worker fails closed outside local development without them.
			POLICY_AUD: bindings.secret(),
			TEAM_DOMAIN: bindings.secret(),
			DOMAINS: bindings.text<string>("zenithpayments.support,mail.zenithpayments.support"),
			// All inbound mail (including catch-all) is filed into this single mailbox.
			DEFAULT_MAILBOX: bindings.text<string>("inbox@zenithpayments.support"),
			// After filing, every inbound message is also forwarded here, so mail to the domain still reaches a mailbox set up in a normal client. Must be a verified Email Routing destination address, or the forward fails silently. Leave empty to disable forwarding.
			FORWARD_TO: bindings.text<string>("ian@zenithpayments.com.au"),
			// When "true", the agent drafts a reply to every message that arrives. Off by default; the chat panel still drafts on request.
			AUTO_DRAFT: bindings.text<string>("false"),
			// Home UI auto-creates these on first load.
			EMAIL_ADDRESSES: bindings.json([
				"inbox@zenithpayments.support",
				"no-reply@zenithpayments.support",
			]),
			// The shared telemetry database for audit entries (`zp_audit`). Its table and migrations belong to ZP-Apex-Redirector's `telemetry-db/`. This config has no modes, so a deploy binds the production database; local development runs on an empty emulated D1 and a failed audit write is only logged.
			AUDIT_DB: bindings.d1({
				name: "zp-telemetry",
				id: "7f8af04d-f301-4b95-ba8e-39d11333e87d",
			}),
			BUCKET: bindings.r2({
				name: "agentic-inbox",
			}),
			EMAIL: bindings.sendEmail({
				dev: {
					remote: true,
				},
			}),
			MAILBOX: bindings.durableObject({
				worker: self,
				exportName: "MailboxDO",
			}),
			EMAIL_AGENT: bindings.durableObject({
				worker: self,
				exportName: "EmailAgent",
			}),
			EMAIL_MCP: bindings.durableObject({
				worker: self,
				exportName: "EmailMCP",
			}),
			AI: bindings.ai({
				dev: {
					remote: true,
				},
			}),
			CF_VERSION_METADATA: bindings.versionMetadata(),
			// Browser error reports (`POST /api/client-errors`); without this binding every report is dropped. The namespace is account-wide, so no other Worker uses 7001.
			CLIENT_ERROR_LIMITER: bindings.rateLimit({
				namespace: "7001",
				simple: {
					limit: 10,
					period: 60,
				},
			}),
		},
	},
});
