import { mock } from "node:test";

export type LogLine = Record<string, unknown>;

const LEVELS = ["debug", "info", "warn", "error"] as const;

/** Collects the lines `createLogger` prints, with the console method's level added as `level`. Call `mock.restoreAll()` after the test. */
export function captureLogLines(): LogLine[] {
	const lines: LogLine[] = [];
	for (const level of LEVELS) {
		mock.method(console, level, (line: LogLine) => {
			lines.push({ level, ...line });
		});
	}
	return lines;
}

/** The lines of one event. */
export function linesOf(lines: readonly LogLine[], eventName: string): LogLine[] {
	return lines.filter((line) => line["event.name"] === eventName);
}
