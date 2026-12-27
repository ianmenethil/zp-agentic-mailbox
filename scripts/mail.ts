// `pnpm mail`: manage the mailboxes from a terminal. Signs in through cloudflared, as a person does in the browser.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { runMailCommand } from "./mail-commands";

const APP_URL = "https://mail.zenithpayments.support";
// The app expects a browser's user agent.
const BROWSER_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const SIGN_IN_HINT = `Sign in again with: cloudflared access login ${APP_URL}`;

// MAIL_URL points the tool at a local dev server, which has no sign-in. The token only ever goes to APP_URL.
const localUrl = process.env.MAIL_URL;

function accessToken(): string {
	const readToken = () => execFileSync("cloudflared", ["access", "token", `-app=${APP_URL}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	try {
		return readToken();
	} catch {
		execFileSync("cloudflared", ["access", "login", APP_URL], { stdio: ["ignore", "ignore", "inherit"] });
		return readToken();
	}
}

let token: string | undefined;

async function request(path: string, init: RequestInit = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	headers.set("user-agent", BROWSER_USER_AGENT);
	if (!localUrl) headers.set("cf-access-token", (token ??= accessToken()));
	// A redirect means Access wants a sign-in; following it would return its login page as if it were the answer.
	const response = await fetch(new URL(path, localUrl ?? APP_URL), { ...init, headers, redirect: "manual" });
	if (response.status >= 300 && response.status < 400) throw new Error(`Not signed in. ${SIGN_IN_HINT}`);
	if (response.status === 403) throw new Error(`The app refused the request (403). ${SIGN_IN_HINT}`);
	return response;
}

async function confirm(question: string): Promise<boolean> {
	const prompt = createInterface({ input: process.stdin, output: process.stdout });
	try {
		return (await prompt.question(question)).trim() === "yes";
	} finally {
		prompt.close();
	}
}

try {
	if (localUrl && !["localhost", "127.0.0.1"].includes(new URL(localUrl).hostname)) {
		throw new Error("MAIL_URL is only for a local dev server");
	}
	await runMailCommand(process.argv.slice(2), {
		request,
		confirm,
		print: (line) => process.stdout.write(`${line}\n`),
		downloadRoot: join(homedir(), "Downloads", "mail"),
	});
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 1;
}
