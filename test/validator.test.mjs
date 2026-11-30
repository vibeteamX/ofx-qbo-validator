import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COMMON_INTU_BIDS,
  fnv1aHex,
  lookupIntuBid,
  repairToQbo,
  sanitizeSgmlText,
  validateOfxQbo,
} from '../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const brokenSample = fs.readFileSync(path.join(rootDir, 'examples/broken-ol221.qfx'), 'utf8');
const validSample = fs.readFileSync(path.join(rootDir, 'examples/valid-chase.qbo'), 'utf8');

test('valid Chase .QBO passes with 0 errors and 0 warnings', () => {
  const report = validateOfxQbo(validSample);
  assert.equal(report.valid, true);
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.equal(report.summary.intuBid, '10898');
  assert.equal(report.summary.intuBank, 'JPMorgan Chase Bank');
  assert.equal(report.summary.transactionCount, 2);
  assert.equal(report.summary.totalCredits, 4250);
  assert.equal(report.summary.totalDebits, 149.99);
});

test('broken .QFX flags OL-221 root causes (MISSING_INTU_BID, UNESCAPED_AMPERSAND, DUPLICATE_FITID, NAME_TOO_LONG, NON_ASCII_TEXT)', () => {
  const report = validateOfxQbo(brokenSample);
  assert.equal(report.valid, false);
  const codes = new Set(report.issues.map((i) => i.code));
  assert.ok(codes.has('MISSING_INTU_BID'));
  assert.ok(codes.has('UNESCAPED_AMPERSAND'));
  assert.ok(codes.has('DUPLICATE_FITID'));
  assert.ok(codes.has('NAME_TOO_LONG'));
  assert.ok(codes.has('NON_ASCII_TEXT'));
  assert.ok(codes.has('NON_USASCII_ENCODING'));
});

test('repairToQbo converts broken .QFX into a 0-error, 0-warning QuickBooks .QBO', () => {
  const repaired = repairToQbo(brokenSample, { intuBid: '10898' });
  const postCheck = validateOfxQbo(repaired);
  assert.equal(postCheck.valid, true);
  assert.equal(postCheck.errorCount, 0);
  assert.equal(postCheck.warningCount, 0);
  assert.equal(postCheck.summary.intuBid, '10898');
  assert.equal(postCheck.summary.transactionCount, 3);
  assert.match(repaired, /ENCODING:USASCII/);
  assert.match(repaired, /Baeckerei Hauptstrasse/);
  assert.doesNotMatch(repaired, /&/);
});

test('handles OFX 2.x XML input and repairs to strict OFX 1.0.2 SGML', () => {
  const ofx2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
  <SIGNONMSGSRSV1><SONRS><STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS><INTU.BID>3101</INTU.BID></SONRS></SIGNONMSGSRSV1>
  <CREDITCARDMSGSRSV1>
    <CCSTMTTRNRS>
      <CCSTMTRS>
        <CURDEF>USD</CURDEF>
        <CCACCTFROM><ACCTID>9999</ACCTID></CCACCTFROM>
        <BANKTRANLIST>
          <STMTTRN>
            <TRNTYPE>DEBIT</TRNTYPE>
            <DTPOSTED>20261101</DTPOSTED>
            <TRNAMT>-25.00</TRNAMT>
            <FITID>CC1</FITID>
            <NAME>CAFE &amp; BAKERY</NAME>
          </STMTTRN>
        </BANKTRANLIST>
        <LEDGERBAL><BALAMT>-25.00</BALAMT><DTASOF>20261101</DTASOF></LEDGERBAL>
      </CCSTMTRS>
    </CCSTMTTRNRS>
  </CREDITCARDMSGSRSV1>
</OFX>`;

  const report = validateOfxQbo(ofx2Xml);
  assert.equal(report.summary.format, 'OFX_2_XML');
  assert.equal(report.summary.accountType, 'CREDITCARD');
  assert.ok(report.issues.some((i) => i.code === 'OFX_2_XML_COMPAT'));

  const repaired = repairToQbo(ofx2Xml);
  const recheck = validateOfxQbo(repaired);
  assert.equal(recheck.valid, true);
  assert.equal(recheck.errorCount, 0);
  assert.equal(recheck.warningCount, 0);
  assert.match(repaired, /<CREDITCARDMSGSRSV1>/);
  assert.match(repaired, /<INTU\.BID>3101/);
});

test('sanitizeSgmlText and deterministic FNV-1a FITID helpers behave predictably', () => {
  assert.equal(sanitizeSgmlText('AT&T <Fiber> & Straße', 32), 'AT and T Fiber and Strasse');
  assert.equal(fnv1aHex('20261101|-10.00|COFFEE|1'), fnv1aHex('20261101|-10.00|COFFEE|1'));
  assert.equal(lookupIntuBid('3000')?.bank, 'Wells Fargo Bank');
  assert.ok(Object.keys(COMMON_INTU_BIDS).length >= 10);
});

test('CLI outputs JSON report and writes repaired .qbo with --fix', () => {
  const cliPath = path.join(rootDir, 'bin/ofx-qbo-validator.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofx-qbo-val-'));
  const outFile = path.join(tmpDir, 'fixed.qbo');

  const stdout = execFileSync(
    process.execPath,
    [cliPath, path.join(rootDir, 'examples/broken-ol221.qfx'), '--fix', '--out', outFile, '--json'],
    { encoding: 'utf8' }
  );

  const parsed = JSON.parse(stdout);
  assert.equal(parsed.valid, false);
  assert.equal(parsed.repairedOutput, outFile);
  assert.ok(fs.existsSync(outFile));

  const fixedReport = validateOfxQbo(fs.readFileSync(outFile, 'utf8'));
  assert.equal(fixedReport.valid, true);
  assert.equal(fixedReport.errorCount, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
