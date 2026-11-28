import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { receiveEmail } from "../index";
import { captureLogLines, linesOf, type LogLine } from "../test-support/capture-console";
import type { Env } from "../types";

const MAILBOX = "inbox@example.com";
const RAW = `From: sender@example.org\r\nTo: ${MAILBOX}\r\nSubject: Quarterly secret numbers\r\nMessage-ID: <abc@example.org>\r\n\r\nThe body text.`;

function makeMessage(forward: () => Promise<void> = async () => undefined) {
	const bytes = new TextEncoder().encode(RAW);
	const raw = new ReadableStream({
		start(controller) {
			controller.enqueue(bytes);
			controller.close();
		},
	});
	return { raw, rawSize: bytes.byteLength, forward } as unknown as ForwardableEmailMessage;
}

function makeEnv(options: { createEmailFails?: boolean } = {}) {
	const audited: string[] = [];
	const env = {
		DEFAULT_MAILBOX: MAILBOX,
		FORWARD_TO: "forward@example.net",
		AUTO_DRAFT: "false",
		EMAIL_ADDRESSES: [],
		// The catch-all mailbox does not exist yet, so the first delivery creates it.
		BUCKET: { head: async () => null, put: async () => undefined },
		MAILBOX: {
			idFromName: (name: string) => ({ toString: () => `do-id-of-${name.length}` }),
			get: () => ({
				getFolders: async () => [],
				findThreadBySubject: async () => null,
				createEmail: async () => {
					if (options.createEmailFails) throw new Error("storage unavailable");
				},
			}),
		},
		AUDIT_DB: {
			prepare: () => ({
				bind: (...values: unknown[]) => ({
					run: async () => {
						audited.push(String(values.at(-1)));
						return { meta: { changes: 1 } };
					},
				}),
			}),
		},
	} as unknown as Env;
	return { env, audited };
}

const ctx = { waitUntil: () => undefined } as unknown as ExecutionContext;

describe("inbound email handler", () => {
	afterEach(() => mock.restoreAll());

	it("writes its lines under one fresh zp.request_id, with no address, subject or body", async () => {
		const lines = captureLogLines();
		const { env, audited } = makeEnv();

		await receiveEmail(makeMessage(), env, ctx);

		const [received, ...extra] = linesOf(lines, "zp.app.email.received");
		assert.equal(extra.length, 0);
		assert.equal(received?.level, "info");
		assert.equal(received?.message, "email received");
		assert.equal(received?.["zp.component"], "mailbox.inbound");
		assert.equal(received?.["zp.attachment_count"], 0);
		assert.equal(received?.["zp.forwarded"], true);
		const requestId = received?.["zp.request_id"];
		assert.match(String(requestId), /^[0-9a-f-]{36}$/);
		// The mailbox's first delivery creates it: that line and its audit entry carry the same id.
		assert.equal(linesOf(lines, "zp.app.mailbox.auto_created")[0]?.["zp.request_id"], requestId);
		assert.equal(audited.length, 1);
		assert.equal(JSON.parse(audited[0] ?? "{}").metadata.correlation_uid, requestId);
		const everything = JSON.stringify([lines, audited]);
		for (const secret of ["@", "Quarterly", "body text"]) assert.ok(!everything.includes(secret), secret);
	});

	it("logs a failure under the same request id and rethrows it", async () => {
		const lines = captureLogLines();
		const { env } = makeEnv({ createEmailFails: true });

		await assert.rejects(receiveEmail(makeMessage(), env, ctx), /storage unavailable/);

		const failed: LogLine[] = linesOf(lines, "zp.app.email.receive_failed");
		assert.equal(failed.length, 1);
		assert.equal(failed[0]?.level, "error");
		assert.equal(failed[0]?.message, "email receive failed");
		assert.equal(failed[0]?.["zp.request_id"], linesOf(lines, "zp.app.mailbox.auto_created")[0]?.["zp.request_id"]);
	});
});
