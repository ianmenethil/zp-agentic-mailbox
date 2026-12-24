import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, describe, it, mock } from "node:test";
import { ZP_HEADERS } from "@zp-shared/headers";
import { createZpApp } from "@zp-shared/hono-app";
import { app as mailboxApi } from "../index";
import { toolUpdateDraft } from "./tools";
import { captureLogLines, linesOf } from "../test-support/capture-console";
import type { Env } from "../types";

const ADDRESS = "alice@example.com";
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** An Access token as the middleware would have verified it; only its `sub` claim is read. */
const ACCESS_TOKEN = `${encode({ alg: "RS256" })}.${encode({ sub: "user-123" })}.signature`;
const HEADERS = { "content-type": "application/json", "cf-access-jwt-assertion": ACCESS_TOKEN, "cf-connecting-ip": "203.0.113.9" };

interface Insert {
	sql: string;
	values: unknown[];
}

function makeEnv(options: { mailboxExists?: boolean; auditFails?: boolean } = {}) {
	const inserts: Insert[] = [];
	const saved: string[] = [];
	const mailbox = {
		getFolders: async () => [],
		createFolder: async (id: string, name: string) => ({ id, name }),
		updateFolder: async (id: string, name: string) => ({ id, name }),
		deleteFolder: async () => true,
		deleteEmail: async () => [],
		moveEmail: async () => true,
	};
	const env = {
		EMAIL_ADDRESSES: [],
		BUCKET: {
			head: async () => ((options.mailboxExists ?? true) ? {} : null),
			put: async (key: string) => void saved.push(key),
			delete: async () => undefined,
		},
		// A Durable Object id is a hash of the name, as `idFromName(...).toString()` is.
		MAILBOX: {
			idFromName: (name: string) => ({ toString: () => createHash("sha256").update(name).digest("hex") }),
			get: () => mailbox,
		},
		AUDIT_DB: {
			prepare: (sql: string) => ({
				bind: (...values: unknown[]) => ({
					run: async () => {
						if (options.auditFails) throw new Error("D1 unavailable");
						inserts.push({ sql, values });
						return { meta: { changes: 1 } };
					},
				}),
			}),
		},
	} as unknown as Env;
	return { env, inserts, saved };
}

/** The real mailbox API mounted under the shared app factory, as `workers/app.ts` does. */
function request(env: Env, path: string, method: string, body?: object) {
	const root = createZpApp<{ Bindings: Env }>({
		logger: { level: () => "info" },
		problems: { typeBase: "https://mail.example.test/problems" },
	});
	root.route("/", mailboxApi);
	return root.request(path, { method, headers: HEADERS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
}

const entryOf = (insert: Insert | undefined) => JSON.parse(String(insert?.values.at(-1))) as Record<string, any>;

describe("audit of mailbox and folder changes", () => {
	afterEach(() => mock.restoreAll());

	it("records a settings change under the route pattern and the mailbox's id, with no address anywhere", async () => {
		captureLogLines();
		const { env, inserts } = makeEnv();
		const settings = { forwarding: { enabled: true, email: "forward-here@example.com" } };

		const res = await request(env, `/api/v1/mailboxes/${ADDRESS}`, "PUT", { settings });

		assert.equal(res.status, 200);
		assert.equal(inserts.length, 1);
		// Everything the database receives: the SQL, every bound value and the whole entry.
		assert.ok(!JSON.stringify(inserts[0]).includes("@"));
		const entry = entryOf(inserts[0]);
		assert.equal(entry.api.operation, "mailbox.settings.update");
		assert.equal(entry.actor.user.uid, "user-123");
		assert.equal(entry.src_endpoint.ip, "203.0.113.9");
		assert.equal(entry.http_request.url.path, "/api/v1/mailboxes/:mailboxId");
		assert.equal(entry.metadata.correlation_uid, res.headers.get(ZP_HEADERS.requestId));
		assert.deepEqual(entry.resources, [{ type: "mailbox", uid: createHash("sha256").update(ADDRESS).digest("hex") }]);
		assert.deepEqual(entry.unmapped, { forwarding_enabled: true });
	});

	it("records a mailbox creation and a folder deletion", async () => {
		captureLogLines();
		const created = makeEnv({ mailboxExists: false });
		await request(created.env, "/api/v1/mailboxes", "POST", { email: "new@example.com", name: "New" });
		const folder = makeEnv();
		await request(folder.env, `/api/v1/mailboxes/${ADDRESS}/folders/archive`, "DELETE");

		assert.equal(entryOf(created.inserts[0]).api.operation, "mailbox.create");
		const deletion = entryOf(folder.inserts[0]);
		assert.equal(deletion.api.operation, "folder.delete");
		assert.equal(deletion.resources[1].uid, "archive");
		assert.ok(!JSON.stringify([created.inserts, folder.inserts]).includes("@"));
	});

	it("does not record deleting or moving a message", async () => {
		captureLogLines();
		const { env, inserts } = makeEnv();

		await request(env, `/api/v1/mailboxes/${ADDRESS}/emails/abc`, "DELETE");
		await request(env, `/api/v1/mailboxes/${ADDRESS}/emails/abc/move`, "POST", { folderId: "trash" });

		assert.equal(inserts.length, 0);
	});

	it("leaves the change in place and logs zp.audit.write_failed when the audit write fails", async () => {
		const lines = captureLogLines();
		const { env, saved } = makeEnv({ auditFails: true });

		const res = await request(env, `/api/v1/mailboxes/${ADDRESS}`, "PUT", { settings: {} });

		assert.equal(res.status, 200);
		assert.equal(saved.length, 1);
		const failures = linesOf(lines, "zp.audit.write_failed");
		assert.equal(failures.length, 1);
		assert.equal(failures[0]?.level, "error");
		assert.equal(failures[0]?.["zp.audit.operation"], "mailbox.settings.update");
	});
});

describe("replacing a draft never deletes another message", () => {
	afterEach(() => mock.restoreAll());

	/** The mailbox of `makeEnv`, holding one message `m1` in the given folder, with its delete and create calls recorded. */
	function envWithMessage(folder_id: string) {
		const { env } = makeEnv();
		const deleteEmail = mock.fn(async () => []);
		const createEmail = mock.fn(async () => undefined);
		const stub = env.MAILBOX.get(env.MAILBOX.idFromName(ADDRESS));
		Object.assign(stub, { getEmail: async (id: string) => (id === "m1" ? { id, folder_id, body: "" } : null), deleteEmail, createEmail });
		return { env, deleteEmail, createEmail };
	}

	const save = (env: Env, draft_id: string) => request(env, `/api/v1/mailboxes/${ADDRESS}/drafts`, "POST", { body: "text", draft_id });

	it("refuses to save a draft over a message that is not a draft", async () => {
		captureLogLines();
		const { env, deleteEmail, createEmail } = envWithMessage("inbox");

		const res = await save(env, "m1");

		assert.equal(res.status, 409);
		assert.equal(deleteEmail.mock.callCount(), 0);
		assert.equal(createEmail.mock.callCount(), 0);
	});

	it("replaces a draft, and saves a new one when the old draft is gone", async () => {
		captureLogLines();
		const existing = envWithMessage("draft");
		const gone = envWithMessage("draft");

		assert.equal((await save(existing.env, "m1")).status, 201);
		assert.equal((await save(gone.env, "removed")).status, 201);

		assert.deepEqual(existing.deleteEmail.mock.calls.map((call) => call.arguments), [["m1"]]);
		assert.equal(gone.createEmail.mock.callCount(), 1);
	});

	it("refuses to update a message that is not a draft through the draft tool", async () => {
		captureLogLines();
		const { env, deleteEmail } = envWithMessage("inbox");

		const outcome = await toolUpdateDraft(env, ADDRESS, { draftId: "m1", bodyHtml: "<p>new</p>" });

		assert.ok("error" in outcome);
		assert.equal(deleteEmail.mock.callCount(), 0);
	});
});
