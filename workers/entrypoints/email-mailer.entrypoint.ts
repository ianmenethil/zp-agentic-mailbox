import { WorkerEntrypoint } from "cloudflare:workers";
import type {
	EmailMessage,
	EmailRpcContract,
	EmailRpcSendData,
	RpcCallContext,
	RpcResult,
} from "@zp-worker/rpc";
import type { Env } from "../types";
import { handleRpcSend } from "./email-mailer.handler";

export class EmailMailerEntrypoint
	extends WorkerEntrypoint<Env>
	implements EmailRpcContract
{
	async send(
		message: EmailMessage,
		call?: RpcCallContext,
	): Promise<RpcResult<EmailRpcSendData>> {
		return handleRpcSend(this.env, message, call);
	}
}
