#!/usr/bin/env node
/**
 * European E-Invoice Offline Hybrid PDF vs. Plain PDF Checker (Factur-X / ZUGFeRD / XRechnung)
 * Zero dependencies · 100% local · Node.js >= 18 stdlib only (fs, path, zlib)
 *
 * Inspects any local .pdf file to detect whether it is:
 *  - A compliant hybrid PDF/A-3 carrying embedded EN 16931 XML (factur-x.xml / zugferd-invoice.xml / xrechnung.xml), or
 *  - A plain visual PDF lacking embedded XML (rejected by French PA / PDP platforms & German GoBD e-invoice rules).
 *
 * When embedded invoice XML is found (compressed via FlateDecode or uncompressed), this tool
 * automatically validates cent-level math, EU IBAN, Leitweg-ID, SIRET, French TVA, and small-business clauses.
 *
 * Usage:
 *   node bin/check-hybrid-pdf-xml.mjs samples/fr-facturx-hybrid-valid.pdf
 *   node bin/check-hybrid-pdf-xml.mjs samples/fr-plain-flat-no-xml.pdf
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { validateInvoiceDocument } from './validate-eu-einvoice.mjs';

function hasPdfHeader(buf) {
  if (!buf || buf.length < 5) return false;
  const limit = Math.min(buf.length - 5, 32);
  for (let i = 0; i <= limit; i += 1) {
    if (
      buf[i] === 0x25 && // %
      buf[i + 1] === 0x50 && // P
      buf[i + 2] === 0x44 && // D
      buf[i + 3] === 0x46 && // F
      buf[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

function decodePdfHexFilename(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length < 4 || clean.length % 2 !== 0) return '';
  const bytes = Buffer.from(clean, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out.trim();
  }
  return bytes.toString('latin1').trim();
}

const MAX_STREAM_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_INFLATE_OUTPUT_BYTES = 25 * 1024 * 1024;

function tryInflateBuffer(buf) {
  try {
    return zlib.inflateSync(buf, { maxOutputLength: MAX_INFLATE_OUTPUT_BYTES });
  } catch {
    try {
      return zlib.inflateRawSync(buf, { maxOutputLength: MAX_INFLATE_OUTPUT_BYTES });
    } catch {
      return null;
    }
  }
}

function stripSingleTrailingEol(buf) {
  if (buf.length >= 2 && buf[buf.length - 2] === 0x0d && buf[buf.length - 1] === 0x0a) {
    return buf.subarray(0, buf.length - 2);
  }
  if (buf.length >= 1 && (buf[buf.length - 1] === 0x0a || buf[buf.length - 1] === 0x0d)) {
    return buf.subarray(0, buf.length - 1);
  }
  return buf;
}

function collectInflatedStreams(buf) {
  const streams = [];
  const streamToken = Buffer.from('stream');
  const endStreamToken = Buffer.from('endstream');

  let pos = 0;
  while (pos < buf.length) {
    const startIdx = buf.indexOf(streamToken, pos);
    if (startIdx === -1) break;

    const prevByte = startIdx > 0 ? buf[startIdx - 1] : 0x20;
    const isBoundary =
      prevByte === 0x0a ||
      prevByte === 0x0d ||
      prevByte === 0x20 ||
      prevByte === 0x09 ||
      prevByte === 0x3e;
    if (!isBoundary) {
      pos = startIdx + streamToken.length;
      continue;
    }

    let dataStart = startIdx + streamToken.length;
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) {
      dataStart += 1;
    } else {
      pos = startIdx + streamToken.length;
      continue;
    }

    const endIdx = buf.indexOf(endStreamToken, dataStart);
    if (endIdx === -1) break;

    if (endIdx > dataStart && endIdx - dataStart <= MAX_STREAM_INPUT_BYTES) {
      const fullSlice = buf.subarray(dataStart, endIdx);
      const singleEolTrimmed = stripSingleTrailingEol(fullSlice);
      streams.push(singleEolTrimmed);

      // Inflate unstripped slice first so binary Adler-32 checksums ending in 0x0a/0x0d are never truncated
      const inflated =
        tryInflateBuffer(fullSlice) ||
        (singleEolTrimmed.length !== fullSlice.length ? tryInflateBuffer(singleEolTrimmed) : null);
      if (inflated) {
        streams.push(inflated);
      }
    }

    pos = endIdx + endStreamToken.length;
  }

  return streams;
}

export function detectPdfA3Marker(input, decodedStreams = null) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || '');
  if (buf.length < 16) return false;
  const checkText = (txt) =>
    /<pdfaid:part>\s*3\s*<\/pdfaid:part>/i.test(txt) ||
    /pdfaid:part\s*=\s*["']3["']/i.test(txt);

  if (checkText(buf.toString('latin1'))) return true;
  const streams = decodedStreams || collectInflatedStreams(buf);
  for (const s of streams) {
    if (checkText(s.toString('latin1'))) return true;
  }
  return false;
}

function detectXmlAttachmentNamesFromText(latin1, found) {
  const literalRe = /\/(?:UF|F)\s*\(([^()]{1,180}\.xml)\)/gi;
  let m;
  while ((m = literalRe.exec(latin1)) !== null) {
    const cleaned = m[1].replace(/\\([()\\])/g, '$1').trim();
    if (cleaned) found.add(cleaned);
  }
  const hexRe = /\/(?:UF|F)\s*<([0-9A-Fa-f\s]{8,360})>/g;
  while ((m = hexRe.exec(latin1)) !== null) {
    const decoded = decodePdfHexFilename(m[1]);
    if (decoded.toLowerCase().endsWith('.xml')) {
      found.add(decoded);
    }
  }
}

function detectXmlAttachmentNames(buf, decodedStreams) {
  const found = new Set();
  detectXmlAttachmentNamesFromText(buf.toString('latin1'), found);
  for (const s of decodedStreams) {
    detectXmlAttachmentNamesFromText(s.toString('latin1'), found);
  }
  return [...found];
}

function decodeTextWithBom(buf) {
  if (!buf || buf.length === 0) return '';
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  return buf.toString('utf8');
}

function scoreInvoiceXmlCandidate(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('<')) return 0;
  let score = 0;
  if (/CrossIndustryInvoice/i.test(trimmed)) score += 100;
  if (/<(?:\w+:)?Invoice\b/i.test(trimmed)) score += 90;
  if (/en16931|factur-x|zugferd|xrechnung/i.test(trimmed)) score += 30;
  return score;
}

function extractEmbeddedInvoiceXml(decodedStreams) {
  const candidates = [];
  for (const chunk of decodedStreams) {
    const text = decodeTextWithBom(chunk).trim();
    const score = scoreInvoiceXmlCandidate(text);
    if (score >= 70) {
      candidates.push({ xml: text, score });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].xml;
}

/**
 * Inspects a PDF buffer locally (zero dependencies) to verify whether it is a
 * hybrid Factur-X / ZUGFeRD / XRechnung PDF/A-3 carrying embedded EN 16931 XML
 * or a plain visual PDF lacking embedded XML.
 */
export function inspectHybridPdfXml(input, fileName = 'invoice.pdf') {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input || '');
  const safeName = String(fileName || 'invoice.pdf').trim() || 'invoice.pdf';

  if (!hasPdfHeader(buf)) {
    return {
      fileName: safeName,
      fileSizeBytes: buf.length,
      isPdf: false,
      ok: false,
      verdict: 'NOT_A_PDF',
      hasEmbeddedXml: false,
      pdfA3Detected: false,
      detectedAttachmentNames: [],
      extractedXmlBytes: 0,
      extractedXml: null,
      xmlValidation: null,
      summary: 'Input is not a valid PDF document (missing %PDF- header).',
    };
  }

  const decodedStreams = collectInflatedStreams(buf);
  const pdfA3Detected = detectPdfA3Marker(buf, decodedStreams);
  const detectedAttachmentNames = detectXmlAttachmentNames(buf, decodedStreams);
  const extractedXml = extractEmbeddedInvoiceXml(decodedStreams);

  if (!extractedXml) {
    return {
      fileName: safeName,
      fileSizeBytes: buf.length,
      isPdf: true,
      ok: false,
      verdict: 'FLAT_PDF_NO_XML',
      hasEmbeddedXml: false,
      pdfA3Detected,
      detectedAttachmentNames,
      extractedXmlBytes: 0,
      extractedXml: null,
      xmlValidation: null,
      summary:
        'Plain visual PDF detected: no embedded EN 16931 invoice XML found (missing factur-x.xml / zugferd-invoice.xml / xrechnung.xml).',
    };
  }

  const xmlValidation = validateInvoiceDocument(extractedXml);
  const extractedXmlBytes = Buffer.byteLength(extractedXml, 'utf8');
  const attachmentLabel = detectedAttachmentNames[0] || 'embedded-invoice.xml';

  if (xmlValidation.ok) {
    return {
      fileName: safeName,
      fileSizeBytes: buf.length,
      isPdf: true,
      ok: true,
      verdict: 'HYBRID_PDF_VALID',
      hasEmbeddedXml: true,
      pdfA3Detected,
      detectedAttachmentNames,
      extractedXmlBytes,
      extractedXml,
      xmlValidation,
      summary: `Hybrid PDF verified (${xmlValidation.format}): embedded ${attachmentLabel} (${extractedXmlBytes} B) passed all offline checks.`,
    };
  }

  const failCount = xmlValidation.checks.filter((c) => c.status === 'FAIL').length;
  return {
    fileName: safeName,
    fileSizeBytes: buf.length,
    isPdf: true,
    ok: false,
    verdict: 'HYBRID_PDF_XML_ISSUES',
    hasEmbeddedXml: true,
    pdfA3Detected,
    detectedAttachmentNames,
    extractedXmlBytes,
    extractedXml,
    xmlValidation,
    summary: `Embedded XML found (${attachmentLabel}), but offline compliance validation reported ${failCount} failure(s).`,
  };
}

function runCli() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(`European E-Invoice Offline Hybrid PDF vs. Plain PDF Checker

Usage:
  node bin/check-hybrid-pdf-xml.mjs <invoice.pdf>`);
    process.exit(0);
  }

  const filePath = path.resolve(argv[0]);
  let bytes;
  try {
    bytes = fs.readFileSync(filePath);
  } catch (err) {
    console.error(`Error: Could not read file "${argv[0]}" (${err?.code || 'READ_ERROR'}).`);
    process.exit(2);
  }
  const result = inspectHybridPdfXml(bytes, path.basename(filePath));

  console.log(`File: ${argv[0]}`);
  console.log(`Verdict: ${result.verdict} (${result.ok ? 'PASS' : 'FAIL'})`);
  console.log(`Embedded XML: ${result.hasEmbeddedXml ? 'YES' : 'NO'}`);
  console.log(`PDF/A-3 Marker: ${result.pdfA3Detected ? 'YES' : 'NO'}`);
  if (result.detectedAttachmentNames.length > 0) {
    console.log(`Attachments: ${result.detectedAttachmentNames.join(', ')}`);
  }
  console.log(`Summary: ${result.summary}`);
  if (result.xmlValidation) {
    for (const c of result.xmlValidation.checks) {
      console.log(`  [${c.status}] ${c.id}: ${c.message}`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli();
}
