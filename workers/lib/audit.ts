/**
 * @file The one place the Worker writes audit entries.
 * @description
 * Only mailbox and folder changes are audited: creating, deleting or changing a mailbox (its settings include forwarding) and creating,
 * renaming or deleting a folder. Sending, replying, forwarding, deleting or moving a message is not; those are ordinary log lines.
 * Entries go to the `zp_audit` table of the shared `zp-telemetry` database (`AUDIT_DB`) through `@zp-shared/observability/audit`;
 * that table belongs to ZP-Apex-Redirector's `telemetry-db/`, and other Workers prune it.
 * An entry never holds a mail address, subject or body: a mailbox is named by its Durable Object id and the request path by its route pattern.
 */
import type { Logger } from "@zp-shared/observability";
import {
	buildAuditEntry,
	createD1AuditStore,
	recordAudit,
	type AuditActivity,
	type AuditLogFields,
} from "@zp-shared/observability/audit";
import type { Context } from "hono";
import { routePath } from "hono/route";
import { decodeJwt } from "jose";
import type { MailboxContext } from "./mailbox";

/** How long audit entries are kept, in days. Every Worker's store uses the same number as the shared `zp_audit` table's trigger. */
export const AUDIT_RETENTION_DAYS = 60;

const AUDIT_SERVICE = "zp-mailbox";
/** The actor of a change that no signed-in user made: the catch-all mailbox that the first inbound mail creates. */
export const SYSTEM_ACTOR = "email-routing";
/** The actor when the request carries no Access token, which only happens in local development where Access is not checked. */
const UNKNOWN_ACTOR = "unknown";

/** The audited changes, each with the operation name and OCSF activity it is recorded under. */
const AUDIT_ACTIONS = {
	create_mailbox: { operation: "mailbox.create", activity: "create" },
	update_mailbox_settings: { operation: "mailbox.settings.update", activity: "update" },
	delete_mailbox: { operation: "mailbox.delete", activity: "delete" },
	create_folder: { operation: "folder.create", activity: "create" },
	update_folder: { operation: "folder.update", activity: "update" },
	delete_folder: { operation: "folder.delete", activity: "delete" },
} as const satisfies Record<string, { operation: string; activity: AuditActivity }>;

/** A change that is written to the audit trail. */
export type MailboxAuditAction = keyof typeof AUDIT_ACTIONS;

/** What a change acted on. */
interface AuditTarget {
	/** The mailbox's address: it is turned into the Durable Object id and never written. */
	mailboxId: string;
	/** The folder's id (a slug of its name, never an address). */
	folderId?: string;
	/** Whether a settings change leaves forwarding on; the forwarding address itself is never written. */
	forwardingEnabled?: boolean;
}

interface AuditParams {
	db: D1Database;
	logger: Logger<AuditLogFields>;
	requestId: string;
	action: MailboxAuditAction;
	actorId: string;
	/** The mailbox's Durable Object id (`idFromName(address).toString()`), not its address. */
	mailboxUid: string;
	folderId?: string | undefined;
	forwardingEnabled?: boolean | undefined;
	/** The request to take the visitor's address, user agent and location from; none for a change that no request made. */
	request?: Request | undefined;
}

/**
 * Writes the audit entry of one change and waits for it. A failed write never fails the change, which has already happened.
 * @param params - The change, its target, the caller and the request it came from.
 */
export async function recordMailboxAudit(params: AuditParams): Promise<void> {
	const { operation, activity } = AUDIT_ACTIONS[params.action];
	const entry = buildAuditEntry(
		{
			operation,
			activity,
			outcome: "success",
			actor: { uid: params.actorId },
			resources: [
				{ type: "mailbox", uid: params.mailboxUid },
				...(params.folderId === undefined ? [] : [{ type: "folder", uid: params.folderId }]),
			],
			...(params.forwardingEnabled === undefined ? {} : { unmapped: { forwarding_enabled: params.forwardingEnabled } }),
		},
		{ service: AUDIT_SERVICE, requestId: params.requestId },
		params.request,
	);
	try {
		await recordAudit(createD1AuditStore(params.db, { retentionDays: AUDIT_RETENTION_DAYS }), entry, params.logger);
	} catch {
		// recordAudit has already logged zp.audit.write_failed at error, which opens an Issue; the change has already happened.
	}
}

/**
 * The Access subject of the request. The shared Access middleware has verified the token by the time a route runs, so only the
 * claim is read here; local development, where Access is not checked, has no token.
 */
function accessSubject(c: Context<MailboxContext>): string {
	const token = c.req.header("cf-access-jwt-assertion");
	if (token === undefined) return UNKNOWN_ACTOR;
	try {
		return decodeJwt(token).sub ?? UNKNOWN_ACTOR;
	} catch {
		return UNKNOWN_ACTOR;
	}
}

/**
 * Audits a mailbox or folder change made through an API route. The entry's request carries the route pattern, not the URL, so
 * the mailbox address in the path stays out of the entry; the method, headers and `cf` are kept for the visitor fields.
 * @param c - The route's context.
 * @param action - The change.
 * @param target - The mailbox and folder it acted on.
 */
export function auditRouteChange(c: Context<MailboxContext>, action: MailboxAuditAction, target: AuditTarget): Promise<void> {
	const { raw } = c.req;
	return recordMailboxAudit({
		db: c.env.AUDIT_DB,
		logger: c.var.logger,
		requestId: c.var.requestId,
		action,
		actorId: accessSubject(c),
		mailboxUid: c.env.MAILBOX.idFromName(target.mailboxId).toString(),
		folderId: target.folderId,
		forwardingEnabled: target.forwardingEnabled,
		request: new Request(new URL(routePath(c), raw.url), { method: raw.method, headers: raw.headers, cf: raw.cf }),
	});
}

/**
 * Whether a mailbox settings object turns forwarding on. The settings are not validated, so anything else counts as off.
 * @param settings - The settings the client sent.
 */
export function forwardingEnabled(settings: Record<string, unknown>): boolean {
	const { forwarding } = settings;
	return typeof forwarding === "object" && forwarding !== null && "enabled" in forwarding && forwarding.enabled === true;
}
