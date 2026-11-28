/**
 * Every `event.name` the Worker writes, spelled once. Each file makes its own module-scope `createLogger({ "zp.component": ... })`
 * and passes one of these as `event.name`. Never log a mail address, subject or body: a mailbox id is an address, so use message ids and counts.
 */
export const EVENTS = {
	emailReceived: "zp.app.email.received",
	emailIgnored: "zp.app.email.ignored",
	emailReceiveFailed: "zp.app.email.receive_failed",
	emailForwardFailed: "zp.app.email.forward_failed",
	emailDeliveryFailed: "zp.app.email.delivery_failed",
	emailSendFailed: "zp.app.tool.email_send_failed",
	mailboxAutoCreated: "zp.app.mailbox.auto_created",
	autoDraftTriggerFailed: "zp.app.agent.auto_draft_trigger_failed",
	autoDraftSkipped: "zp.app.agent.auto_draft_skipped",
	autoDraftFailed: "zp.app.agent.auto_draft_failed",
	agentNewEmailFailed: "zp.app.agent.new_email_failed",
	agentPreReadFailed: "zp.app.agent.pre_read_failed",
	promptInjectionScanFailed: "zp.app.ai.prompt_injection_scan_failed",
	draftVerifierFallback: "zp.app.ai.draft_verifier_fallback",
	draftVerifierFailed: "zp.app.ai.draft_verifier_failed",
	rpcEmailSent: "zp.app.rpc.email_sent",
	rpcEmailRejected: "zp.app.rpc.email_rejected",
	rpcEmailFailed: "zp.app.rpc.email_failed",
	rpcSentCopyFailed: "zp.app.rpc.sent_copy_failed",
	ssrRenderFailed: "zp.app.ssr.render_failed",
} as const;
