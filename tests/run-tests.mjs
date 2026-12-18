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

console.log('ALL TESTS PASSED (eu-einvoice-xrechnung-facturx-kit v1.1.0)');
