#!/usr/bin/env node
// Usage: node lint/cli.js <export.docx|export.json> [--report lint-report.md]
// Exit codes: 0 = no errors (warnings allowed), 1 = one or more ERROR findings, 2 = could not run.

import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { lintFile, renderReport } from "./lint.js";

const args = process.argv.slice(2);
const reportIdx = args.indexOf("--report");
const reportPath = reportIdx >= 0 ? args[reportIdx + 1] : null;
const file = args.find((a, i) => !a.startsWith("--") && (reportIdx < 0 || i !== reportIdx + 1));

if (!file || (reportIdx >= 0 && !reportPath)) {
  console.error("usage: node lint/cli.js <export.docx|export.json> [--report lint-report.md]");
  process.exit(2);
}

let result;
try {
  result = lintFile(file);
} catch (e) {
  console.error(`lint: ${e.message}`);
  process.exit(2);
}

const report = renderReport(basename(file), result);
if (reportPath) writeFileSync(reportPath, report + "\n");
const errors = result.findings.filter(f => f.level === "ERROR").length;
const warns = result.findings.filter(f => f.level === "WARN").length;
console.log(reportPath ? report.split("\n").slice(0, 6).join("\n") + `\n\nFull report: ${reportPath}` : report);
console.error(`\n${errors ? "FAIL" : "PASS"}: ${errors} error(s), ${warns} warning(s)`);
process.exit(errors ? 1 : 0);
