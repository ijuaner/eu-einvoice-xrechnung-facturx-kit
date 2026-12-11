#!/usr/bin/env node
/**
 * European E-Invoice Offline Validator (XRechnung 3.0 UBL / Factur-X & ZUGFeRD 2.3 CII)
 * Zero dependencies · 100% local · No network calls
 *
 * Checks:
 *  - Exact cent-level line item, subtotal, VAT, grand total, and payable math
 *  - EU IBAN country lengths and Mod-97 check digits (ISO 13616)
 *  - German Leitweg-ID (BT-10) format and ISO 7064 Mod-97-10 check digits
 *  - German USt-IdNr. format and § 19 UStG Kleinunternehmer 0% VAT clause
 *  - French 14-digit SIRET (Luhn + La Poste rule), French TVA check key, and Art. 293 B du CGI clause
 *
 * Usage:
 *   node bin/validate-eu-einvoice.mjs samples/de-xrechnung-kleinunternehmer-valid.xml
 *   node bin/validate-eu-einvoice.mjs samples/fr-facturx-autoentrepreneur-valid.xml
 *   node bin/validate-eu-einvoice.mjs samples/de-xrechnung-math-error-sample.xml
 */

import fs from 'node:fs';
import path from 'node:path';

export const IBAN_LENGTHS = {
  AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18,
  EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28,
  IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27,
  MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24,
};

function mod97String(digitStr) {
  let rem = 0;
  for (let i = 0; i < digitStr.length; i += 1) {
    rem = (rem * 10 + (digitStr.charCodeAt(i) - 48)) % 97;
  }
  return rem;
}

export function validateIban(raw) {
  const clean = String(raw || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/.test(clean)) {
    return { valid: false, reason: 'Invalid IBAN character pattern' };
  }
  const cc = clean.slice(0, 2);
  const expectedLen = IBAN_LENGTHS[cc];
  if (expectedLen && clean.length !== expectedLen) {
    return { valid: false, reason: `IBAN length for ${cc} must be ${expectedLen}, got ${clean.length}` };
  }
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let digits = '';
  for (const ch of rearranged) {
    digits += ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
  }
  if (mod97String(digits) !== 1) {
    return { valid: false, reason: 'IBAN Mod-97 check digits failed' };
  }
  return { valid: true, iban: clean, country: cc };
}

export function validateLeitwegId(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  const match = clean.match(/^([0-9]{2,12})(?:-([A-Z0-9]{1,30}))?-([0-9]{2})$/);
  if (!match) {
    return { valid: false, reason: 'Leitweg-ID must match coarse-detail-checksum (e.g. 04011000-1234512345-06)' };
  }
  const body = match[1] + (match[2] || '');
  const expectedCheck = parseInt(match[3], 10);
  let digits = '';
  for (const ch of body) {
    digits += ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
  }
  const computed = 98 - mod97String(`${digits}00`);
  if (computed !== expectedCheck) {
    return {
      valid: false,
      reason: `Leitweg-ID check digits mismatch (expected ${String(computed).padStart(2, '0')}, got ${match[3]})`,
    };
  }
  return { valid: true, leitwegId: clean };
}

export function validateSiret(raw) {
  const digits = String(raw || '').replace(/\s+/g, '');
  if (!/^[0-9]{14}$/.test(digits)) {
    return { valid: false, reason: 'SIRET must be exactly 14 digits' };
  }
  // Official INSEE La Poste exception (SIREN 356000000): sum of digits divisible by 5
  if (digits.startsWith('356000000')) {
    const sum = digits.split('').reduce((acc, d) => acc + Number(d), 0);
    return sum % 5 === 0
      ? { valid: true, siret: digits }
      : { valid: false, reason: 'SIRET La Poste check failed' };
  }
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    let val = Number(digits[13 - i]);
    if (i % 2 === 1) {
      val *= 2;
      if (val > 9) val -= 9;
    }
    sum += val;
  }
  return sum % 10 === 0
    ? { valid: true, siret: digits }
    : { valid: false, reason: 'SIRET Luhn check digit failed' };
}

export function validateFrenchTva(raw) {
  const clean = String(raw || '').replace(/\s+/g, '').toUpperCase();
  const match = clean.match(/^FR([0-9]{2})([0-9]{9})$/);
  if (!match) {
    return { valid: false, reason: 'French TVA must match FR + 2-digit key + 9-digit SIREN' };
  }
  const key = parseInt(match[1], 10);
  const siren = parseInt(match[2], 10);
  const expectedKey = (12 + 3 * (siren % 97)) % 97;
  if (key !== expectedKey) {
    return {
      valid: false,
      reason: `French TVA key mismatch (expected ${String(expectedKey).padStart(2, '0')}, got ${match[1]})`,
    };
  }
  return { valid: true, tva: clean };
}

export function validateGermanVat(raw) {
  const clean = String(raw || '').replace(/\s+/g, '').toUpperCase();
  if (!/^DE[0-9]{9}$/.test(clean)) {
    return { valid: false, reason: 'German USt-IdNr. must be DE followed by 9 digits' };
  }
  return { valid: true, vat: clean };
}

export function parseCents(raw) {
  const clean = String(raw || '').trim().replace(',', '.');
  const match = clean.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = parseInt(match[2], 10);
  const frac = (match[3] || '').padEnd(2, '0').slice(0, 2);
  return sign * (whole * 100 + parseInt(frac, 10));
}

function formatCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${(abs / 100).toFixed(2)}`;
}

function firstTag(doc, localName) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, 'i');
  const m = doc.match(re);
  return m ? m[1].trim() : null;
}

function allTags(doc, localName) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(doc)) !== null) {
    out.push(m[1].trim());
  }
  return out;
}

export function validateInvoiceDocument(content) {
  const isCii = /CrossIndustryInvoice/i.test(content);
  const isUbl = /<(?:\w+:)?Invoice\b/i.test(content) && !isCii;
  const format = isCii ? 'Factur-X / ZUGFeRD (CII)' : isUbl ? 'XRechnung (UBL 2.1)' : 'Unknown';

  const checks = [];
  const addCheck = (id, status, message) => checks.push({ id, status, message });

  if (format === 'Unknown') {
    addCheck('FORMAT', 'FAIL', 'Could not detect a UBL 2.1 Invoice or CII CrossIndustryInvoice document.');
    return { format, ok: false, checks };
  }
  addCheck('FORMAT', 'PASS', `Detected ${format}`);

  // Extract invoice number & currency
  const invoiceNumber = isCii
    ? firstTag(firstTag(content, 'ExchangedDocument') || content, 'ID')
    : firstTag(content, 'ID');
  const currency = isCii
    ? firstTag(content, 'InvoiceCurrencyCode')
    : firstTag(content, 'DocumentCurrencyCode');

  addCheck(
    'HEADER',
    invoiceNumber && currency ? 'PASS' : 'WARN',
    `Invoice #${invoiceNumber || 'missing'} | Currency: ${currency || 'missing'}`
  );

  // Extract monetary totals
  let lineTotals = [];
  let netTotalCents = null;
  let taxTotalCents = null;
  let grossTotalCents = null;
  let payableCents = null;
  let buyerRef = null;
  let iban = null;
  let notesText = '';
  let sellerCountry = null;

  if (isUbl) {
    const lines = allTags(content, 'InvoiceLine');
    lineTotals = lines
      .map((l) => parseCents(firstTag(l, 'LineExtensionAmount')))
      .filter((v) => v !== null);
    const mon = firstTag(content, 'LegalMonetaryTotal') || content;
    netTotalCents = parseCents(firstTag(mon, 'TaxExclusiveAmount') || firstTag(mon, 'LineExtensionAmount'));
    grossTotalCents = parseCents(firstTag(mon, 'TaxInclusiveAmount'));
    payableCents = parseCents(firstTag(mon, 'PayableAmount'));
    const taxBlock = firstTag(content, 'TaxTotal') || '';
    taxTotalCents = parseCents(firstTag(taxBlock, 'TaxAmount'));
    buyerRef = firstTag(content, 'BuyerReference');
    const payeeAcct = firstTag(content, 'PayeeFinancialAccount') || '';
    iban = firstTag(payeeAcct, 'ID');
    notesText = allTags(content, 'Note').join(' ');
    const seller = firstTag(content, 'AccountingSupplierParty') || '';
    sellerCountry = firstTag(seller, 'IdentificationCode');
  } else {
    const lines = allTags(content, 'IncludedSupplyChainTradeLineItem');
    lineTotals = lines
      .map((l) => parseCents(firstTag(l, 'LineTotalAmount')))
      .filter((v) => v !== null);
    const mon = firstTag(content, 'SpecifiedTradeSettlementHeaderMonetarySummation') || content;
    netTotalCents = parseCents(firstTag(mon, 'TaxBasisTotalAmount') || firstTag(mon, 'LineTotalAmount'));
    taxTotalCents = parseCents(firstTag(mon, 'TaxTotalAmount'));
    grossTotalCents = parseCents(firstTag(mon, 'GrandTotalAmount'));
    payableCents = parseCents(firstTag(mon, 'DuePayableAmount'));
    buyerRef = firstTag(content, 'BuyerReference');
    iban = firstTag(content, 'IBANID');
    notesText = allTags(content, 'Content').join(' ');
    const seller = firstTag(content, 'SellerTradeParty') || '';
    sellerCountry = firstTag(seller, 'CountryID');
  }

  // 1. Line sum vs Net subtotal
  if (lineTotals.length > 0 && netTotalCents !== null) {
    const sumLines = lineTotals.reduce((a, b) => a + b, 0);
    if (sumLines === netTotalCents) {
      addCheck('MATH_LINES', 'PASS', `Line items (${lineTotals.length}) match net subtotal ${formatCents(netTotalCents)} ${currency || ''}`);
    } else {
      addCheck(
        'MATH_LINES',
        'FAIL',
        `Line sum ${formatCents(sumLines)} does not match declared net subtotal ${formatCents(netTotalCents)} (variance ${formatCents(sumLines - netTotalCents)})`
      );
    }
  }

  // 2. Net + Tax = Gross
  if (netTotalCents !== null && taxTotalCents !== null && grossTotalCents !== null) {
    const expectedGross = netTotalCents + taxTotalCents;
    if (expectedGross === grossTotalCents) {
      addCheck('MATH_GROSS', 'PASS', `Net (${formatCents(netTotalCents)}) + VAT (${formatCents(taxTotalCents)}) = Gross (${formatCents(grossTotalCents)})`);
    } else {
      addCheck(
        'MATH_GROSS',
        'FAIL',
        `Net (${formatCents(netTotalCents)}) + VAT (${formatCents(taxTotalCents)}) = ${formatCents(expectedGross)}, but declared gross is ${formatCents(grossTotalCents)}`
      );
    }
  }

  // 3. Gross vs Payable (assuming 0 prepaid when PrepaidAmount omitted)
  const prepaidCents = parseCents(firstTag(content, 'PrepaidAmount') || firstTag(content, 'TotalPrepaidAmount') || '0') || 0;
  if (grossTotalCents !== null && payableCents !== null) {
    const expectedPayable = grossTotalCents - prepaidCents;
    if (expectedPayable === payableCents) {
      addCheck('MATH_PAYABLE', 'PASS', `Payable amount verified: ${formatCents(payableCents)} ${currency || ''}`);
    } else {
      addCheck(
        'MATH_PAYABLE',
        'FAIL',
        `Gross (${formatCents(grossTotalCents)}) - Prepaid (${formatCents(prepaidCents)}) = ${formatCents(expectedPayable)}, but payable is ${formatCents(payableCents)}`
      );
    }
  }

  // 4. IBAN verification
  if (iban) {
    const res = validateIban(iban);
    addCheck('IBAN', res.valid ? 'PASS' : 'FAIL', res.valid ? `Valid IBAN (${res.iban})` : `${iban}: ${res.reason}`);
  } else {
    addCheck('IBAN', 'WARN', 'No IBAN found in payment means block.');
  }

  // 5. German Leitweg-ID check if present
  if (buyerRef && /^[0-9]{2,12}-/.test(buyerRef)) {
    const res = validateLeitwegId(buyerRef);
    addCheck('LEITWEG_ID', res.valid ? 'PASS' : 'FAIL', res.valid ? `Valid Leitweg-ID (${res.leitwegId})` : `${buyerRef}: ${res.reason}`);
  }

  // 6. Seller tax / company IDs
  const vatMatches = content.match(/\b(?:DE[0-9]{9}|FR[0-9]{11})\b/g) || [];
  for (const vat of [...new Set(vatMatches)]) {
    if (vat.startsWith('DE')) {
      const res = validateGermanVat(vat);
      addCheck('DE_VAT', res.valid ? 'PASS' : 'FAIL', res.valid ? `Valid German USt-IdNr. format (${res.vat})` : res.reason);
    } else if (vat.startsWith('FR')) {
      const res = validateFrenchTva(vat);
      addCheck('FR_TVA', res.valid ? 'PASS' : 'FAIL', res.valid ? `Valid French TVA (${res.tva})` : `${vat}: ${res.reason}`);
    }
  }

  // French SIRET (schemeID="0002" or 14-digit legal ID in French invoice)
  const siretMatch = content.match(/schemeID="0002"[^>]*>([0-9]{14})</i);
  if (siretMatch) {
    const res = validateSiret(siretMatch[1]);
    addCheck('FR_SIRET', res.valid ? 'PASS' : 'FAIL', res.valid ? `Valid French SIRET (${res.siret})` : `${siretMatch[1]}: ${res.reason}`);
  }

  // 7. Small-business 0% VAT clause check
  if (taxTotalCents === 0) {
    if (sellerCountry === 'DE') {
      const has19 = /19\s*UStG|Kleinunternehmer/i.test(notesText);
      addCheck(
        'DE_SMALL_BIZ',
        has19 ? 'PASS' : 'WARN',
        has19
          ? '0% VAT includes German § 19 UStG Kleinunternehmer note.'
          : '0% VAT on German invoice without § 19 UStG or tax exemption note.'
      );
    } else if (sellerCountry === 'FR') {
      const has293 = /293\s*B|TVA non applicable/i.test(notesText);
      addCheck(
        'FR_SMALL_BIZ',
        has293 ? 'PASS' : 'WARN',
        has293
          ? '0% VAT includes French Art. 293 B du CGI note.'
          : '0% VAT on French invoice without "TVA non applicable, art. 293 B du CGI" note.'
      );
    }
  }

  const ok = checks.every((c) => c.status !== 'FAIL');
  return { format, invoiceNumber, currency, ok, checks };
}

function runCli() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(`European E-Invoice Offline Validator (XRechnung / ZUGFeRD / Factur-X)

Usage:
  node bin/validate-eu-einvoice.mjs <invoice.xml>`);
    process.exit(0);
  }

  const filePath = path.resolve(argv[0]);
  const content = fs.readFileSync(filePath, 'utf8');
  const result = validateInvoiceDocument(content);

  console.log(`File: ${argv[0]}`);
  console.log(`Status: ${result.ok ? 'PASS' : 'FAIL'} (${result.format})`);
  for (const c of result.checks) {
    console.log(`  [${c.status}] ${c.id}: ${c.message}`);
  }
  process.exit(result.ok ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli();
}
