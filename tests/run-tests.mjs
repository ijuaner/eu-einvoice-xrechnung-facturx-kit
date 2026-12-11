import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import {
  validateFrenchTva,
  validateGermanVat,
  validateIban,
  validateInvoiceDocument,
  validateLeitwegId,
  validateSiret,
} from '../bin/validate-eu-einvoice.mjs';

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
const frValid = validateInvoiceDocument(
  fs.readFileSync(new URL('../samples/fr-facturx-autoentrepreneur-valid.xml', import.meta.url), 'utf8')
);
assert.equal(frValid.ok, true, `Expected French sample valid: ${frValid.checks.map((c) => `${c.id}:${c.status}`).join(', ')}`);

// 4. Broken sample catches line sum, gross total, IBAN, and Leitweg-ID errors
const broken = validateInvoiceDocument(
  fs.readFileSync(new URL('../samples/de-xrechnung-math-error-sample.xml', import.meta.url), 'utf8')
);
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

console.log('ALL TESTS PASSED (eu-einvoice-xrechnung-facturx-kit)');
