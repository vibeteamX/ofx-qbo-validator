import { COMMON_INTU_BIDS, lookupIntuBid } from './intu-bids.mjs';

const ASCII_TRANSLITERATIONS = new Map([
  ['ß', 'ss'],
  ['ä', 'ae'],
  ['ö', 'oe'],
  ['ü', 'ue'],
  ['Ä', 'Ae'],
  ['Ö', 'Oe'],
  ['Ü', 'Ue'],
  ['ñ', 'n'],
  ['Ñ', 'N'],
  ['ç', 'c'],
  ['Ç', 'C'],
  ['€', 'EUR'],
  ['£', 'GBP'],
  ['¥', 'JPY'],
  ['—', '-'],
  ['–', '-'],
  ['’', "'"],
  ['‘', "'"],
  ['“', '"'],
  ['”', '"'],
]);

/**
 * Deterministic 32-bit FNV-1a hash used to mint stable, collision-resistant
 * OFX <FITID> identifiers when repairing duplicate or missing transaction IDs.
 * @param {string} input
 * @returns {string}
 */
export function fnv1aHex(input) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

/**
 * Sanitize text for strict OFX 1.0.2 SGML USASCII compatibility.
 * Replaces unescaped &, <, > and transliterates common European diacritics.
 * @param {string} value
 * @param {number} [maxLen]
 * @returns {string}
 */
export function sanitizeSgmlText(value, maxLen) {
  let out = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  // Decode already-escaped common entities first so we never double-escape
  out = out
    .replace(/&amp;/gi, ' and ')
    .replace(/&lt;/gi, ' ')
    .replace(/&gt;/gi, ' ')
    .replace(/&quot;/gi, "'")
    .replace(/&#39;|&apos;/gi, "'");
  // Replace raw SGML-breaking delimiters
  out = out.replace(/&/g, ' and ').replace(/[<>]/g, ' ');
  // Transliterate common non-ASCII characters
  let ascii = '';
  for (const ch of out) {
    if (ASCII_TRANSLITERATIONS.has(ch)) {
      ascii += ASCII_TRANSLITERATIONS.get(ch);
    } else {
      ascii += ch.normalize('NFKD').replace(/[^\x20-\x7E]/g, '');
    }
  }
  ascii = ascii.replace(/\s+/g, ' ').trim();
  if (typeof maxLen === 'number' && maxLen > 0 && ascii.length > maxLen) {
    ascii = ascii.slice(0, maxLen).trim();
  }
  return ascii;
}

/**
 * Extract the value of a single OFX/SGML tag from a block.
 * Supports both SGML (<TAG>value\n) and XML (<TAG>value</TAG>).
 * @param {string} block
 * @param {string} tag
 * @returns {string | null}
 */
function extractTag(block, tag) {
  const escaped = tag.replace(/\./g, '\\.');
  const re = new RegExp(`<${escaped}>([^<\\r\\n]+)`, 'i');
  const match = block.match(re);
  return match ? match[1].trim() : null;
}

/**
 * Find 1-based line number of a character offset inside a string.
 * @param {string} text
 * @param {number} index
 * @returns {number}
 */
function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Parse OFX 1.x SGML or OFX 2.x XML headers, account metadata, and STMTTRN blocks.
 * Runs 100% offline in memory with zero external dependencies.
 * @param {string} content
 */
export function parseOfx(content) {
  const raw = String(content ?? '');
  const ofxStart = raw.search(/<OFX\b/i);
  const headerText = ofxStart >= 0 ? raw.slice(0, ofxStart) : '';
  const bodyText = ofxStart >= 0 ? raw.slice(ofxStart) : raw;

  const isXml = /<\?OFX\b/i.test(headerText) || /<\?xml\b/i.test(headerText);
  const headers = {};
  if (!isXml) {
    for (const line of headerText.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const key = line.slice(0, idx).trim().toUpperCase();
        const val = line.slice(idx + 1).trim();
        if (key) headers[key] = val;
      }
    }
  } else {
    const piMatch = headerText.match(/<\?OFX\s+([^?]+)\?>/i);
    if (piMatch) {
      for (const pair of piMatch[1].matchAll(/([A-Z0-9_]+)="([^"]*)"/gi)) {
        headers[pair[1].toUpperCase()] = pair[2];
      }
    }
  }

  const isCreditCard = /<CREDITCARDMSGSRSV1\b/i.test(bodyText);
  const intuBid = extractTag(bodyText, 'INTU.BID');
  const currency = extractTag(bodyText, 'CURDEF');
  const acctId = extractTag(bodyText, 'ACCTID');
  const bankId = extractTag(bodyText, 'BANKID');
  const acctType = extractTag(bodyText, 'ACCTTYPE') || (isCreditCard ? 'CREDITCARD' : null);
  const ledgerBal = extractTag(bodyText, 'BALAMT');
  const dtAsOf = extractTag(bodyText, 'DTASOF');

  const transactions = [];
  const trnRegex = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
  let match;
  while ((match = trnRegex.exec(bodyText)) !== null) {
    const block = match[1];
    const absIndex = (ofxStart >= 0 ? ofxStart : 0) + match.index;
    const line = lineNumberAt(raw, absIndex);
    const trnType = extractTag(block, 'TRNTYPE');
    const dtPosted = extractTag(block, 'DTPOSTED');
    const trnAmtRaw = extractTag(block, 'TRNAMT');
    const fitId = extractTag(block, 'FITID');
    const name = extractTag(block, 'NAME');
    const memo = extractTag(block, 'MEMO');
    const checkNum = extractTag(block, 'CHECKNUM');

    transactions.push({
      index: transactions.length,
      line,
      trnType,
      dtPosted,
      trnAmtRaw,
      amount: trnAmtRaw !== null ? Number(trnAmtRaw.replace(/,/g, '')) : NaN,
      fitId,
      name,
      memo,
      checkNum,
      rawBlock: block,
    });
  }

  return {
    format: isXml ? 'OFX_2_XML' : 'OFX_1_SGML',
    hasOfxRoot: ofxStart >= 0,
    headers,
    account: {
      isCreditCard,
      acctType,
      bankId,
      acctId,
      currency,
      intuBid,
      intuBank: lookupIntuBid(intuBid),
      ledgerBalance: ledgerBal !== null ? Number(ledgerBal) : null,
      dtAsOf,
    },
    transactions,
  };
}

/**
 * Validate an OFX / QBO / QFX payload against QuickBooks Web Connect (OL-221 / OL-222)
 * import rules.
 *
 * @param {string} content
 * @returns {{
 *   valid: boolean,
 *   errorCount: number,
 *   warningCount: number,
 *   issues: Array<{
 *     code: string,
 *     severity: 'error' | 'warning',
 *     line: number | null,
 *     field: string | null,
 *     message: string,
 *     fixHint: string
 *   }>,
 *   summary: {
 *     format: string,
 *     intuBid: string | null,
 *     intuBank: string | null,
 *     accountType: string | null,
 *     currency: string | null,
 *     transactionCount: number,
 *     totalCredits: number,
 *     totalDebits: number,
 *     netChange: number,
 *     ledgerBalance: number | null
 *   },
 *   parsed: ReturnType<typeof parseOfx>
 * }}
 */
export function validateOfxQbo(content) {
  const raw = String(content ?? '');
  const parsed = parseOfx(raw);
  const issues = [];

  if (!parsed.hasOfxRoot) {
    issues.push({
      code: 'MISSING_OFX_ROOT',
      severity: 'error',
      line: 1,
      field: '<OFX>',
      message: 'No <OFX> root element found. File is not a valid OFX, QFX, or QBO statement.',
      fixHint: 'Verify the file is an OFX/QFX/QBO text file and not a CSV, QIF, HTML login page, or binary PDF.',
    });
  }

  // 1. Header check
  if (parsed.format === 'OFX_1_SGML') {
    const requiredHeaders = ['OFXHEADER', 'DATA', 'VERSION', 'ENCODING'];
    for (const key of requiredHeaders) {
      if (!parsed.headers[key]) {
        issues.push({
          code: 'MISSING_HEADER',
          severity: 'error',
          line: 1,
          field: key,
          message: `Missing required OFX 1.0.2 SGML header "${key}".`,
          fixHint: 'Add standard OFXHEADER:100 / DATA:OFXSGML / VERSION:102 / ENCODING:USASCII headers before <OFX>.',
        });
      }
    }
    if (parsed.headers.ENCODING && parsed.headers.ENCODING.toUpperCase() !== 'USASCII') {
      issues.push({
        code: 'NON_USASCII_ENCODING',
        severity: 'warning',
        line: 1,
        field: 'ENCODING',
        message: `Header ENCODING is "${parsed.headers.ENCODING}". QuickBooks Desktop prefers ENCODING:USASCII with CHARSET:1252.`,
        fixHint: 'Normalize encoding to USASCII and transliterate non-ASCII characters in <NAME>/<MEMO>.',
      });
    }
  } else {
    issues.push({
      code: 'OFX_2_XML_COMPAT',
      severity: 'warning',
      line: 1,
      field: 'OFXHEADER',
      message: 'File uses OFX 2.x XML syntax. Older QuickBooks Desktop builds frequently throw OL-221 on OFX 2.x XML and expect OFX 1.0.2 SGML.',
      fixHint: 'Run with --fix to convert cleanly to strict QuickBooks OFX 1.0.2 SGML.',
    });
  }

  // 2. INTU.BID check (Top #1 cause of OL-221 on .QFX / .OFX files)
  if (!parsed.account.intuBid) {
    issues.push({
      code: 'MISSING_INTU_BID',
      severity: 'error',
      line: null,
      field: '<INTU.BID>',
      message: 'Missing <INTU.BID> inside <SONRS>. QuickBooks will reject this file with Error OL-221 (common in Quicken .QFX or generic .OFX downloads).',
      fixHint: 'Insert a valid numeric <INTU.BID> (e.g., 10898 for Chase, 5959 for BofA, or 3000 universal fallback).',
    });
  } else if (!/^\d+$/.test(parsed.account.intuBid)) {
    issues.push({
      code: 'INVALID_INTU_BID',
      severity: 'error',
      line: null,
      field: '<INTU.BID>',
      message: `<INTU.BID> value "${parsed.account.intuBid}" is not strictly numeric. QuickBooks requires a numeric FIDIR bank ID.`,
      fixHint: 'Replace <INTU.BID> with a valid numeric Intuit Bank ID such as 3000.',
    });
  }

  // 3. Currency check
  if (!parsed.account.currency) {
    issues.push({
      code: 'MISSING_CURDEF',
      severity: 'warning',
      line: null,
      field: '<CURDEF>',
      message: 'Missing <CURDEF> currency code (e.g., USD, CAD, GBP, EUR).',
      fixHint: 'Add <CURDEF>USD (or your account currency) inside <STMTRS> / <CCSTMTRS>.',
    });
  }

  // 4. Unescaped SGML characters (&, <, >) and non-ASCII check across transactions
  const seenFitIds = new Map();
  let totalCredits = 0;
  let totalDebits = 0;

  for (const tx of parsed.transactions) {
    // Unescaped ampersand (e.g. "AT&T" or "BED BATH & BEYOND") - classic OL-221 killer
    for (const [fieldName, fieldVal] of [
      ['<NAME>', tx.name],
      ['<MEMO>', tx.memo],
    ]) {
      if (!fieldVal) continue;
      const hasUnescapedAmp = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-f]+;)/i.test(fieldVal);
      if (hasUnescapedAmp) {
        issues.push({
          code: 'UNESCAPED_AMPERSAND',
          severity: 'error',
          line: tx.line,
          field: fieldName,
          message: `Transaction #${tx.index + 1} (line ${tx.line}) has unescaped "&" in ${fieldName}: "${fieldVal}". This triggers QuickBooks Error OL-221.`,
          fixHint: 'Replace raw "&" with "and" (or XML entity &amp;). Run with --fix to sanitize automatically.',
        });
      }
      if (/[^\x20-\x7E]/.test(fieldVal)) {
        issues.push({
          code: 'NON_ASCII_TEXT',
          severity: 'warning',
          line: tx.line,
          field: fieldName,
          message: `Transaction #${tx.index + 1} (line ${tx.line}) contains non-ASCII characters in ${fieldName}: "${fieldVal}".`,
          fixHint: 'Transliterate diacritics (e.g., ß -> ss, é -> e) for strict USASCII QuickBooks Desktop imports.',
        });
      }
    }

    // Payee <NAME> length > 32 characters (OFX 1.0.2 spec limit)
    if (tx.name && tx.name.length > 32) {
      issues.push({
        code: 'NAME_TOO_LONG',
        severity: 'warning',
        line: tx.line,
        field: '<NAME>',
        message: `Transaction #${tx.index + 1} (line ${tx.line}) <NAME> is ${tx.name.length} chars (OFX 1.0.2 max is 32): "${tx.name}".`,
        fixHint: 'Truncate <NAME> to 32 characters and preserve the full payee text in <MEMO>.',
      });
    }

    // Missing or invalid <DTPOSTED>
    if (!tx.dtPosted || !/^\d{8}/.test(tx.dtPosted)) {
      issues.push({
        code: 'INVALID_DTPOSTED',
        severity: 'error',
        line: tx.line,
        field: '<DTPOSTED>',
        message: `Transaction #${tx.index + 1} (line ${tx.line}) has missing or malformed <DTPOSTED>: "${tx.dtPosted ?? ''}". Expected YYYYMMDD.`,
        fixHint: 'Format dates as YYYYMMDD (or YYYYMMDD120000).',
      });
    }

    // Missing or invalid <TRNAMT>
    if (Number.isNaN(tx.amount)) {
      issues.push({
        code: 'INVALID_TRNAMT',
        severity: 'error',
        line: tx.line,
        field: '<TRNAMT>',
        message: `Transaction #${tx.index + 1} (line ${tx.line}) has non-numeric <TRNAMT>: "${tx.trnAmtRaw ?? ''}".`,
        fixHint: 'Ensure <TRNAMT> is a signed decimal number without currency symbols (e.g., -42.50 or 1200.00).',
      });
    } else if (tx.amount >= 0) {
      totalCredits += tx.amount;
    } else {
      totalDebits += Math.abs(tx.amount);
    }

    // Missing or duplicate <FITID>
    if (!tx.fitId) {
      issues.push({
        code: 'MISSING_FITID',
        severity: 'error',
        line: tx.line,
        field: '<FITID>',
        message: `Transaction #${tx.index + 1} (line ${tx.line}) is missing <FITID>. QuickBooks requires a unique FITID per transaction.`,
        fixHint: 'Generate a deterministic unique <FITID> hash from date + amount + payee + sequence.',
      });
    } else if (seenFitIds.has(tx.fitId)) {
      const firstIdx = seenFitIds.get(tx.fitId);
      issues.push({
        code: 'DUPLICATE_FITID',
        severity: 'error',
        line: tx.line,
        field: '<FITID>',
        message: `Transaction #${tx.index + 1} (line ${tx.line}) reuses <FITID> "${tx.fitId}" from transaction #${firstIdx + 1}. QuickBooks silently skips duplicate FITIDs!`,
        fixHint: 'Run with --fix to regenerate deterministic, collision-free FNV-1a <FITID> values.',
      });
    } else {
      seenFitIds.set(tx.fitId, tx.index);
    }
  }

  if (parsed.hasOfxRoot && parsed.transactions.length === 0) {
    issues.push({
      code: 'NO_TRANSACTIONS',
      severity: 'warning',
      line: null,
      field: '<STMTTRN>',
      message: 'Zero <STMTTRN> transaction blocks found in file.',
      fixHint: 'Verify that the statement period contains posted transactions.',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    issues,
    summary: {
      format: parsed.format,
      intuBid: parsed.account.intuBid,
      intuBank: parsed.account.intuBank?.bank ?? null,
      accountType: parsed.account.acctType,
      currency: parsed.account.currency,
      transactionCount: parsed.transactions.length,
      totalCredits: Number(totalCredits.toFixed(2)),
      totalDebits: Number(totalDebits.toFixed(2)),
      netChange: Number((totalCredits - totalDebits).toFixed(2)),
      ledgerBalance: parsed.account.ledgerBalance,
    },
    parsed,
  };
}

/**
 * Repair an OFX / QFX / QBO payload into a clean, strict QuickBooks Web Connect
 * OFX 1.0.2 SGML (.QBO) file.
 *
 * - Writes canonical USASCII OFX 1.0.2 headers
 * - Ensures a valid numeric <INTU.BID> (defaults to 3000 if missing/invalid)
 * - Sanitizes unescaped &, <, > and non-ASCII characters in <NAME> and <MEMO>
 * - Truncates <NAME> to 32 characters while preserving full context in <MEMO>
 * - Regenerates deterministic FNV-1a <FITID> values whenever missing or duplicated
 *
 * @param {string} content
 * @param {{ intuBid?: string, currency?: string, regenerateFitIds?: boolean }} [options]
 * @returns {string}
 */
export function repairToQbo(content, options = {}) {
  const { parsed } = validateOfxQbo(content);
  const nowStamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const bid =
    options.intuBid && /^\d+$/.test(String(options.intuBid))
      ? String(options.intuBid)
      : parsed.account.intuBid && /^\d+$/.test(parsed.account.intuBid)
        ? parsed.account.intuBid
        : '3000';
  const currency = (options.currency || parsed.account.currency || 'USD').toUpperCase();
  const isCc = parsed.account.isCreditCard;
  const acctId = sanitizeSgmlText(parsed.account.acctId || '000000000', 22) || '000000000';
  const bankId = sanitizeSgmlText(parsed.account.bankId || '000000000', 9) || '000000000';
  const acctType = sanitizeSgmlText(parsed.account.acctType || 'CHECKING', 16) || 'CHECKING';

  const usedFitIds = new Set();
  const occurrenceCounter = new Map();
  const dates = [];

  const trnBlocks = parsed.transactions.map((tx) => {
    const dt = tx.dtPosted && /^\d{8}/.test(tx.dtPosted) ? tx.dtPosted.slice(0, 8) : nowStamp.slice(0, 8);
    dates.push(dt);
    const amountNum = Number.isNaN(tx.amount) ? 0 : tx.amount;
    const trnAmt = amountNum.toFixed(2);
    const trnType = sanitizeSgmlText(tx.trnType || (amountNum < 0 ? 'DEBIT' : 'CREDIT'), 16) || 'OTHER';
    const rawName = tx.name || tx.memo || 'TRANSACTION';
    const cleanFullName = sanitizeSgmlText(rawName);
    const cleanName = sanitizeSgmlText(rawName, 32) || 'TRANSACTION';
    const cleanMemo = sanitizeSgmlText(
      tx.memo || (cleanFullName.length > 32 ? cleanFullName : ''),
      255
    );

    const baseKey = `${dt}|${trnAmt}|${cleanFullName}`;
    const seq = (occurrenceCounter.get(baseKey) ?? 0) + 1;
    occurrenceCounter.set(baseKey, seq);

    let fitId = tx.fitId ? sanitizeSgmlText(tx.fitId, 32) : '';
    if (options.regenerateFitIds || !fitId || usedFitIds.has(fitId)) {
      fitId = `${dt}${fnv1aHex(`${baseKey}|${seq}`)}${String(seq).padStart(2, '0')}`;
    }
    usedFitIds.add(fitId);

    const lines = [
      '<STMTTRN>',
      `<TRNTYPE>${trnType}`,
      `<DTPOSTED>${dt}120000`,
      `<TRNAMT>${trnAmt}`,
      `<FITID>${fitId}`,
    ];
    if (tx.checkNum) {
      lines.push(`<CHECKNUM>${sanitizeSgmlText(tx.checkNum, 12)}`);
    }
    lines.push(`<NAME>${cleanName}`);
    if (cleanMemo) {
      lines.push(`<MEMO>${cleanMemo}`);
    }
    lines.push('</STMTTRN>');
    return lines.join('\n');
  });

  dates.sort();
  const dtStart = dates[0] || nowStamp.slice(0, 8);
  const dtEnd = dates[dates.length - 1] || nowStamp.slice(0, 8);
  const balAmt =
    parsed.account.ledgerBalance !== null && !Number.isNaN(parsed.account.ledgerBalance)
      ? parsed.account.ledgerBalance.toFixed(2)
      : '0.00';

  const accountSection = isCc
    ? [
        '<CREDITCARDMSGSRSV1>',
        '<CCSTMTTRNRS>',
        '<TRNUID>1001',
        '<STATUS>',
        '<CODE>0',
        '<SEVERITY>INFO',
        '</STATUS>',
        '<CCSTMTRS>',
        `<CURDEF>${currency}`,
        '<CCACCTFROM>',
        `<ACCTID>${acctId}`,
        '</CCACCTFROM>',
        '<BANKTRANLIST>',
        `<DTSTART>${dtStart}`,
        `<DTEND>${dtEnd}`,
        ...trnBlocks,
        '</BANKTRANLIST>',
        '<LEDGERBAL>',
        `<BALAMT>${balAmt}`,
        `<DTASOF>${dtEnd}`,
        '</LEDGERBAL>',
        '</CCSTMTRS>',
        '</CCSTMTTRNRS>',
        '</CREDITCARDMSGSRSV1>',
      ]
    : [
        '<BANKMSGSRSV1>',
        '<STMTTRNRS>',
        '<TRNUID>1001',
        '<STATUS>',
        '<CODE>0',
        '<SEVERITY>INFO',
        '</STATUS>',
        '<STMTRS>',
        `<CURDEF>${currency}`,
        '<BANKACCTFROM>',
        `<BANKID>${bankId}`,
        `<ACCTID>${acctId}`,
        `<ACCTTYPE>${acctType}`,
        '</BANKACCTFROM>',
        '<BANKTRANLIST>',
        `<DTSTART>${dtStart}`,
        `<DTEND>${dtEnd}`,
        ...trnBlocks,
        '</BANKTRANLIST>',
        '<LEDGERBAL>',
        `<BALAMT>${balAmt}`,
        `<DTASOF>${dtEnd}`,
        '</LEDGERBAL>',
        '</STMTRS>',
        '</STMTTRNRS>',
        '</BANKMSGSRSV1>',
      ];

  return [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'SECURITY:NONE',
    'ENCODING:USASCII',
    'CHARSET:1252',
    'COMPRESSION:NONE',
    'OLDFILEUID:NONE',
    'NEWFILEUID:NONE',
    '',
    '<OFX>',
    '<SIGNONMSGSRSV1>',
    '<SONRS>',
    '<STATUS>',
    '<CODE>0',
    '<SEVERITY>INFO',
    '</STATUS>',
    `<DTSERVER>${nowStamp}`,
    '<LANGUAGE>ENG',
    `<INTU.BID>${bid}`,
    '</SONRS>',
    '</SIGNONMSGSRSV1>',
    ...accountSection,
    '</OFX>',
    '',
  ].join('\n');
}

export { COMMON_INTU_BIDS, lookupIntuBid };
