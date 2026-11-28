import type {
	EmailAddress,
	EmailMessage,
	EmailRpcSendData,
	RpcCallContext,
	RpcResult,
} from "@zp-shared/rpc";
import { createLogger, ZP_REQUEST_ID, type RequestLogFields } from "@zp-shared/observability";
import { Folders } from "../../shared/folders";
import { EVENTS } from "../lib/log";
import { sendEmail } from "../email-sender";
import {
	generateMessageId,
	getMailboxStub,
} from "../lib/email-helpers";
import {
	DEFAULT_RPC_ALLOWED_FROM,
	assertRpcSenderAllowed,
	normalizeFromEmail,
} from "../lib/rpc-send-policy";
import { resolveRpcSentMailbox } from "../lib/rpc-sent-mailbox";
import type { Env } from "../types";

const logger = createLogger<RequestLogFields>({ "zp.component": "mailbox.rpc" });

function addressListToString(
	value: EmailAddress | EmailAddress[] | undefined,
): string | null {
	if (value == null) return null;
	const list = Array.isArray(value) ? value : [value];
	return list
		.map((a) => (typeof a === "string" ? a : a.email))
		.join(", ")
		.toLowerCase();
}

/**
 * Persist an RPC send into Sent so outbound mail is visible in the inbox UI.
 * Uses the from-address mailbox when provisioned; otherwise DEFAULT_MAILBOX.
 */
async function saveRpcSendToSent(
	env: Env,
	message: EmailMessage,
	fromEmail: string,
	deliveryMessageId: string,
): Promise<void> {
	const mailboxId = await resolveRpcSentMailbox(env, fromEmail);
	const fromDomain = fromEmail.split("@")[1];
	if (!fromDomain) return;

	const { messageId, outgoingMessageId } = generateMessageId(fromDomain);
	const stub = getMailboxStub(env, mailboxId);
	const toStr = addressListToString(message.to) ?? "";

	await stub.createEmail(
		Folders.SENT,
		{
			id: messageId,
			subject: message.subject,
			sender: fromEmail,
			recipient: toStr,
			cc: addressListToString(message.cc),
			bcc: addressListToString(message.bcc),
			date: new Date().toISOString(),
			body: message.html || message.text || "",
			in_reply_to: null,
			email_references: null,
			thread_id: messageId,
			message_id: deliveryMessageId || outgoingMessageId,
		},
		[],
	);
}

export async function handleRpcSend(
	env: Env,
	message: EmailMessage,
	call?: RpcCallContext,
	allowedFrom: readonly string[] = DEFAULT_RPC_ALLOWED_FROM,
): Promise<RpcResult<EmailRpcSendData>> {
	// An RPC call carries no headers: the caller's id travels in `call`, and a call without one gets its own.
	const log = logger.with({ [ZP_REQUEST_ID]: call?.requestId ?? crypto.randomUUID() });
	try {
		assertRpcSenderAllowed(message.from, allowedFrom);
		if (!message.subject?.trim()) {
			return { ok: false, status: 400, detail: "subject is required" };
		}
		if (!message.html && !message.text) {
			return {
				ok: false,
				status: 400,
				detail: "html and/or text is required",
			};
		}

		const fromEmail = normalizeFromEmail(message.from);
		const result = await sendEmail(env.EMAIL, {
			to: message.to,
			from: message.from,
			subject: message.subject,
			html: message.html,
			text: message.text,
			cc: message.cc,
			bcc: message.bcc,
			replyTo: message.replyTo,
			headers: message.headers,
		});

		try {
			await saveRpcSendToSent(env, message, fromEmail, result.messageId);
		} catch (e) {
			log.error("rpc sent copy failed", {
				"event.name": EVENTS.rpcSentCopyFailed,
				"zp.message_id": result.messageId,
				error: e,
			});
		}

		log.info("rpc email sent", { "event.name": EVENTS.rpcEmailSent, "zp.message_id": result.messageId });
		return { ok: true, data: { messageId: result.messageId } };
	} catch (e) {
		const detail = e instanceof Error ? e.message : String(e);
		const status = /not allowed/i.test(detail) ? 403 : 502;
		// The not-allowed message carries the sender's address, so only the reason is logged for it.
		if (status === 403) log.warn("rpc email rejected", { "event.name": EVENTS.rpcEmailRejected, "zp.status": status, "zp.reason": "sender_not_allowed" });
		else log.error("rpc email failed", { "event.name": EVENTS.rpcEmailFailed, "zp.status": status, error: e });
		return { ok: false, status, detail };
	}
}
