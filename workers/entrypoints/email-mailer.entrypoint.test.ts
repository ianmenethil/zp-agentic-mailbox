import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import type { EmailMessage } from "@zp-shared/rpc";
import { captureLogLines, linesOf } from "../test-support/capture-console";
import type { Env } from "../types";
import { handleRpcSend } from "./email-mailer.handler";

const baseMessage: EmailMessage = {
	to: "user@example.com",
	from: { email: "noreply@zenithpayments.support", name: "ZP" },
	subject: "Hello",
	html: "<p>Hi</p>",
};

type SentCreateArgs = {
	mailboxId: string;
	folder: string;
	email: {
		sender: string;
		recipient: string;
		cc: string | null;
		bcc: string | null;
		subject: string;
		body: string;
	};
};

function makeEnv(
	sendImpl: SendEmail["send"],
	opts: {
		defaultMailbox?: string;
		existingMailboxes?: string[];
		onCreateEmail?: (args: SentCreateArgs) => void;
		createEmailThrows?: boolean;
	} = {},
): Env {
	const existing = new Set(
		(opts.existingMailboxes ?? []).map((id) => id.toLowerCase()),
	);

	return {
		EMAIL: { send: sendImpl },
		DEFAULT_MAILBOX: opts.defaultMailbox ?? "inbox@zenithpayments.support",
		BUCKET: {
			head: async (key: string) => {
				const id = key.replace("mailboxes/", "").replace(".json", "");
				return existing.has(id.toLowerCase()) ? {} : null;
			},
		},
		MAILBOX: {
			idFromName: (name: string) => ({ name }),
			get: (id: { name: string }) => ({
				createEmail: async (
					folder: string,
					email: SentCreateArgs["email"],
				) => {
					if (opts.createEmailThrows) throw new Error("DO write failed");
					opts.onCreateEmail?.({
						mailboxId: id.name,
						folder,
						email,
					});
				},
			}),
		},
	} as unknown as Env;
}

describe("handleRpcSend", () => {
	it("allows listed from, sends, and saves a Sent copy on the allowlisted from mailbox", async () => {
		let called = false;
		const saved: SentCreateArgs[] = [];
		const env = makeEnv(
			async () => {
				called = true;
				return { messageId: "msg_123" };
			},
			{
				existingMailboxes: ["inbox@zenithpayments.support"],
				onCreateEmail: (args) => saved.push(args),
			},
		);

		const result = await handleRpcSend(env, baseMessage);

		assert.equal(called, true);
		assert.deepEqual(result, { ok: true, data: { messageId: "msg_123" } });
		assert.equal(saved.length, 1);
		assert.equal(saved[0]?.mailboxId, "noreply@zenithpayments.support");
		assert.equal(saved[0]?.folder, "sent");
		assert.equal(saved[0]?.email.sender, "noreply@zenithpayments.support");
		assert.equal(saved[0]?.email.recipient, "user@example.com");
		assert.equal(saved[0]?.email.subject, "Hello");
		assert.equal(saved[0]?.email.body, "<p>Hi</p>");
	});

	it("saves a Sent copy on the from-address mailbox for allowlisted RPC senders", async () => {
		const saved: SentCreateArgs[] = [];
		const env = makeEnv(
			async () => ({ messageId: "msg_789" }),
			{
				existingMailboxes: ["inbox@zenithpayments.support"],
				onCreateEmail: (args) => saved.push(args),
			},
		);

		const result = await handleRpcSend(env, baseMessage);

		assert.deepEqual(result, { ok: true, data: { messageId: "msg_789" } });
		assert.equal(saved.length, 1);
		assert.equal(saved[0]?.mailboxId, "noreply@zenithpayments.support");
		assert.equal(saved[0]?.folder, "sent");
	});

	it("rejects disallowed from without calling EMAIL or writing Sent", async () => {
		let called = false;
		let created = false;
		const env = makeEnv(
			async () => {
				called = true;
				return { messageId: "msg_123" };
			},
			{ onCreateEmail: () => { created = true; } },
		);

		const result = await handleRpcSend(env, {
			...baseMessage,
			from: "inbox@zenithpayments.support",
		});

		assert.equal(called, false);
		assert.equal(created, false);
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.equal(result.status, 403);
			assert.match(result.detail, /not allowed/i);
		}
	});

	it("maps sendEmail failures to 502 without writing Sent", async () => {
		let created = false;
		const env = makeEnv(
			async () => {
				throw new Error("delivery failed");
			},
			{ onCreateEmail: () => { created = true; } },
		);

		const result = await handleRpcSend(env, baseMessage);

		assert.equal(created, false);
		assert.equal(result.ok, false);
		if (!result.ok) {
			assert.equal(result.status, 502);
			assert.equal(result.detail, "delivery failed");
		}
	});

	it("still returns ok when Sent copy fails after delivery", async () => {
		const env = makeEnv(
			async () => ({ messageId: "msg_456" }),
			{ createEmailThrows: true },
		);

		const result = await handleRpcSend(env, baseMessage);
		assert.deepEqual(result, { ok: true, data: { messageId: "msg_456" } });
	});

	it("files object and mixed-array recipients in Sent by their email address", async () => {
		const saved: SentCreateArgs[] = [];
		const env = makeEnv(async () => ({ messageId: "msg_obj" }), {
			onCreateEmail: (args) => saved.push(args),
		});

		const result = await handleRpcSend(env, {
			...baseMessage,
			to: { email: "Alice@Example.com", name: "Alice" },
			cc: ["Bob@Example.com", { email: "Carol@Example.com", name: "Carol" }],
			bcc: { email: "Dave@Example.com" },
		});

		assert.deepEqual(result, { ok: true, data: { messageId: "msg_obj" } });
		assert.equal(saved.length, 1);
		assert.equal(saved[0]?.email.recipient, "alice@example.com");
		assert.equal(saved[0]?.email.cc, "bob@example.com, carol@example.com");
		assert.equal(saved[0]?.email.bcc, "dave@example.com");
	});

	it("hands object and mixed-array recipients to the send binding as bare or { email, name? } addresses", async () => {
		const sent: unknown[] = [];
		const env = makeEnv(async (message: unknown) => {
			sent.push(message);
			return { messageId: "msg_wire" };
		});

		const result = await handleRpcSend(env, {
			...baseMessage,
			to: { email: "alice@example.com", name: "Alice" },
			cc: ["bob@example.com", { email: "carol@example.com", name: "Carol" }],
			bcc: { email: "dave@example.com" },
			replyTo: { email: "help@zenithpayments.support" },
		});

		assert.deepEqual(result, { ok: true, data: { messageId: "msg_wire" } });
		assert.deepEqual(sent, [
			{
				to: { email: "alice@example.com", name: "Alice" },
				from: { email: "noreply@zenithpayments.support", name: "ZP" },
				subject: "Hello",
				html: "<p>Hi</p>",
				cc: ["bob@example.com", { email: "carol@example.com", name: "Carol" }],
				bcc: { email: "dave@example.com" },
				replyTo: { email: "help@zenithpayments.support" },
			},
		]);
	});

	it("stores null cc and bcc in Sent when they are omitted", async () => {
		const saved: SentCreateArgs[] = [];
		const env = makeEnv(async () => ({ messageId: "msg_nocc" }), {
			onCreateEmail: (args) => saved.push(args),
		});

		await handleRpcSend(env, baseMessage);

		assert.equal(saved[0]?.email.cc, null);
		assert.equal(saved[0]?.email.bcc, null);
	});

	describe("request id", () => {
		afterEach(() => mock.restoreAll());

		it("puts the caller's request id on its lines, and makes one when the caller sent none", async () => {
			const lines = captureLogLines();
			const env = makeEnv(async () => ({ messageId: "msg_id" }));

			await handleRpcSend(env, baseMessage, { requestId: "caller-request-1" });
			await handleRpcSend(env, baseMessage);

			const [fromCaller, generated] = linesOf(lines, "zp.app.rpc.email_sent");
			assert.equal(fromCaller?.["zp.request_id"], "caller-request-1");
			assert.match(String(generated?.["zp.request_id"]), /^[0-9a-f-]{36}$/);
		});

		it("logs a rejected sender without the address", async () => {
			const lines = captureLogLines();
			const env = makeEnv(async () => ({ messageId: "msg_id" }));

			await handleRpcSend(env, { ...baseMessage, from: "inbox@zenithpayments.support" });

			const [rejected] = linesOf(lines, "zp.app.rpc.email_rejected");
			assert.equal(rejected?.level, "warn");
			assert.ok(!JSON.stringify(rejected).includes("@"));
		});
	});
});
