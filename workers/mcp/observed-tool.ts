/**
 * @file The one place the MCP server calls `observeMcpRequest`.
 * @description
 * Every tool is registered through {@link createObservedTool}, so each `tools/call` gets one span and one `zp.mcp.request` line
 * (a result with `isError: true` is a `warn` line, a throw an `error` line). Tool arguments and results are never recorded. The
 * Durable Object has no `Request`, so the visitor fields are empty, and the Access subject never reaches it, so there is no `user.id`.
 */
import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { CallToolResult, ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import type { ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { createLogger } from "@zp-shared/observability";
import { observeMcpRequest, type McpLogFields } from "@zp-shared/observability/mcp";

const logger = createLogger<McpLogFields>({ "zp.component": "mailbox.mcp" });

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;
type PlainHandler = (args: unknown, extra: Extra) => CallToolResult | Promise<CallToolResult>;

/**
 * Binds a tool registrar to `server.tool` that runs every handler inside `observeMcpRequest`.
 * @param server - The MCP server the tools are registered on.
 * @returns `tool(name, description, shape, handler)`, with the signature of `server.tool`.
 */
export function createObservedTool(server: Pick<McpServer, "tool">) {
	return function tool<Shape extends ZodRawShapeCompat>(name: string, description: string, shape: Shape, handler: ToolCallback<Shape>): void {
		// The SDK types the callback by the shape, which a generic cannot call; the cast only forgets the argument type.
		const call = handler as unknown as PlainHandler;
		const observed = (args: unknown, extra: Extra) =>
			observeMcpRequest({ logger, method: "tools/call", toolName: name, requestId: extra.requestId }, () => call(args, extra));
		server.tool(name, description, shape, observed as unknown as ToolCallback<Shape>);
	};
}
