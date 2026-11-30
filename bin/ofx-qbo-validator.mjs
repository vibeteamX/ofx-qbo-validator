#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { COMMON_INTU_BIDS, repairToQbo, validateOfxQbo } from '../src/index.mjs';

const args = process.argv.slice(2);

function printHelp() {
  console.log(`ofx-qbo-validator v1.0.0
Offline QuickBooks .QBO / Quicken .QFX / OFX validator & OL-221 auto-repair CLI.

Usage:
  ofx-qbo-validator <file.qbo|file.qfx|file.ofx> [options]
  ofx-qbo-validator --list-bids

Options:
  --fix                Write a repaired QuickBooks OFX 1.0.2 .QBO file
  --out <path>         Custom output path when using --fix (default: <name>.repaired.qbo)
  --bid <numeric_id>   Override <INTU.BID> when repairing (default: keep valid or use 3000)
  --json               Output machine-readable JSON report
  --list-bids          Print built-in INTU.BID reference table
  -h, --help           Show this help message

Prefer a zero-upload browser UI? Open https://localbankcsv.com/qfx-reader`);
}

if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
  printHelp();
  process.exit(0);
}

if (args.includes('--list-bids')) {
  console.log('INTU.BID\tCountry\tBank');
  for (const [bid, info] of Object.entries(COMMON_INTU_BIDS)) {
    console.log(`${bid}\t\t${info.country}\t${info.bank}`);
  }
  process.exit(0);
}

let filePath = null;
let shouldFix = false;
let outPath = null;
let bidOverride = undefined;
let asJson = false;

for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--fix') {
    shouldFix = true;
  } else if (a === '--json') {
    asJson = true;
  } else if (a === '--out') {
    outPath = args[++i];
  } else if (a === '--bid') {
    bidOverride = args[++i];
  } else if (!a.startsWith('-') && !filePath) {
    filePath = a;
  }
}

if (!filePath) {
  console.error('Error: Please provide a path to a .qbo, .qfx, or .ofx file.');
  process.exit(2);
}

if (!fs.existsSync(filePath)) {
  console.error(`Error: File not found: ${filePath}`);
  process.exit(2);
}

const content = fs.readFileSync(filePath, 'utf8');
const result = validateOfxQbo(content);

let writtenOutput = null;
if (shouldFix) {
  const repaired = repairToQbo(content, { intuBid: bidOverride });
  const parsedPath = path.parse(filePath);
  writtenOutput = outPath || path.join(parsedPath.dir || '.', `${parsedPath.name}.repaired.qbo`);
  fs.writeFileSync(writtenOutput, repaired, 'utf8');
}

if (asJson) {
  console.log(
    JSON.stringify(
      {
        file: filePath,
        valid: result.valid,
        errorCount: result.errorCount,
        warningCount: result.warningCount,
        summary: result.summary,
        issues: result.issues,
        repairedOutput: writtenOutput,
      },
      null,
      2
    )
  );
  process.exit(result.valid || shouldFix ? 0 : 1);
}

console.log(`\nFile: ${filePath}`);
console.log(
  `Format: ${result.summary.format} | Account: ${result.summary.accountType ?? 'UNKNOWN'} | Currency: ${result.summary.currency ?? 'MISSING'}`
);
console.log(
  `INTU.BID: ${result.summary.intuBid ?? 'MISSING'}${result.summary.intuBank ? ` (${result.summary.intuBank})` : ''}`
);
console.log(
  `Transactions: ${result.summary.transactionCount} | Credits: +${result.summary.totalCredits.toFixed(2)} | Debits: -${result.summary.totalDebits.toFixed(2)} | Net: ${result.summary.netChange.toFixed(2)}`
);

if (result.issues.length === 0) {
  console.log('\nPASS: 0 errors, 0 warnings. Ready for QuickBooks Web Connect import.');
} else {
  console.log(`\nDiagnostics: ${result.errorCount} error(s), ${result.warningCount} warning(s)\n`);
  for (const issue of result.issues) {
    const tag = issue.severity === 'error' ? '[ERROR]' : '[WARN] ';
    const loc = issue.line ? `line ${issue.line}` : 'header';
    console.log(`${tag} ${issue.code} (${loc}, ${issue.field ?? 'file'})`);
    console.log(`        ${issue.message}`);
    console.log(`        Fix: ${issue.fixHint}`);
  }
}

if (writtenOutput) {
  const recheck = validateOfxQbo(fs.readFileSync(writtenOutput, 'utf8'));
  console.log(`\nRepaired QBO written to: ${writtenOutput}`);
  console.log(`Post-repair check: ${recheck.errorCount} error(s), ${recheck.warningCount} warning(s).`);
}

process.exit(result.valid || shouldFix ? 0 : 1);
