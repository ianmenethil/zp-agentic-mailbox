// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { routeAgentRequest } from "agents";
import { createZpApp } from "@zp-shared/hono-app";
import { createCloudflareAccessMiddleware } from "@zp-shared/hono-app/cloudflare-access";
import { configureLogger } from "@zp-shared/observability";
import { handleClientErrors } from "@zp-shared/observability/client-errors/server";
import { setActiveSpanAttributes } from "@zp-shared/observability/tracing";
import {
	RouterContextProvider,
	createContext,
	createRequestHandler,
} from "react-router";
import { app as apiApp, receiveEmail } from "./index";
import { EmailMCP } from "./mcp";
import { CLIENT_ERRORS_PATH, CLIENT_ERROR_SURFACE } from "../shared/client-errors";
import type { Env } from "./types";

export { MailboxDO } from "./durableObject";
export { EmailAgent } from "./agent";
export { EmailMCP } from "./mcp";
export { EmailMailerEntrypoint } from "./entrypoints/email-mailer.entrypoint";

// At module scope, so the `email()` handler, which never passes through the request middleware, writes at the app's level too.
// Invocation logs are off in wrangler.jsonc: the app writes the events itself.
configureLogger("info");

export const cloudflareContext = createContext<{
	env: Env;
	ctx: ExecutionContext;
}>();

const requestHandler = createRequestHandler(
	() => import("virtual:react-router/server-build"),
	import.meta.env.MODE,
);

// Main app that wraps the API and adds React Router fallback. The factory registers, in order, the problem-details error handler, the
// request id, the request logger (a line for every failed request, so Access rejections are logged, and for every request that
// changes something; a read that works leaves none) and the problem-details 404.
// The request's root span then carries the request id, route, status code and address.
const app = createZpApp<{ Bindings: Env }>({
	logger: {
		level: () => "info",
		request: {
			setSpanAttributes: setActiveSpanAttributes,
			shouldLog: (method) => method !== "GET" && method !== "HEAD" && method !== "OPTIONS",
		},
	},
	// Browsers reach this Worker on `mail.zenithpayments.support`, so it makes its own id and never trusts one a visitor sends.
	requestId: { reuseInboundId: false },
	problems: { typeBase: "https://mail.zenithpayments.support/problems" },
});

// Cloudflare Access JWT validation (production only; the shared check has no development switch).
// Authorization model note: once a teammate passes the shared Cloudflare
// Access policy, they can access all mailboxes in this app by design.
if (!import.meta.env.DEV) app.use("*", createCloudflareAccessMiddleware());

// Browser error reports from the SPA (`installBrowserErrorReporter` in `app/entry.client.tsx`), behind Access like the rest.
app.post(CLIENT_ERRORS_PATH, (c) =>
	handleClientErrors(c.req.raw, { rateLimiter: c.env.CLIENT_ERROR_LIMITER, allowedSurfaces: [CLIENT_ERROR_SURFACE] }),
);

// MCP server endpoint — used by AI coding tools (ProtoAgent, Claude Code, Cursor, etc.)
// Must be before API routes and React Router catch-all
const mcpHandler = EmailMCP.serve("/mcp", { binding: "EMAIL_MCP" });
app.all("/mcp", async (c) => {
	return mcpHandler.fetch(c.req.raw, c.env, c.executionCtx as ExecutionContext);
});
app.all("/mcp/*", async (c) => {
	return mcpHandler.fetch(c.req.raw, c.env, c.executionCtx as ExecutionContext);
});

// Mount the API routes
app.route("/", apiApp);

// Agent WebSocket routing - must be before React Router catch-all
app.all("/agents/*", async (c) => {
	const response = await routeAgentRequest(c.req.raw, c.env);
	if (response) return response;
	return c.text("Agent not found", 404);
});

// React Router catch-all: serves the SPA for all non-API routes
app.all("*", (c) => {
	const loadContext = new RouterContextProvider();
	loadContext.set(cloudflareContext, {
		env: c.env,
		ctx: c.executionCtx as ExecutionContext,
	});
	return requestHandler(c.req.raw, loadContext);
});

// Export the Hono app as the default export with an email handler
export default {
	fetch: app.fetch,
	// Logs its own lines under its own `zp.request_id` and rethrows a failure, so Email Routing can retry or bounce the message.
	email: receiveEmail,
};
