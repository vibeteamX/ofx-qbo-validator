# ofx-qbo-validator

[![npm version](https://img.shields.io/npm/v/ofx-qbo-validator.svg)](https://www.npmjs.com/package/ofx-qbo-validator)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](./LICENSE)

> Zero-dependency, 100% offline validator and auto-repair CLI for **QuickBooks `.QBO`**, **Quicken `.QFX`**, and **OFX 1.x / 2.x** bank statement files.
> Built to diagnose and fix **QuickBooks Error OL-221 / OL-222**, missing `<INTU.BID>` tags, unescaped SGML characters (`&`, `<`, `>`), and duplicate `<FITID>` hashes without ever uploading financial statements to a third-party server.

**Prefer a visual, zero-upload browser UI instead of a terminal?**
Open the free browser-local edition at **[LocalBankCSV QFX/QBO Reader & OL-221 Validator](https://localbankcsv.com/qfx-reader)** (runs strictly in browser RAM — 0 bytes uploaded, works with Wi-Fi turned off).

---

## Why This Exists

When accountants, bookkeepers, or developers import bank exports into **QuickBooks Desktop** or **QuickBooks Online**, QuickBooks frequently rejects structurally intact files with cryptic errors such as **Error OL-221** or **Error OL-222** — or worse, **silently drops transactions** without warning.

Almost every failure comes down to a small set of strict **OFX 1.0.2 SGML** quirks enforced by QuickBooks Web Connect:

| Diagnostic Code | Severity | What Triggers It | QuickBooks Impact | Auto-Repaired by `--fix`? |
| :--- | :--- | :--- | :--- | :--- |
| `MISSING_INTU_BID` | `error` | Missing `<INTU.BID>` tag (very common in Quicken `.QFX` or generic `.OFX` downloads) | Rejects file immediately (`OL-221`) | Yes (inserts specified `--bid` or fallback `3000`) |
| `INVALID_INTU_BID` | `error` | Non-numeric `<INTU.BID>` value | Rejects file (`OL-221`) | Yes |
| `UNESCAPED_AMPERSAND` | `error` | Raw `&` in `<NAME>` or `<MEMO>` (e.g., `AT&T`, `BED BATH & BEYOND`) | Breaks SGML parser (`OL-221`) | Yes (`&` → `and`) |
| `DUPLICATE_FITID` | `error` | Two `<STMTTRN>` blocks reuse the same `<FITID>` | QuickBooks silently skips rows | Yes (deterministic FNV-1a `<FITID>`) |
| `NAME_TOO_LONG` | `warning` | `<NAME>` exceeds the OFX 1.0.2 32-character limit | Truncated payee or import error | Yes (truncates `<NAME>`, preserves full text in `<MEMO>`) |
| `NON_ASCII_TEXT` | `warning` | Accented/Unicode characters (e.g., `ß`, `ä`, `é`, `ñ`) in USASCII `.QBO` | Garbled payee names or `OL-221` | Yes (transliterates to clean USASCII) |
| `OFX_2_XML_COMPAT` | `warning` | File uses OFX 2.x XML headers (`<?xml ...?>`) | Rejected by older QuickBooks Desktop | Yes (converts to strict OFX 1.0.2 SGML) |

---

## Quick Start (Zero Dependencies · Node.js 18+)

Run directly with **`npx`** (zero installation) or install globally via npm:

```bash
# 1. Validate any local .qbo, .qfx, or .ofx file offline
npx ofx-qbo-validator ./statement.qfx

# 2. Auto-repair into a clean QuickBooks-ready .QBO file
npx ofx-qbo-validator ./statement.qfx --fix --bid 10898 --out ./repaired.qbo

# 3. Output machine-readable JSON (great for CI / bookkeeping pipelines)
npx ofx-qbo-validator ./statement.qfx --json

# 4. Print the built-in INTU.BID reference table
npx ofx-qbo-validator --list-bids
```

Or install as a project dependency / clone from source:

```bash
npm install ofx-qbo-validator
# or run from source:
git clone https://github.com/vibeteamX/ofx-qbo-validator.git
cd ofx-qbo-validator
node ./bin/ofx-qbo-validator.mjs ./examples/broken-ol221.qfx
```

### Example Output on `examples/broken-ol221.qfx`

```text
File: ./examples/broken-ol221.qfx
Format: OFX_1_SGML | Account: CHECKING | Currency: USD
INTU.BID: MISSING
Transactions: 3 | Credits: +4250.00 | Debits: -214.49 | Net: 4035.51

Diagnostics: 4 error(s), 4 warning(s)

[WARN]  NON_USASCII_ENCODING (line 1, ENCODING)
[ERROR] MISSING_INTU_BID (header, <INTU.BID>)
[ERROR] UNESCAPED_AMPERSAND (line 37, <NAME>)
        Transaction #1 (line 37) has unescaped "&" in <NAME>: "AT&T WIRELESS & FIBER AUTOPAY MONTHLY BILLING".
[ERROR] UNESCAPED_AMPERSAND (line 37, <MEMO>)
[WARN]  NAME_TOO_LONG (line 37, <NAME>)
[WARN]  NON_ASCII_TEXT (line 45, <NAME>)
[ERROR] DUPLICATE_FITID (line 45, <FITID>)
        Transaction #2 (line 45) reuses <FITID> "202611030001" from transaction #1. QuickBooks silently skips duplicate FITIDs!
```

Running with `--fix` produces a strict OFX 1.0.2 USASCII `.QBO` that passes validation with **0 errors and 0 warnings**.

---

## Programmatic API (ESM + TypeScript Definitions)

```js
import fs from 'node:fs';
import { validateOfxQbo, repairToQbo, lookupIntuBid } from './src/index.mjs';

const raw = fs.readFileSync('./examples/broken-ol221.qfx', 'utf8');
const report = validateOfxQbo(raw);

if (!report.valid) {
  console.log(`Found ${report.errorCount} blocking OL-221 issues.`);
  const cleanQbo = repairToQbo(raw, { intuBid: '10898' });
  fs.writeFileSync('./fixed.qbo', cleanQbo, 'utf8');
}

console.log(lookupIntuBid('10898'));
// => { bank: 'JPMorgan Chase Bank', country: 'US', notes: '...' }
```

---

## Common Intuit `INTU.BID` Reference

| `INTU.BID` | Institution | Country |
| :--- | :--- | :--- |
| `3000` | Wells Fargo Bank *(widely accepted fallback BID)* | US |
| `10898` | JPMorgan Chase Bank | US |
| `5959` | Bank of America | US |
| `2430` | Citibank | US |
| `3101` | American Express | US |
| `10098` | Capital One | US |
| `1001` | U.S. Bank | US |
| `10002` | PNC Bank | US |
| `10397` | TD Bank | US |
| `6528` | Royal Bank of Canada (RBC) | CA |
| `2194` | Barclays Bank | UK |

---

## Running Tests

Uses Node.js's built-in test runner (`node:test`) with zero third-party packages:

```bash
npm test
```

---

## Companion Offline Browser Tools (No CLI Required)

If you are working with non-technical bookkeepers or need to convert **PDF, CSV, or legacy Quicken `.QIF`** bank statements locally in your browser (with zero cloud uploads for digital files and automatic `Opening + Credits − Debits = Ending` balance tie-out):

- **Visual QFX / QBO / OFX Reader & OL-221 Fixer**: [localbankcsv.com/qfx-reader](https://localbankcsv.com/qfx-reader) *(Free, no signup)*
- **Offline CSV to QuickBooks `.QBO` Converter**: [localbankcsv.com/csv-to-qbo](https://localbankcsv.com/csv-to-qbo) *(Free, no signup)*
- **Legacy Quicken `.QIF` to `.QBO` Converter**: [localbankcsv.com/qif-to-qbo](https://localbankcsv.com/qif-to-qbo) *(Free, no signup)*
- **How to Verify True Offline Zero-Upload Privacy (DevTools Guide)**: [Offline Bank Statement Converter Privacy Guide](https://localbankcsv.com/blog/offline-bank-statement-converter-privacy-guide)

---

## License

[MIT](./LICENSE) © LocalBankCSV Engineering
