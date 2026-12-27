import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { emailBodyText, runMailCommand, safeFileName } from "./mail-commands";

const EMAIL = { id: "e1", sender: "a@example.com", recipient: "b@example.com", subject: "Hello\u001b[2J", date: "2026-01-02T03:04:05.000Z", folder_id: "inbox", body: "<p>Hi</p>" };

async function run(argv: string[], { email = {}, confirmed = false, downloadRoot = "" } = {}) {
	const calls: string[] = [];
	const lines: string[] = [];
	await runMailCommand(argv, {
		request: async (path, init) => {
			calls.push(`${init?.method ?? "GET"} ${path.replace(/^\/api\/v1\/mailboxes\/[^/]+/, "")}`);
			if (path.includes("/attachments/")) return new Response("file body");
			return Response.json({ ...EMAIL, ...email });
		},
		confirm: async () => confirmed,
		print: (line) => lines.push(line),
		downloadRoot,
	});
	return { calls, output: lines.join("\n") };
}

describe("pnpm mail", () => {
	it("delete moves to Trash and removes nothing", async () => {
		const { calls } = await run(["delete", "e1"]);
		assert.deepEqual(calls, ["GET /emails/e1", "POST /emails/e1/move"]);
	});

	it("delete leaves an email already in Trash alone", async () => {
		const { calls } = await run(["delete", "e1"], { email: { folder_id: "trash" } });
		assert.deepEqual(calls, ["GET /emails/e1"]);
	});

	it("delete --forever removes only after a yes", async () => {
		assert.deepEqual((await run(["delete", "e1", "--forever"])).calls, ["GET /emails/e1"]);
		assert.deepEqual((await run(["delete", "e1", "--forever"], { confirmed: true })).calls, ["GET /emails/e1", "DELETE /emails/e1"]);
	});

	it("refuses an unknown command or option instead of guessing", async () => {
		await assert.rejects(run(["destroy", "e1"]), /Unknown command/);
		await assert.rejects(run(["delete", "e1", "--forevr"]), /forevr/);
	});

	it("keeps escape sequences from a sender off the terminal", async () => {
		const { output } = await run(["read", "e1"]);
		assert.ok(!output.includes("\u001b"));
		assert.match(output, /Subject: Hello\[2J/);
	});

	it("shows HTML as lines with link addresses, and leaves plain text alone", () => {
		assert.equal(emailBodyText('<style>p{}</style><p>A &amp; B</p><div><a href="https://example.com/x">Open</a></div>'), "A & B\nOpen [https://example.com/x]");
		assert.equal(emailBodyText("line one\nsee <https://example.com>"), "line one\nsee <https://example.com>");
	});

	it("keeps an attachment name inside the download folder", async () => {
		assert.equal(safeFileName("../../evil.txt"), ".._.._evil.txt");
		assert.equal(safeFileName(".."), "attachment");
		assert.equal(safeFileName("CON.txt"), "_CON.txt");
		const downloadRoot = await mkdtemp(join(tmpdir(), "mail-cli-"));
		const attachments = [{ id: "a1", filename: "../x.txt" }, { id: "a2", filename: "../x.txt" }];
		await run(["download", "e1"], { email: { attachments }, downloadRoot });
		assert.deepEqual((await readdir(join(downloadRoot, "e1", "attachments"))).sort(), [".._x.txt", "2-.._x.txt"].sort());
		assert.equal(await readFile(join(downloadRoot, "e1", "message.html"), "utf8"), "<p>Hi</p>");
	});
});
