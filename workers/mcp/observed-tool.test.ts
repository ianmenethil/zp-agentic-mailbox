import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { captureLogLines, linesOf } from "../test-support/capture-console";
import { createObservedTool } from "./observed-tool";

type Registered = (args: unknown, extra: { requestId: number }) => Promise<unknown>;

/** Registers one tool on a stand-in server and returns the callback the SDK would call for a `tools/call`. */
function register(handler: () => unknown): Registered {
	let registered: Registered | undefined;
	const server = {
		tool: (_name: string, _description: string, _shape: unknown, callback: Registered) => {
			registered = callback;
		},
	};
	createObservedTool(server as never)("list_emails", "List emails", {}, handler as never);
	assert.ok(registered);
	return registered;
}

describe("observed MCP tool", () => {
	afterEach(() => mock.restoreAll());

	it("writes one zp.mcp.request line per tool call and returns the tool's result", async () => {
		const lines = captureLogLines();
		const result = { content: [{ type: "text", text: "[]" }] };

		const answer = await register(async () => result)({ mailboxId: "inbox@example.com" }, { requestId: 7 });

		assert.equal(answer, result);
		const [line, ...rest] = linesOf(lines, "zp.mcp.request");
		assert.equal(rest.length, 0);
		assert.equal(line?.level, "info");
		assert.equal(line?.["mcp.method.name"], "tools/call");
		assert.equal(line?.["gen_ai.tool.name"], "list_emails");
		assert.equal(line?.["jsonrpc.request.id"], "7");
		// Arguments are never recorded.
		assert.ok(!JSON.stringify(line).includes("@"));
	});

	it("writes a warn line for a result with isError and an error line, then rethrows, when the tool throws", async () => {
		const lines = captureLogLines();

		await register(async () => ({ content: [], isError: true }))({}, { requestId: 1 });
		await assert.rejects(
			register(async () => {
				throw new Error("boom");
			})({}, { requestId: 2 }),
			/boom/,
		);

		const [refused, failed] = linesOf(lines, "zp.mcp.request");
		assert.equal(refused?.level, "warn");
		assert.equal(failed?.level, "error");
	});
});
