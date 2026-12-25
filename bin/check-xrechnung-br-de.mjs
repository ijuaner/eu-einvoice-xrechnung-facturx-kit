#!/usr/bin/env node
/**
 * XRechnung 3.0 & ZUGFeRD 2.3 Offline KoSIT BR-DE / Leitweg-ID / VAT Arithmetic Pre-Check CLI
 * Zero dependencies · 100% local · No network calls
 *
 * Pre-checks German KoSIT XRechnung (BR-DE-1..28), EN 16931 VAT & arithmetic (BR-CO-10..25,
 * BR-S-08, BR-E-10, BR-AE-10), and Peppol BIS Billing 3.0 (PEPPOL-EN16931-R001..R120) rules
 * on UBL 2.1 (<Invoice> / <CreditNote>) and CII (<CrossIndustryInvoice>) XML files.
 *
 * Usage:
 *   node bin/check-xrechnung-br-de.mjs samples/de-xrechnung-30-valid.xml
 *   node bin/check-xrechnung-br-de.mjs samples/de-xrechnung-br-de-errors-sample.xml
 *   node bin/check-xrechnung-br-de.mjs --strict invoice.xml
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  parseCents,
  validateGermanVat,
  validateIban,
  validateLeitwegId,
} from './validate-eu-einvoice.mjs';

const ALLOWED_XRECHNUNG_TYPE_CODES = new Set([
  '326', '380', '381', '384', '389', '875', '876', '877',
]);

const STRICT_XSD_NUMERIC_TAGS = new Set([
  'LineExtensionAmount', 'TaxExclusiveAmount', 'TaxInclusiveAmount',
  'AllowanceTotalAmount', 'ChargeTotalAmount', 'PrepaidAmount',
  'PayableAmount', 'PayableRoundingAmount', 'TaxableAmount',
  'TaxAmount', 'PriceAmount', 'InvoicedQuantity', 'CreditedQuantity',
  'Percent', 'LineTotalAmount', 'TaxBasisTotalAmount', 'TaxTotalAmount',
  'GrandTotalAmount', 'TotalPrepaidAmount', 'DuePayableAmount',
  'RoundingAmount', 'BasisAmount', 'CalculatedAmount', 'ChargeAmount',
  'BilledQuantity', 'RateApplicablePercent',
]);

function looksLikeGermanLeitwegId(ref, buyerEndpointScheme) {
  if (buyerEndpointScheme === '0204') return true;
  if (/^[0-9]{2,12}-[A-Za-z0-9]{1,30}-[0-9]{2}$/.test(ref)) return true;
  if (/^(?:0[1-9]|1[0-6]|99[1-4])[0-9]{0,10}-[0-9]{2}$/.test(ref)) return true;
  return false;
}

function scanInvalidXsdDecimals(xml) {
  const hits = [];
  const tagRe = /<((?:[A-Za-z0-9_-]+:)?([A-Za-z_][A-Za-z0-9_-]*))[^>]*>([^<]+)<\/\1>/g;
  let m;
  while ((m = tagRe.exec(xml)) !== null) {
    const localName = m[2];
    const rawVal = m[3].trim();
    if (!STRICT_XSD_NUMERIC_TAGS.has(localName) || !rawVal) continue;
    if (!/^-?\d+(?:\.\d+)?$/.test(rawVal)) {
      hits.push({ tag: localName, rawVal });
    }
  }
  return hits;
}

function stripCommentsAndCdata(xml) {
  return String(xml || '')
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function firstTag(doc, localName) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${localName}\\b([^>]*)>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localName}>`,
    'i'
  );
  const m = doc.match(re);
  return m ? { attrs: m[1] || '', text: m[2].trim() } : null;
}

function allTags(doc, localName) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${localName}\\b([^>]*)>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localName}>`,
    'gi'
  );
  const out = [];
  let m;
  while ((m = re.exec(doc)) !== null) {
    out.push({ attrs: m[1] || '', text: m[2].trim() });
  }
  return out;
}

function getAttr(attrStr, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = String(attrStr || '').match(re);
  return m ? (m[1] ?? m[2] ?? '').trim() : '';
}

function parseDecimal(raw, fallback = 0) {
  const s = String(raw || '').trim().replace(',', '.');
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : fallback;
}

function computeLineNetCents(qty, unitPriceRaw) {
  const norm = String(unitPriceRaw || '').trim().replace(',', '.');
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(norm);
  if (!m) {
    const unitCents = parseCents(norm) ?? 0;
    return { expectedCents: Math.round(qty * unitCents), exact: false };
  }
  const sign = m[1] === '-' ? -1n : 1n;
  const whole = BigInt(m[2]);
  const frac = (m[3] || '').slice(0, 6).padEnd(6, '0');
  const priceMicros = sign * (whole * 1_000_000n + BigInt(frac));
  const qtyScaled = BigInt(Math.round(qty * 10000));
  const raw = qtyScaled * priceMicros;
  const div = 100_000_000n;
  const half = 50_000_000n;
  const absRaw = raw < 0n ? -raw : raw;
  const rounded = Number((absRaw + half) / div);
  return {
    expectedCents: raw < 0n ? -rounded : rounded,
    exact: absRaw % div === 0n,
  };
}

function computeVatCents(basisCents, ratePercent) {
  const rateScaled = Math.round(ratePercent * 100);
  const raw = basisCents * rateScaled;
  const sign = raw < 0 ? -1 : 1;
  return {
    expectedCents: sign * Math.floor((Math.abs(raw) + 5000) / 10000),
    exact: Math.abs(raw) % 10000 === 0,
  };
}

function formatEur(cents, currency = 'EUR') {
  const sign = cents < 0 ? '-' : '';
  return `${sign}${(Math.abs(cents) / 100).toFixed(2)} ${currency}`;
}

function isCleanEmail(val) {
  const s = String(val || '').trim();
  if (!s || /\s/.test(s) || /^mailto:/i.test(s)) return false;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

/**
 * Runs deterministic KoSIT BR-DE, Leitweg-ID, EN 16931 VAT/arithmetic, and Peppol BIS 3.0 pre-checks.
 */
export function checkXRechnungBrDe(rawXml) {
  const cleaned = stripCommentsAndCdata(rawXml).trim();
  const isCii = /<(?:[A-Za-z0-9_-]+:)?CrossIndustryInvoice\b/i.test(cleaned);
  const isUbl = !isCii && /<(?:[A-Za-z0-9_-]+:)?(?:Invoice|CreditNote)\b/i.test(cleaned);
  const syntax = isUbl ? 'ubl' : isCii ? 'cii' : 'unknown';

  const findings = [];
  let passedCount = 0;

  const fail = (code, btRef, message, hint) =>
    findings.push({ code, severity: 'FAIL', btRef, message, hint });
  const warn = (code, btRef, message, hint) =>
    findings.push({ code, severity: 'WARN', btRef, message, hint });
  const pass = () => {
    passedCount += 1;
  };

  if (syntax === 'unknown') {
    fail(
      'XML-ROOT',
      'Root',
      'Input is not a recognized UBL 2.1 (<Invoice>/<CreditNote>) or CII (<CrossIndustryInvoice>) e-invoice.',
      'Pass a complete XRechnung, ZUGFeRD, Factur-X, or Peppol BIS 3.0 XML invoice file.'
    );
    return { ok: false, syntax, format: 'Unknown', invoiceNumber: null, passedCount: 0, findings };
  }

  let profileUrn = '';
  let profileId = '';
  let invoiceNumber = '';
  let typeCode = '380';
  let currency = 'EUR';
  let buyerRef = '';
  let orderRef = '';
  let dueDate = '';
  let paymentTerms = '';
  let sellerCountry = '';
  let buyerCountry = '';
  let sellerCity = '';
  let sellerPostcode = '';
  let buyerCity = '';
  let buyerPostcode = '';
  let sellerContactBlock = null;
  let sellerContactName = '';
  let sellerContactPhone = '';
  let sellerContactEmail = '';
  let sellerVatId = '';
  let sellerTaxNum = '';
  let sellerEndpoint = null;
  let buyerEndpoint = null;
  let paymentMeansBlock = null;
  let paymentMeansCode = '';
  let iban = '';
  let precedingRef = '';
  let lines = [];
  let taxSubtotals = [];
  let hasLineAllowance = false;
  let lineNetTotalCents = null;
  let allowanceTotalCents = 0;
  let chargeTotalCents = 0;
  let taxBasisTotalCents = null;
  let taxTotalCents = null;
  let grandTotalCents = null;
  let prepaidCents = 0;
  let roundingCents = 0;
  let duePayableCents = null;
  let buyerEndpointScheme = '';

  if (isUbl) {
    profileUrn = firstTag(cleaned, 'CustomizationID')?.text || '';
    profileId = firstTag(cleaned, 'ProfileID')?.text || '';
    invoiceNumber = firstTag(cleaned, 'ID')?.text || '';
    typeCode =
      firstTag(cleaned, 'InvoiceTypeCode')?.text ||
      firstTag(cleaned, 'CreditNoteTypeCode')?.text ||
      '380';
    currency = firstTag(cleaned, 'DocumentCurrencyCode')?.text || 'EUR';
    buyerRef = firstTag(cleaned, 'BuyerReference')?.text || '';
    orderRef = firstTag(firstTag(cleaned, 'OrderReference')?.text || '', 'ID')?.text || '';
    dueDate = firstTag(cleaned, 'DueDate')?.text || '';
    paymentTerms = firstTag(firstTag(cleaned, 'PaymentTerms')?.text || '', 'Note')?.text || '';
    precedingRef =
      firstTag(firstTag(cleaned, 'BillingReference')?.text || '', 'ID')?.text || '';

    const sellerParty = firstTag(cleaned, 'AccountingSupplierParty')?.text || '';
    const sellerAddr = firstTag(sellerParty, 'PostalAddress')?.text || '';
    sellerCity = firstTag(sellerAddr, 'CityName')?.text || '';
    sellerPostcode = firstTag(sellerAddr, 'PostalZone')?.text || '';
    sellerCountry = (firstTag(sellerAddr, 'IdentificationCode')?.text || '').toUpperCase();

    sellerEndpoint = firstTag(sellerParty, 'EndpointID');
    sellerContactBlock = firstTag(sellerParty, 'Contact');
    if (sellerContactBlock) {
      sellerContactName = firstTag(sellerContactBlock.text, 'Name')?.text || '';
      sellerContactPhone = firstTag(sellerContactBlock.text, 'Telephone')?.text || '';
      sellerContactEmail = firstTag(sellerContactBlock.text, 'ElectronicMail')?.text || '';
    }
    for (const ts of allTags(sellerParty, 'PartyTaxScheme')) {
      const cid = firstTag(ts.text, 'CompanyID')?.text || '';
      const scheme = (firstTag(firstTag(ts.text, 'TaxScheme')?.text || '', 'ID')?.text || '').toUpperCase();
      if (scheme === 'VAT') sellerVatId = cid;
      else if (cid) sellerTaxNum = cid;
    }

    const buyerParty = firstTag(cleaned, 'AccountingCustomerParty')?.text || '';
    const buyerAddr = firstTag(buyerParty, 'PostalAddress')?.text || '';
    buyerCity = firstTag(buyerAddr, 'CityName')?.text || '';
    buyerPostcode = firstTag(buyerAddr, 'PostalZone')?.text || '';
    buyerCountry = (firstTag(buyerAddr, 'IdentificationCode')?.text || '').toUpperCase();
    buyerEndpoint = firstTag(buyerParty, 'EndpointID');
    buyerEndpointScheme = buyerEndpoint ? getAttr(buyerEndpoint.attrs, 'schemeID') : '';

    paymentMeansBlock = firstTag(cleaned, 'PaymentMeans');
    if (paymentMeansBlock) {
      paymentMeansCode = firstTag(paymentMeansBlock.text, 'PaymentMeansCode')?.text || '';
      const payeeAcct = firstTag(paymentMeansBlock.text, 'PayeeFinancialAccount')?.text || '';
      iban = firstTag(payeeAcct, 'ID')?.text || '';
    }

    const rawLines = [
      ...allTags(cleaned, 'InvoiceLine'),
      ...allTags(cleaned, 'CreditNoteLine'),
    ];
    lines = rawLines.map((l, idx) => {
      if (allTags(l.text, 'AllowanceCharge').length > 0) hasLineAllowance = true;
      const id = firstTag(l.text, 'ID')?.text || String(idx + 1);
      const qtyRaw =
        firstTag(l.text, 'InvoicedQuantity')?.text ||
        firstTag(l.text, 'CreditedQuantity')?.text ||
        '1';
      const lineTotalCents = parseCents(firstTag(l.text, 'LineExtensionAmount')?.text) ?? 0;
      const priceBlock = firstTag(l.text, 'Price')?.text || '';
      const unitPriceRaw = firstTag(priceBlock, 'PriceAmount')?.text || '';
      const taxCat = firstTag(l.text, 'ClassifiedTaxCategory')?.text || '';
      const catCode = (firstTag(taxCat, 'ID')?.text || '').toUpperCase();
      const rate = parseDecimal(firstTag(taxCat, 'Percent')?.text, 0);
      return {
        id,
        qty: parseDecimal(qtyRaw, 1),
        unitPriceRaw,
        lineTotalCents,
        catCode,
        rate,
      };
    });

    const taxTotalBlock = firstTag(cleaned, 'TaxTotal')?.text || '';
    taxTotalCents = parseCents(firstTag(taxTotalBlock, 'TaxAmount')?.text);
    taxSubtotals = allTags(taxTotalBlock, 'TaxSubtotal').map((sub) => {
      const cat = firstTag(sub.text, 'TaxCategory')?.text || '';
      return {
        basisCents: parseCents(firstTag(sub.text, 'TaxableAmount')?.text) ?? 0,
        taxCents: parseCents(firstTag(sub.text, 'TaxAmount')?.text) ?? 0,
        catCode: (firstTag(cat, 'ID')?.text || 'S').toUpperCase(),
        rate: parseDecimal(firstTag(cat, 'Percent')?.text, 0),
        hasReason: Boolean(
          firstTag(cat, 'TaxExemptionReason')?.text ||
          firstTag(cat, 'TaxExemptionReasonCode')?.text
        ),
      };
    });

    const mon = firstTag(cleaned, 'LegalMonetaryTotal')?.text || '';
    lineNetTotalCents = parseCents(firstTag(mon, 'LineExtensionAmount')?.text);
    allowanceTotalCents = parseCents(firstTag(mon, 'AllowanceTotalAmount')?.text) ?? 0;
    chargeTotalCents = parseCents(firstTag(mon, 'ChargeTotalAmount')?.text) ?? 0;
    taxBasisTotalCents = parseCents(firstTag(mon, 'TaxExclusiveAmount')?.text);
    grandTotalCents = parseCents(firstTag(mon, 'TaxInclusiveAmount')?.text);
    prepaidCents = parseCents(firstTag(mon, 'PrepaidAmount')?.text) ?? 0;
    roundingCents = parseCents(firstTag(mon, 'PayableRoundingAmount')?.text) ?? 0;
    duePayableCents = parseCents(firstTag(mon, 'PayableAmount')?.text);
  } else {
    // CII
    const docCtx = firstTag(cleaned, 'ExchangedDocumentContext')?.text || '';
    profileUrn =
      firstTag(firstTag(docCtx, 'GuidelineSpecifiedDocumentContextParameter')?.text || '', 'ID')
        ?.text || '';
    profileId =
      firstTag(
        firstTag(docCtx, 'BusinessProcessSpecifiedDocumentContextParameter')?.text || '',
        'ID'
      )?.text || '';
    const doc = firstTag(cleaned, 'ExchangedDocument')?.text || '';
    invoiceNumber = firstTag(doc, 'ID')?.text || '';
    typeCode = firstTag(doc, 'TypeCode')?.text || '380';

    const agreement = firstTag(cleaned, 'ApplicableHeaderTradeAgreement')?.text || '';
    buyerRef = firstTag(agreement, 'BuyerReference')?.text || '';
    orderRef =
      firstTag(firstTag(agreement, 'BuyerOrderReferencedDocument')?.text || '', 'IssuerAssignedID')
        ?.text || '';

    const sellerParty = firstTag(agreement, 'SellerTradeParty')?.text || '';
    const sellerAddr = firstTag(sellerParty, 'PostalTradeAddress')?.text || '';
    sellerCity = firstTag(sellerAddr, 'CityName')?.text || '';
    sellerPostcode = firstTag(sellerAddr, 'PostcodeCode')?.text || '';
    sellerCountry = (firstTag(sellerAddr, 'CountryID')?.text || '').toUpperCase();
    sellerEndpoint = firstTag(
      firstTag(sellerParty, 'URIUniversalCommunication')?.text || '',
      'URIID'
    );
    sellerContactBlock = firstTag(sellerParty, 'DefinedTradeContact');
    if (sellerContactBlock) {
      sellerContactName =
        firstTag(sellerContactBlock.text, 'PersonName')?.text ||
        firstTag(sellerContactBlock.text, 'DepartmentName')?.text ||
        '';
      sellerContactPhone = firstTag(sellerContactBlock.text, 'CompleteNumber')?.text || '';
      sellerContactEmail =
        firstTag(
          firstTag(sellerContactBlock.text, 'EmailURIUniversalCommunication')?.text || '',
          'URIID'
        )?.text || '';
    }
    for (const reg of allTags(sellerParty, 'SpecifiedTaxRegistration')) {
      const idTag = firstTag(reg.text, 'ID');
      if (!idTag) continue;
      const scheme = getAttr(idTag.attrs, 'schemeID').toUpperCase();
      if (scheme === 'VA' || (!scheme && /^DE[0-9]{9}$/i.test(idTag.text))) sellerVatId = idTag.text;
      else if (idTag.text) sellerTaxNum = idTag.text;
    }

    const buyerParty = firstTag(agreement, 'BuyerTradeParty')?.text || '';
    const buyerAddr = firstTag(buyerParty, 'PostalTradeAddress')?.text || '';
    buyerCity = firstTag(buyerAddr, 'CityName')?.text || '';
    buyerPostcode = firstTag(buyerAddr, 'PostcodeCode')?.text || '';
    buyerCountry = (firstTag(buyerAddr, 'CountryID')?.text || '').toUpperCase();
    buyerEndpoint = firstTag(
      firstTag(buyerParty, 'URIUniversalCommunication')?.text || '',
      'URIID'
    );
    buyerEndpointScheme = buyerEndpoint ? getAttr(buyerEndpoint.attrs, 'schemeID') : '';

    const settlement = firstTag(cleaned, 'ApplicableHeaderTradeSettlement')?.text || '';
    currency = firstTag(settlement, 'InvoiceCurrencyCode')?.text || 'EUR';
    paymentMeansBlock = firstTag(settlement, 'SpecifiedTradeSettlementPaymentMeans');
    if (paymentMeansBlock) {
      paymentMeansCode = firstTag(paymentMeansBlock.text, 'TypeCode')?.text || '';
      iban = firstTag(paymentMeansBlock.text, 'IBANID')?.text || '';
    }
    const payTermBlock = firstTag(settlement, 'SpecifiedTradePaymentTerms')?.text || '';
    paymentTerms = firstTag(payTermBlock, 'Description')?.text || '';
    dueDate = firstTag(firstTag(payTermBlock, 'DueDateDateTime')?.text || '', 'DateTimeString')?.text || '';
    precedingRef =
      firstTag(firstTag(settlement, 'InvoiceReferencedDocument')?.text || '', 'IssuerAssignedID')
        ?.text || '';

    lines = allTags(cleaned, 'IncludedSupplyChainTradeLineItem').map((l, idx) => {
      if (allTags(l.text, 'SpecifiedTradeAllowanceCharge').length > 0) hasLineAllowance = true;
      const id = firstTag(l.text, 'LineID')?.text || String(idx + 1);
      const qtyRaw = firstTag(l.text, 'BilledQuantity')?.text || '1';
      const unitPriceRaw =
        firstTag(firstTag(l.text, 'NetPriceProductTradePrice')?.text || '', 'ChargeAmount')?.text ||
        firstTag(l.text, 'ChargeAmount')?.text ||
        '';
      const lineTotalCents = parseCents(firstTag(l.text, 'LineTotalAmount')?.text) ?? 0;
      const taxBlock = firstTag(l.text, 'ApplicableTradeTax')?.text || '';
      const catCode = (firstTag(taxBlock, 'CategoryCode')?.text || '').toUpperCase();
      const rate = parseDecimal(firstTag(taxBlock, 'RateApplicablePercent')?.text, 0);
      return {
        id,
        qty: parseDecimal(qtyRaw, 1),
        unitPriceRaw,
        lineTotalCents,
        catCode,
        rate,
      };
    });

    taxSubtotals = allTags(settlement, 'ApplicableTradeTax').map((tb) => ({
      basisCents: parseCents(firstTag(tb.text, 'BasisAmount')?.text) ?? 0,
      taxCents: parseCents(firstTag(tb.text, 'CalculatedAmount')?.text) ?? 0,
      catCode: (firstTag(tb.text, 'CategoryCode')?.text || 'S').toUpperCase(),
      rate: parseDecimal(firstTag(tb.text, 'RateApplicablePercent')?.text, 0),
      hasReason: Boolean(
        firstTag(tb.text, 'ExemptionReason')?.text ||
        firstTag(tb.text, 'ExemptionReasonCode')?.text
      ),
    }));

    const mon = firstTag(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation')?.text || '';
    lineNetTotalCents = parseCents(firstTag(mon, 'LineTotalAmount')?.text);
    allowanceTotalCents = parseCents(firstTag(mon, 'AllowanceTotalAmount')?.text) ?? 0;
    chargeTotalCents = parseCents(firstTag(mon, 'ChargeTotalAmount')?.text) ?? 0;
    taxBasisTotalCents = parseCents(firstTag(mon, 'TaxBasisTotalAmount')?.text);
    taxTotalCents = parseCents(firstTag(mon, 'TaxTotalAmount')?.text);
    grandTotalCents = parseCents(firstTag(mon, 'GrandTotalAmount')?.text);
    prepaidCents = parseCents(firstTag(mon, 'TotalPrepaidAmount')?.text) ?? 0;
    roundingCents = parseCents(firstTag(mon, 'RoundingAmount')?.text) ?? 0;
    duePayableCents = parseCents(firstTag(mon, 'DuePayableAmount')?.text);
  }

  const profileLower = profileUrn.toLowerCase();
  const isXRechnung = profileLower.includes('xrechnung');
  const isPeppol = profileLower.includes('peppol');
  const isGerman = isXRechnung || sellerCountry === 'DE' || buyerCountry === 'DE';
  const format = isPeppol
    ? 'Peppol BIS Billing 3.0 (UBL 2.1)'
    : isXRechnung
      ? `XRechnung (${syntax.toUpperCase()})`
      : profileLower.includes('zugferd')
        ? 'ZUGFeRD 2.3 (CII)'
        : profileLower.includes('factur-x')
          ? 'Factur-X 1.0 (CII)'
          : `EN 16931 (${syntax.toUpperCase()})`;

  // 0. XSD-DECIMAL: Strict dot-decimal syntax (no German commas or thousands dots)
  const badDecimals = scanInvalidXsdDecimals(cleaned);
  if (badDecimals.length > 0) {
    const sample = badDecimals.slice(0, 4).map((b) => `<${b.tag}>="${b.rawVal}"`).join(', ');
    fail(
      'XSD-DECIMAL',
      'XSD Decimal',
      `Found ${badDecimals.length} non-XSD decimal value(s) (${sample}).`,
      'Replace commas and thousands dots with ASCII dot decimals (e.g. 1250.00, never 1.250,00 or 100,00).'
    );
  } else {
    pass();
  }

  // 1. BR-DE-21: XRechnung 3.0 URN
  if (isXRechnung) {
    const validXr30 =
      profileLower === 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0' ||
      profileLower.startsWith('urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0#');
    if (!validXr30) {
      fail(
        'BR-DE-21',
        'BT-24',
        `Outdated or invalid XRechnung Specification ID: "${profileUrn || 'empty'}".`,
        'Set BT-24 to urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0'
      );
    } else {
      pass();
    }
  }

  // 2. BR-DE-17 & BR-DE-26: Invoice Type Code
  if (isGerman) {
    if (!ALLOWED_XRECHNUNG_TYPE_CODES.has(typeCode)) {
      fail(
        'BR-DE-17',
        'BT-3',
        `Unsupported German invoice type code "${typeCode}".`,
        'Use 380 (commercial invoice), 381 (credit note), 384 (corrected invoice), or 326 (partial invoice).'
      );
    } else {
      pass();
    }
    if (typeCode === '384' && !precedingRef) {
      warn(
        'BR-DE-26',
        'BG-3 / BT-25',
        'Corrected invoice (code 384) is missing Preceding Invoice Reference (BG-3).',
        'Add original invoice number in BillingReference (UBL) or InvoiceReferencedDocument (CII).'
      );
    }
  }

  // 3. BR-DE-15: BuyerReference / Leitweg-ID
  if (isGerman) {
    if (!buyerRef && isXRechnung) {
      fail(
        'BR-DE-15',
        'BT-10',
        'Mandatory BuyerReference (BT-10 / Leitweg-ID) is missing.',
        'Add BuyerReference with the authority Leitweg-ID (B2G) or buyer routing reference (B2B).'
      );
    } else if (buyerRef && looksLikeGermanLeitwegId(buyerRef, buyerEndpointScheme)) {
      const lw = validateLeitwegId(buyerRef);
      if (!lw.valid) {
        fail(
          'BR-DE-15',
          'BT-10',
          `Invalid Leitweg-ID "${buyerRef}": ${lw.reason}.`,
          'Fix the trailing 2 ISO 7064 Mod-97-10 check digits in BT-10.'
        );
      } else {
        pass();
      }
    } else if (buyerRef) {
      pass();
    }
  }

  // 4. BR-DE-2, BR-DE-5, BR-DE-6, BR-DE-7, BR-DE-27, BR-DE-28: Seller Contact (XRechnung)
  if (isXRechnung) {
    if (!sellerContactBlock) {
      fail(
        'BR-DE-2',
        'BG-6',
        'Mandatory Seller Contact group (BG-6) is missing.',
        'Add Contact (UBL) or DefinedTradeContact (CII) with name (BT-41), phone (BT-42), and email (BT-43).'
      );
    } else {
      pass();
      if (!sellerContactName) {
        fail('BR-DE-5', 'BT-41', 'Seller Contact Name / Department (BT-41) is empty.', 'Populate BT-41.');
      } else pass();
      if (!sellerContactPhone) {
        fail('BR-DE-6', 'BT-42', 'Seller Contact Telephone (BT-42) is empty.', 'Populate BT-42.');
      } else if ((sellerContactPhone.match(/\d/g) || []).length < 3) {
        warn('BR-DE-27', 'BT-42', `Seller Contact Telephone "${sellerContactPhone}" has fewer than 3 digits.`, 'Use a real business telephone number.');
      } else pass();
      if (!sellerContactEmail) {
        fail('BR-DE-7', 'BT-43', 'Seller Contact Email (BT-43) is empty.', 'Populate BT-43.');
      } else if (!isCleanEmail(sellerContactEmail)) {
        warn('BR-DE-28', 'BT-43', `Seller Contact Email "${sellerContactEmail}" is invalid.`, 'Use one clean email address without spaces or mailto:.');
      } else pass();
    }
  }

  // 5. BR-DE-3, 4, 8, 9: Seller & Buyer City / Postcode
  if (isGerman) {
    if (!sellerCity) fail('BR-DE-3', 'BT-37', 'Seller City (BT-37) is missing.', 'Populate CityName in seller postal address.');
    else pass();
    if (!sellerPostcode) fail('BR-DE-4', 'BT-38', 'Seller Postcode (BT-38) is missing.', 'Populate PostalZone / PostcodeCode in seller address.');
    else pass();
    if (!buyerCity) fail('BR-DE-8', 'BT-52', 'Buyer City (BT-52) is missing.', 'Populate CityName in buyer postal address.');
    else pass();
    if (!buyerPostcode) fail('BR-DE-9', 'BT-53', 'Buyer Postcode (BT-53) is missing.', 'Populate PostalZone / PostcodeCode in buyer address.');
    else pass();
  }

  // 6. BR-DE-16: Seller German VAT ID or Tax Number
  if (isGerman && sellerCountry === 'DE') {
    const validVat = Boolean(sellerVatId && validateGermanVat(sellerVatId).valid);
    const hasTaxNum = sellerTaxNum.length >= 8;
    if (!validVat && !hasTaxNum) {
      fail(
        'BR-DE-16',
        'BT-31 / BT-32',
        sellerVatId
          ? `Seller German VAT ID "${sellerVatId}" is invalid (expected DE + 9 digits).`
          : 'Seller VAT ID (BT-31) and local German Tax Number (BT-32) are both missing.',
        'Provide USt-IdNr. (DE + 9 digits) in BT-31 or Steuernummer (scheme FC) in BT-32.'
      );
    } else {
      pass();
    }
  }

  // 7. BR-DE-1, BR-DE-23-a, BR-DE-19: Payment Instructions & IBAN
  if (isGerman) {
    if (!paymentMeansBlock) {
      fail(
        'BR-DE-1',
        'BG-16',
        'Mandatory Payment Instructions group (BG-16) is missing.',
        'Add PaymentMeans (UBL) or SpecifiedTradeSettlementPaymentMeans (CII) with code 58 and IBAN.'
      );
    } else {
      pass();
      if ((paymentMeansCode === '30' || paymentMeansCode === '58') && !iban) {
        fail(
          'BR-DE-23-a',
          'BG-17 / BT-84',
          `Credit transfer payment code ${paymentMeansCode} declared without Payee IBAN (BT-84).`,
          'Add PayeeFinancialAccount/ID (UBL) or PayeePartyCreditorFinancialAccount/IBANID (CII).'
        );
      } else if (iban) {
        const ibanRes = validateIban(iban);
        if (!ibanRes.valid) {
          fail(
            'BR-DE-19',
            'BT-84',
            `Invalid SEPA IBAN "${iban}": ${ibanRes.reason}.`,
            'Check IBAN country length and ISO 13616 Mod-97 check digits.'
          );
        } else {
          pass();
        }
      }
    }
  }

  // 8. PEPPOL-EN16931-R120: Line net arithmetic
  let sumLinesCents = 0;
  for (const l of lines) {
    sumLinesCents += l.lineTotalCents;
    if (!hasLineAllowance && l.unitPriceRaw) {
      const { expectedCents, exact } = computeLineNetCents(l.qty, l.unitPriceRaw);
      const tol = exact ? 0 : 1;
      if (Math.abs(expectedCents - l.lineTotalCents) > tol) {
        fail(
          'PEPPOL-EN16931-R120',
          'BT-131',
          `Line #${l.id}: ${l.qty} × ${l.unitPriceRaw} = ${formatEur(expectedCents, currency)}, declared ${formatEur(l.lineTotalCents, currency)}.`,
          `Update line #${l.id} net amount to ${(expectedCents / 100).toFixed(2)}.`
        );
      } else {
        pass();
      }
    }
  }

  // 9. BR-CO-10, BR-CO-13, BR-CO-14, BR-CO-15, BR-CO-16, BR-CO-17, BR-S-08, BR-CO-25
  if (lines.length > 0 && lineNetTotalCents !== null) {
    if (sumLinesCents !== lineNetTotalCents) {
      fail(
        'BR-CO-10',
        'BT-106',
        `Sum of line net amounts (${formatEur(sumLinesCents, currency)}) != BT-106 (${formatEur(lineNetTotalCents, currency)}).`,
        `Set BT-106 to ${(sumLinesCents / 100).toFixed(2)}.`
      );
    } else pass();
  }

  if (lineNetTotalCents !== null && taxBasisTotalCents !== null) {
    const expectedBasis = lineNetTotalCents - allowanceTotalCents + chargeTotalCents;
    if (expectedBasis !== taxBasisTotalCents) {
      fail(
        'BR-CO-13',
        'BT-109',
        `Expected net total without VAT (${formatEur(expectedBasis, currency)}) != BT-109 (${formatEur(taxBasisTotalCents, currency)}).`,
        `Set BT-109 to ${(expectedBasis / 100).toFixed(2)}.`
      );
    } else pass();
  }

  if (taxSubtotals.length > 0) {
    let sumTaxCents = 0;
    for (const tb of taxSubtotals) {
      sumTaxCents += tb.taxCents;
      const { expectedCents, exact } = computeVatCents(tb.basisCents, tb.rate);
      if (Math.abs(expectedCents - tb.taxCents) > (exact ? 0 : 1)) {
        fail(
          'BR-CO-17',
          'BT-117',
          `VAT ${tb.catCode} ${tb.rate}% on ${formatEur(tb.basisCents, currency)}: expected ${formatEur(expectedCents, currency)}, declared ${formatEur(tb.taxCents, currency)}.`,
          `Update VAT category tax amount (BT-117) to ${(expectedCents / 100).toFixed(2)}.`
        );
      } else pass();

      if (tb.catCode === 'E' && !tb.hasReason) {
        fail(
          'BR-E-10',
          'BT-120 / BT-121',
          'VAT Category E (0% exempt) is missing mandatory Exemption Reason (BT-120 / BT-121).',
          'Add § 19 UStG / statutory exemption text in TaxExemptionReason (UBL) or ExemptionReason (CII).'
        );
      }
      if (tb.catCode === 'AE' && !tb.hasReason) {
        fail(
          'BR-AE-10',
          'BT-120 / BT-121',
          'VAT Category AE (Reverse Charge) is missing mandatory Exemption Reason (BT-120 / VATEX-EU-AE).',
          'Add VATEX-EU-AE and Reverse Charge explanation inside the VAT breakdown.'
        );
      }
    }

    if (taxTotalCents !== null && sumTaxCents !== taxTotalCents) {
      fail(
        'BR-CO-14',
        'BT-110',
        `Sum of VAT breakdowns (${formatEur(sumTaxCents, currency)}) != Total VAT BT-110 (${formatEur(taxTotalCents, currency)}).`,
        `Set BT-110 to ${(sumTaxCents / 100).toFixed(2)}.`
      );
    } else if (taxTotalCents !== null) pass();

    // BR-S-08 (only compare when lines explicitly declare tax categories)
    const linesWithCat = lines.filter((l) => l.catCode);
    if (linesWithCat.length > 0 && allowanceTotalCents === 0 && chargeTotalCents === 0) {
      const lineS = new Map();
      for (const l of linesWithCat) {
        if (l.catCode === 'S') {
          const k = l.rate.toFixed(2);
          lineS.set(k, (lineS.get(k) || 0) + l.lineTotalCents);
        }
      }
      const tbS = new Map();
      for (const tb of taxSubtotals) {
        if (tb.catCode === 'S') {
          const k = tb.rate.toFixed(2);
          tbS.set(k, (tbS.get(k) || 0) + tb.basisCents);
        }
      }
      for (const k of new Set([...lineS.keys(), ...tbS.keys()])) {
        const ls = lineS.get(k) || 0;
        const ts = tbS.get(k) || 0;
        if (ls !== ts) {
          fail(
            'BR-S-08',
            'BT-116',
            `Category S (${Number(k)}%) lines sum (${formatEur(ls, currency)}) != VAT breakdown basis (${formatEur(ts, currency)}).`,
            'Group Category S line net amounts separately per VAT rate in BT-116.'
          );
        }
      }
    }
  }

  if (taxBasisTotalCents !== null && taxTotalCents !== null && grandTotalCents !== null) {
    const expectedGross = taxBasisTotalCents + taxTotalCents;
    if (expectedGross !== grandTotalCents) {
      fail(
        'BR-CO-15',
        'BT-112',
        `Net (${formatEur(taxBasisTotalCents, currency)}) + VAT (${formatEur(taxTotalCents, currency)}) = ${formatEur(expectedGross, currency)}, declared BT-112 is ${formatEur(grandTotalCents, currency)}.`,
        `Update BT-112 (TaxInclusiveAmount / GrandTotalAmount) to ${(expectedGross / 100).toFixed(2)}.`
      );
    } else pass();
  }

  if (grandTotalCents !== null && duePayableCents !== null) {
    const expectedPayable = grandTotalCents - prepaidCents + roundingCents;
    if (expectedPayable !== duePayableCents) {
      fail(
        'BR-CO-16',
        'BT-115',
        `Gross (${formatEur(grandTotalCents, currency)}) - Prepaid (${formatEur(prepaidCents, currency)}) = ${formatEur(expectedPayable, currency)}, declared BT-115 is ${formatEur(duePayableCents, currency)}.`,
        `Update BT-115 (PayableAmount / DuePayableAmount) to ${(expectedPayable / 100).toFixed(2)}.`
      );
    } else pass();
  }

  if (duePayableCents !== null && duePayableCents > 0 && !dueDate && !paymentTerms) {
    fail(
      'BR-CO-25',
      'BT-9 / BT-20',
      'Positive payable amount requires either Payment Due Date (BT-9) or Payment Terms (BT-20).',
      'Populate DueDate (BT-9) and/or PaymentTerms (BT-20).'
    );
  } else if (duePayableCents !== null && duePayableCents > 0) {
    pass();
  }

  // 10. Peppol BIS 3.0 rules
  if (isPeppol) {
    if (!profileId) {
      fail('PEPPOL-EN16931-R001', 'BT-23', 'Missing mandatory Peppol Business Process ProfileID (BT-23).', 'Add <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>.');
    } else pass();
    if (!buyerRef && !orderRef) {
      fail('PEPPOL-EN16931-R003', 'BT-10 / BT-13', 'Missing both BuyerReference (BT-10) and OrderReference (BT-13).', 'Provide at least BuyerReference or OrderReference.');
    } else pass();
  }
  if (isPeppol || isXRechnung) {
    if (!sellerEndpoint || !sellerEndpoint.text || !getAttr(sellerEndpoint.attrs, 'schemeID')) {
      fail('PEPPOL-EN16931-R020', 'BT-34', 'Missing Seller Electronic Address (BT-34 / EndpointID with schemeID).', 'Add EndpointID with schemeID="EM" or "9930" on Seller party.');
    } else pass();
    if (!buyerEndpoint || !buyerEndpoint.text || !getAttr(buyerEndpoint.attrs, 'schemeID')) {
      fail('PEPPOL-EN16931-R010', 'BT-49', 'Missing Buyer Electronic Address (BT-49 / EndpointID with schemeID).', 'Add EndpointID with schemeID="EM" or "0204" on Buyer party.');
    } else pass();
  }

  const fatalCount = findings.filter((f) => f.severity === 'FAIL').length;
  const warningCount = findings.filter((f) => f.severity === 'WARN').length;
  return {
    ok: fatalCount === 0,
    syntax,
    format,
    invoiceNumber: invoiceNumber || null,
    passedCount,
    fatalCount,
    warningCount,
    findings,
  };
}

function runCli() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const fileArgs = args.filter((a) => !a.startsWith('--') && !a.startsWith('-'));

  if (fileArgs.length === 0 || args.includes('--help') || args.includes('-h')) {
    console.log(`XRechnung 3.0 & ZUGFeRD 2.3 Offline KoSIT BR-DE / Leitweg-ID / VAT Pre-Check CLI

Usage:
  node bin/check-xrechnung-br-de.mjs [--strict] <invoice.xml>`);
    process.exit(0);
  }

  const filePath = path.resolve(fileArgs[0]);
  const content = fs.readFileSync(filePath, 'utf8');
  const res = checkXRechnungBrDe(content);

  console.log(`File: ${fileArgs[0]}`);
  console.log(
    `Status: ${res.ok && (!strict || res.warningCount === 0) ? 'PASS' : 'FAIL'} (${res.format}${res.invoiceNumber ? ` · #${res.invoiceNumber}` : ''})`
  );
  console.log(`Checks: ${res.passedCount} passed · ${res.fatalCount} fatal · ${res.warningCount} warning`);
  for (const f of res.findings) {
    console.log(`  [${f.severity}] ${f.code} (${f.btRef}): ${f.message}`);
    console.log(`         Fix: ${f.hint}`);
  }

  const exitOk = res.ok && (!strict || res.warningCount === 0);
  process.exit(exitOk ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli();
}
