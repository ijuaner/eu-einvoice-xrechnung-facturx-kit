import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  validateFrenchTva,
  validateGermanVat,
  validateIban,
  validateInvoiceDocument,
  validateLeitwegId,
  validateSiret,
} from '../bin/validate-eu-einvoice.mjs';
import {
  detectPdfA3Marker,
  inspectHybridPdfXml,
} from '../bin/check-hybrid-pdf-xml.mjs';
import { checkXRechnungBrDe } from '../bin/check-xrechnung-br-de.mjs';

// 1. Unit checks for EU identifiers
assert.equal(validateIban('DE89 3704 0044 0532 0130 00').valid, true);
assert.equal(validateIban('DE00 3704 0044 0532 0130 00').valid, false);
assert.equal(validateLeitwegId('04011000-1234512345-06').valid, true);
assert.equal(validateLeitwegId('04011000-1234512345-99').valid, false);
assert.equal(validateSiret('12345678200010').valid, true);
assert.equal(validateSiret('12345678200019').valid, false);
assert.equal(validateFrenchTva('FR11123456782').valid, true);
assert.equal(validateFrenchTva('FR99123456782').valid, false);
assert.equal(validateGermanVat('DE123456789').valid, true);

// 2. Valid German XRechnung sample
const deValid = validateInvoiceDocument(
  fs.readFileSync(new URL('../samples/de-xrechnung-kleinunternehmer-valid.xml', import.meta.url), 'utf8')
);
assert.equal(deValid.ok, true, `Expected German sample valid: ${deValid.checks.map((c) => `${c.id}:${c.status}`).join(', ')}`);

// 3. Valid French Factur-X sample
const frValidXml = fs.readFileSync(
  new URL('../samples/fr-facturx-autoentrepreneur-valid.xml', import.meta.url),
  'utf8'
);
const frValid = validateInvoiceDocument(frValidXml);
assert.equal(frValid.ok, true, `Expected French sample valid: ${frValid.checks.map((c) => `${c.id}:${c.status}`).join(', ')}`);

// 4. Broken sample catches line sum, gross total, IBAN, and Leitweg-ID errors
const brokenXml = fs.readFileSync(
  new URL('../samples/de-xrechnung-math-error-sample.xml', import.meta.url),
  'utf8'
);
const broken = validateInvoiceDocument(brokenXml);
assert.equal(broken.ok, false);
const failedIds = new Set(broken.checks.filter((c) => c.status === 'FAIL').map((c) => c.id));
assert.ok(failedIds.has('MATH_LINES'));
assert.ok(failedIds.has('MATH_GROSS'));
assert.ok(failedIds.has('IBAN'));
assert.ok(failedIds.has('LEITWEG_ID'));

// 5. Python CLI end-to-end check
const pyOut = execFileSync('python3', [
  'python/check_eu_ids.py',
  '--iban', 'FR7630006000011234567890189',
  '--leitweg', '04011000-1234512345-06',
  '--siret', '12345678200010',
  '--fr-tva', 'FR11123456782',
], { encoding: 'utf8' });
assert.ok(pyOut.includes('[PASS] IBAN'));
assert.ok(pyOut.includes('[PASS] LEITWEG_ID'));
assert.ok(pyOut.includes('[PASS] FR_SIRET'));
assert.ok(pyOut.includes('[PASS] FR_TVA'));

// 6. Zero-dep hybrid PDF/A-3 vs plain flat PDF presence checker (compressed sample)
const hybridSampleBytes = fs.readFileSync(
  new URL('../samples/fr-facturx-hybrid-valid.pdf', import.meta.url)
);
const hybridRes = inspectHybridPdfXml(hybridSampleBytes, 'fr-facturx-hybrid-valid.pdf');
assert.equal(hybridRes.isPdf, true);
assert.equal(hybridRes.ok, true);
assert.equal(hybridRes.verdict, 'HYBRID_PDF_VALID');
assert.equal(hybridRes.hasEmbeddedXml, true);
assert.equal(hybridRes.pdfA3Detected, true);
assert.equal(detectPdfA3Marker(hybridSampleBytes), true);
assert.ok(hybridRes.detectedAttachmentNames.includes('factur-x.xml'));
assert.ok(hybridRes.extractedXmlBytes > 1000);
assert.equal(hybridRes.xmlValidation?.ok, true);
assert.equal(hybridRes.xmlValidation?.invoiceNumber, 'FA-2026-0088');

// 7. Plain flat PDF sample (zero embedded XML) flagged cleanly
const flatSampleBytes = fs.readFileSync(
  new URL('../samples/fr-plain-flat-no-xml.pdf', import.meta.url)
);
const flatRes = inspectHybridPdfXml(flatSampleBytes, 'fr-plain-flat-no-xml.pdf');
assert.equal(flatRes.isPdf, true);
assert.equal(flatRes.ok, false);
assert.equal(flatRes.verdict, 'FLAT_PDF_NO_XML');
assert.equal(flatRes.hasEmbeddedXml, false);
assert.equal(flatRes.pdfA3Detected, false);
assert.equal(flatRes.extractedXml, null);

// 8. Uncompressed embedded XML & embedded broken XML detection + non-PDF guard
const uncompressedHybrid = Buffer.from(
  `%PDF-1.7\n1 0 obj\n<< /Type /Filespec /UF (factur-x.xml) >>\nendobj\n2 0 obj\n<< /Length ${Buffer.byteLength(frValidXml, 'utf8')} >>\nstream\n${frValidXml}\nendstream\nendobj\n%%EOF\n`,
  'utf8'
);
const uncompressedRes = inspectHybridPdfXml(uncompressedHybrid, 'uncompressed-hybrid.pdf');
assert.equal(uncompressedRes.ok, true);
assert.equal(uncompressedRes.verdict, 'HYBRID_PDF_VALID');
assert.equal(uncompressedRes.hasEmbeddedXml, true);

const compressedBroken = zlib.deflateSync(Buffer.from(brokenXml, 'utf8'));
const brokenHybrid = Buffer.concat([
  Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Filespec /UF (xrechnung.xml) >>\nendobj\n2 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'latin1'),
  compressedBroken,
  Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
]);
const brokenHybridRes = inspectHybridPdfXml(brokenHybrid, 'broken-hybrid.pdf');
assert.equal(brokenHybridRes.ok, false);
assert.equal(brokenHybridRes.verdict, 'HYBRID_PDF_XML_ISSUES');
assert.equal(brokenHybridRes.hasEmbeddedXml, true);
assert.equal(brokenHybridRes.xmlValidation?.ok, false);

const notPdfRes = inspectHybridPdfXml(Buffer.from('not a pdf document'), 'notes.txt');
assert.equal(notPdfRes.isPdf, false);
assert.equal(notPdfRes.ok, false);
assert.equal(notPdfRes.verdict, 'NOT_A_PDF');

// 8b. Regression: FlateDecode stream whose binary Adler-32 checksum ends in 0x0a or 0x0d must still inflate cleanly
let eolChecksumBuf = null;
for (let pad = 1; pad <= 300; pad += 1) {
  // 'a' (0x61 = 97, coprime to 256) shifts Adler-32 s1 mod 256 across all 256 values
  const variantXml = `${frValidXml}\n<!-- ${'a'.repeat(pad)} -->`;
  const deflated = zlib.deflateSync(Buffer.from(variantXml, 'utf8'));
  const lastByte = deflated[deflated.length - 1];
  if (lastByte === 0x0a || lastByte === 0x0d) {
    eolChecksumBuf = deflated;
    break;
  }
}
assert.ok(eolChecksumBuf, 'Expected to synthesize a FlateDecode payload ending in 0x0a or 0x0d');
const eolChecksumHybrid = Buffer.concat([
  Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Filespec /UF (factur-x.xml) >>\nendobj\n2 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'latin1'),
  eolChecksumBuf,
  Buffer.from('\r\nendstream\nendobj\n%%EOF\n', 'latin1'),
]);
const eolChecksumRes = inspectHybridPdfXml(eolChecksumHybrid, 'adler-eol-hybrid.pdf');
assert.equal(eolChecksumRes.ok, true, `Expected FlateDecode payload ending in 0x0a/0x0d to pass: ${eolChecksumRes.summary}`);
assert.equal(eolChecksumRes.verdict, 'HYBRID_PDF_VALID');
assert.equal(eolChecksumRes.hasEmbeddedXml, true);

// 8c. Regression: plain flat PDF mentioning "factur-x.xml" in visible page text must NOT report false attachment names
const flatMentioningFacturx = Buffer.from(
  '%PDF-1.7\n1 0 obj\n<< /Length 66 >>\nstream\nBT /F1 10 Tf (Note: PDF simple sans factur-x.xml integre.) Tj ET\nendstream\nendobj\n%%EOF\n',
  'utf8'
);
const flatMentionRes = inspectHybridPdfXml(flatMentioningFacturx, 'plain-mentions-facturx.pdf');
assert.equal(flatMentionRes.verdict, 'FLAT_PDF_NO_XML');
assert.equal(flatMentionRes.hasEmbeddedXml, false);
assert.deepEqual(flatMentionRes.detectedAttachmentNames, []);

// 9. CLI end-to-end exit code check (0 for valid hybrid PDF, 1 for plain flat PDF)
const hybridCliOut = execFileSync('node', [
  'bin/check-hybrid-pdf-xml.mjs',
  'samples/fr-facturx-hybrid-valid.pdf',
], { encoding: 'utf8' });
assert.ok(hybridCliOut.includes('Verdict: HYBRID_PDF_VALID (PASS)'));
assert.ok(hybridCliOut.includes('Embedded XML: YES'));
assert.ok(hybridCliOut.includes('PDF/A-3 Marker: YES'));

let flatCliFailedAsExpected = false;
try {
  execFileSync('node', [
    'bin/check-hybrid-pdf-xml.mjs',
    'samples/fr-plain-flat-no-xml.pdf',
  ], { encoding: 'utf8', stdio: 'pipe' });
} catch (err) {
  flatCliFailedAsExpected =
    err.status === 1 && String(err.stdout || '').includes('Verdict: FLAT_PDF_NO_XML (FAIL)');
}
assert.equal(flatCliFailedAsExpected, true, 'Expected CLI to exit 1 on plain flat PDF without embedded XML');

// 10. KoSIT BR-DE / Leitweg-ID / VAT arithmetic pre-check CLI & library tests (v1.2.0)
const brDeBrokenXml = fs.readFileSync(
  new URL('../samples/de-xrechnung-br-de-errors-sample.xml', import.meta.url),
  'utf8'
);
const brDeBrokenRes = checkXRechnungBrDe(brDeBrokenXml);
assert.equal(brDeBrokenRes.ok, false);
const brDeCodes = new Set(brDeBrokenRes.findings.map((f) => f.code));
for (const expectedCode of ['BR-DE-21', 'BR-DE-15', 'BR-DE-2', 'BR-DE-19', 'BR-CO-17', 'BR-CO-15']) {
  assert.ok(brDeCodes.has(expectedCode), `Expected ${expectedCode} in findings: ${[...brDeCodes].join(', ')}`);
}
const lwFinding = brDeBrokenRes.findings.find((f) => f.code === 'BR-DE-15');
assert.ok(lwFinding && lwFinding.message.includes('expected 54'), `Expected check digit 54 hint: ${lwFinding?.message}`);

// Clean XRechnung 3.0 UBL fixture passes 0 fatal / 0 warnings via library and CLI
const cleanXr30File = fs.readFileSync(
  new URL('../samples/de-xrechnung-30-valid.xml', import.meta.url),
  'utf8'
);
const cleanXr30Res = checkXRechnungBrDe(cleanXr30File);
assert.equal(
  cleanXr30Res.ok,
  true,
  `Expected clean XRechnung 3.0 to pass, got: ${cleanXr30Res.findings.map((f) => `${f.code}:${f.message}`).join('; ')}`
);
assert.equal(cleanXr30Res.warningCount, 0);

const validCliOut = execFileSync('node', [
  'bin/check-xrechnung-br-de.mjs',
  'samples/de-xrechnung-30-valid.xml',
], { encoding: 'utf8' });
assert.ok(validCliOut.includes('Status: PASS'));

// German comma decimals fail XSD-DECIMAL cleanly (never false green)
const commaXml = cleanXr30File.replace('2000.00</cbc:TaxableAmount>', '2.000,00</cbc:TaxableAmount>');
const commaRes = checkXRechnungBrDe(commaXml);
assert.equal(commaRes.ok, false);
assert.ok(commaRes.findings.some((f) => f.code === 'XSD-DECIMAL'));

// Private German B2B numeric BuyerReference (e.g. 2026-0042) must NOT false-positive BR-DE-15
const b2bRefXml = cleanXr30File
  .replace('<cbc:BuyerReference>09162000-0001-54</cbc:BuyerReference>', '<cbc:BuyerReference>2026-0042</cbc:BuyerReference>')
  .replace('schemeID="0204">09162000-0001-54', 'schemeID="EM">ap@buyer.de');
assert.equal(checkXRechnungBrDe(b2bRefXml).ok, true);

// Legacy fixture without line ClassifiedTaxCategory must NOT emit false BR-S-08
const legacyDeRes = checkXRechnungBrDe(
  fs.readFileSync(new URL('../samples/de-xrechnung-kleinunternehmer-valid.xml', import.meta.url), 'utf8')
);
assert.equal(legacyDeRes.findings.some((f) => f.code === 'BR-S-08'), false);

// CII German § 19 UStG missing payment means, tax ID, due date, and Category E reason
const brokenCiiDe = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"
  xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"
  xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>KU-1</ram:ID><ram:TypeCode>380</ram:TypeCode></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>100.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">2</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:CategoryCode>E</ram:CategoryCode><ram:RateApplicablePercent>0.00</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>200.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>Demo</ram:Name><ram:PostalTradeAddress><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Kunde</ram:Name><ram:PostalTradeAddress><ram:PostcodeCode>50667</ram:PostcodeCode><ram:CityName>Koeln</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:ApplicableTradeTax><ram:CalculatedAmount>0.00</ram:CalculatedAmount><ram:BasisAmount>200.00</ram:BasisAmount><ram:CategoryCode>E</ram:CategoryCode><ram:RateApplicablePercent>0.00</ram:RateApplicablePercent></ram:ApplicableTradeTax>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>200.00</ram:LineTotalAmount><ram:TaxBasisTotalAmount>200.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount>0.00</ram:TaxTotalAmount><ram:GrandTotalAmount>200.00</ram:GrandTotalAmount><ram:DuePayableAmount>200.00</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
const brokenCiiCodes = new Set(checkXRechnungBrDe(brokenCiiDe).findings.map((f) => f.code));
for (const expectedCode of ['BR-DE-1', 'BR-DE-3', 'BR-DE-4', 'BR-DE-16', 'BR-CO-25', 'BR-E-10']) {
  assert.ok(brokenCiiCodes.has(expectedCode), `Expected CII ${expectedCode}: ${[...brokenCiiCodes].join(', ')}`);
}

// CLI end-to-end exit code check (1 on broken BR-DE sample)
let brDeCliFailedAsExpected = false;
try {
  execFileSync('node', [
    'bin/check-xrechnung-br-de.mjs',
    'samples/de-xrechnung-br-de-errors-sample.xml',
  ], { encoding: 'utf8', stdio: 'pipe' });
} catch (err) {
  const out = String(err.stdout || '');
  brDeCliFailedAsExpected =
    err.status === 1 && out.includes('[FAIL] BR-DE-15') && out.includes('[FAIL] BR-CO-15');
}
assert.equal(brDeCliFailedAsExpected, true, 'Expected BR-DE CLI to exit 1 and report BR-DE-15 & BR-CO-15');

console.log('ALL TESTS PASSED (eu-einvoice-xrechnung-facturx-kit v1.2.0)');
