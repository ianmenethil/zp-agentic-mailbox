// Commands of `pnpm mail`. They call the app's own HTTP API; scripts/mail.ts supplies the signed-in transport.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Attachment, Email, Mailbox } from "../app/types";
import { Folders } from "../shared/folders";
import { decodeHtmlEntities } from "../shared/html-entities";
import { stripHtmlToText } from "../workers/lib/email-helpers";

const DEFAULT_MAILBOX = "inbox@zenithpayments.support";

const MAIL_USAGE = `Usage: pnpm mail <command> [options]

  mailboxes                 list the mailboxes
  latest                    newest mail in a folder
  search <text>             find mail by text (or use --from / --subject)
  read <id>                 show one email as text
  download <id>             save the body and attachments
  delete <id>               move an email to Trash
  delete <id> --forever     remove it for good, after you type yes

Options:
  --mailbox <address>       default ${DEFAULT_MAILBOX}
  --folder <name>           inbox (default for latest), sent, draft, archive, trash, spam
  --limit <number>          rows to show, default 20
  --from <text>             search: sender
  --subject <text>          search: subject
  --out <directory>         download: where to save, default Downloads/mail`;

export interface MailCliIo {
	request(path: string, init?: RequestInit): Promise<Response>;
	confirm(question: string): Promise<boolean>;
	print(line: string): void;
	downloadRoot: string;
}

// Mail is untrusted: escape sequences and text-direction overrides in it must not reach the terminal.
const terminalSafe = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");

/** The body as readable lines, with link addresses kept. */
export function emailBodyText(body: string): string {
	if (!/<(?:!doctype|html|body|div|p|br|table|a|span|ul|ol|h[1-6])(?=[\s/>])/i.test(body)) return body.trim();
	return body
		.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, "")
		.replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, "$2 [$1]")
		.split(/<br\s*\/?>|<\/(?:p|div|li|tr|table|h[1-6])>/i)
		.map((block) => decodeHtmlEntities(stripHtmlToText(block)).trim())
		.filter(Boolean)
		.join("\n");
}

/** A sender chooses attachment names, so keep only a plain file name. */
export function safeFileName(name: string): string {
	const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(-150);
	if (!cleaned) return "attachment";
	return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

export async function runMailCommand(argv: string[], io: MailCliIo): Promise<void> {
	const { positionals, values } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			mailbox: { type: "string", default: DEFAULT_MAILBOX },
			folder: { type: "string" },
			limit: { type: "string", default: "20" },
			from: { type: "string" },
			subject: { type: "string" },
			out: { type: "string" },
			forever: { type: "boolean" },
			help: { type: "boolean" },
		},
	});
	const [command = "help", argument] = positionals;
	const print = (text: string) => io.print(terminalSafe(text));
	const mailboxPath = `/api/v1/mailboxes/${encodeURIComponent(values.mailbox)}`;
	const emailPath = (id: string) => `${mailboxPath}/emails/${encodeURIComponent(id)}`;

	async function call(path: string, init?: RequestInit): Promise<Response> {
		const response = await io.request(path, init);
		if (response.ok) return response;
		const reason = await response.json().then((body) => (body as { error?: string; detail?: string }).error ?? (body as { detail?: string }).detail, () => undefined);
		throw new Error(`The app answered ${response.status}${reason ? `: ${reason}` : ""}`);
	}
	const getJson = async <T>(path: string) => (await call(path)).json() as Promise<T>;

	function requireId(): string {
		if (!argument) throw new Error(`${command} needs an email id`);
		return argument;
	}

	async function printList(path: string, query: Record<string, string | undefined>) {
		const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])));
		const { emails, totalCount } = await getJson<{ emails: Email[]; totalCount: number }>(`${path}?${params}`);
		for (const email of emails) {
			print(`${email.read ? " " : "*"} ${new Date(email.date).toLocaleString()}  ${email.sender}`);
			print(`  ${email.subject || "(no subject)"}`);
			print(`  id ${email.id}`);
		}
		print(`${emails.length} of ${totalCount} (* = unread)`);
	}

	if (values.help || command === "help") return print(MAIL_USAGE);

	if (command === "mailboxes") {
		for (const mailbox of await getJson<Mailbox[]>("/api/v1/mailboxes")) print(mailbox.email);
		return;
	}

	if (command === "latest") {
		return printList(`${mailboxPath}/emails`, { folder: values.folder ?? Folders.INBOX, limit: values.limit });
	}

	if (command === "search") {
		if (!argument && !values.from && !values.subject) throw new Error("search needs some text, --from or --subject");
		return printList(`${mailboxPath}/search`, { query: argument, from: values.from, subject: values.subject, folder: values.folder, limit: values.limit });
	}

	if (command === "read") {
		const email = await getJson<Email>(emailPath(requireId()));
		print(`From:    ${email.sender}`);
		print(`To:      ${email.recipient}`);
		if (email.cc) print(`Cc:      ${email.cc}`);
		print(`Date:    ${new Date(email.date).toLocaleString()}`);
		print(`Subject: ${email.subject}`);
		for (const attachment of email.attachments ?? []) print(`File:    ${attachment.filename} (${attachment.size} bytes)`);
		return print(`\n${emailBodyText(email.body ?? "")}`);
	}

	if (command === "download") {
		const email = await getJson<Email>(emailPath(requireId()));
		const directory = join(values.out ?? io.downloadRoot, safeFileName(email.id));
		await mkdir(directory, { recursive: true });
		const body = email.body ?? "";
		await writeFile(join(directory, /<[a-z!]/i.test(body) ? "message.html" : "message.txt"), body);
		await writeFile(join(directory, "email.json"), JSON.stringify(email, null, 2));
		const attachments: Attachment[] = email.attachments ?? [];
		if (attachments.length > 0) await mkdir(join(directory, "attachments"), { recursive: true });
		const taken = new Set<string>();
		for (const [index, attachment] of attachments.entries()) {
			let fileName = safeFileName(attachment.filename);
			if (taken.has(fileName.toLowerCase())) fileName = `${index + 1}-${fileName}`;
			taken.add(fileName.toLowerCase());
			const response = await call(`${emailPath(email.id)}/attachments/${encodeURIComponent(attachment.id)}`);
			await writeFile(join(directory, "attachments", fileName), Buffer.from(await response.arrayBuffer()));
		}
		return print(`Saved to ${directory} (${attachments.length} attachment(s))`);
	}

	if (command === "delete") {
		const email = await getJson<Email>(emailPath(requireId()));
		const label = `"${email.subject || "(no subject)"}" from ${email.sender}`;
		if (!values.forever) {
			if (email.folder_id === Folders.TRASH) return print(`Already in Trash: ${label}. Add --forever to remove it for good.`);
			await call(`${emailPath(email.id)}/move`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ folderId: Folders.TRASH }),
			});
			return print(`Moved to Trash: ${label}`);
		}
		if (!(await io.confirm(terminalSafe(`Remove ${label} and its attachments for good? This cannot be undone. Type yes: `)))) {
			return print("Nothing was deleted.");
		}
		await call(emailPath(email.id), { method: "DELETE" });
		return print(`Removed for good: ${label}`);
	}

	throw new Error(`Unknown command "${command}". Run: pnpm mail help`);
}
