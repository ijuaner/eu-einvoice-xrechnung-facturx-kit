# EU E-Invoice Validator Kit (XRechnung 3.0 · ZUGFeRD 2.3 · Factur-X)

Zero-dependency **Node.js** & **Python** offline command-line utilities, hybrid PDF/A-3 vs. plain-PDF XML presence checker, compliance checklists, and synthetic sample invoices for European **EN 16931** electronic invoicing (**XRechnung 3.0**, **ZUGFeRD 2.3**, and **Factur-X 1.0**).

> **Prefer a visual browser viewer, 2-page compliance PDF report, or plain-PDF to Factur-X / ZUGFeRD converter with zero file uploads?**
> Try **[FacturSeal](https://facturseal.newideas.cc/?utm_source=github)** — 100% local in-browser e-invoice reader, checker, and converter in [English](https://facturseal.newideas.cc/?utm_source=github), [Deutsch](https://facturseal.newideas.cc/de/?utm_source=github), and [Français](https://facturseal.newideas.cc/fr/?utm_source=github), or install the free zero-upload browser extension for **[Microsoft Edge](https://microsoftedge.microsoft.com/addons/detail/aaggllpckkihoipoocnaljigldlhilil)** and **[Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/facturseal-e-invoice-viewer/)**.

---

## Free Zero-Upload Interactive Browser Tools (EN / DE / FR)

Every tool below runs **100% locally inside your browser** (zero server uploads, no account required):

| Country & Focus | Interactive Browser Tool | What It Checks Locally |
| --- | --- | --- |
| **Germany & EU · 2027 (>€800k) EN / DE** | **[ZUGFeRD, XRechnung & Peppol UBL Validator (2027 Mandate + DATEV / KoSIT Check)](https://facturseal.newideas.cc/tools/zugferd-xrechnung-validator-2027/?utm_source=github)** | Bilingual English/German zero-upload validator: drop any ZUGFeRD PDF/A-3, XRechnung XML, or Peppol BIS 3.0 UBL file to catch DATEV & KoSIT rejection triggers, exact cent math, VAT rates & Leitweg-ID check digits + Jan 1, 2027 `> €800,000` obligation self-check. |
| **France · PA / PDP Anti-Rejection** | **[Vérificateur XML Factur-X dans un PDF (PDF/A-3 vs. PDF simple)](https://facturseal.newideas.cc/fr/tools/verifier-xml-factur-x-pdf/?utm_source=github)** | Drop any `.pdf` or `.xml` to check whether `factur-x.xml` is embedded before French PA / PDP platforms reject plain PDFs (mandatory reception live since Sept 1, 2026) + 10-year commercial / 6-year fiscal retention & 6-point PA/PDP checklist. |
| **France · 2026 / 2027 Reform** | **[Vérificateur SIRET (Luhn & La Poste), TVA FR & IBAN](https://facturseal.newideas.cc/fr/tools/verifier-factur-x-siret-tva/?utm_source=github)** | Validates 14-digit SIRET (Luhn + official INSEE La Poste rule), French TVA check key & SIREN cross-match, SEPA IBAN, and Factur-X 2026/2027 deadlines. |
| **Germany · GoBD Archive** | **[GoBD E-Rechnung XML-Archiv Prüfer (PDF/A-3 vs. Flach-PDF)](https://facturseal.newideas.cc/de/tools/gobd-e-rechnung-xml-archiv-pruefen/?utm_source=github)** | Drop any `.pdf` or XRechnung `.xml` to verify GoBD-authoritative embedded XML (`factur-x.xml` / `zugferd-invoice.xml`), 8-year § 14b UStG / § 147 AO retention, and XML precedence. |
| **Germany · 2027 Mandate** | **[Leitweg-ID, USt-IdNr. & IBAN Prüfer + 2027 €800k Selbsttest](https://facturseal.newideas.cc/de/tools/leitweg-id-pruefen-e-rechnung-2027/?utm_source=github)** | Validates KoSIT Leitweg-ID check digits (ISO 7064 Mod-97-10) with expected check-digit hints, German USt-IdNr., IBAN, and the Jan 1, 2027 `> €800,000` E-Rechnungspflicht self-check. |

**Need a sidebar inspector while working in email or accounting portals?** Install the free local browser extension:
- **[Microsoft Edge Add-ons (EN / DE / FR)](https://microsoftedge.microsoft.com/addons/detail/aaggllpckkihoipoocnaljigldlhilil)**
- **[Mozilla Firefox Add-ons / AMO (EN / DE / FR)](https://addons.mozilla.org/en-US/firefox/addon/facturseal-e-invoice-viewer/)**

---

## What's Inside (`v1.1.0`)

1. **`bin/check-hybrid-pdf-xml.mjs` (Node.js >= 18, zero deps — NEW in v1.1.0)** — Offline **PDF-vs-XML hybrid presence checker**:
   - Inspects any local `.pdf` (compressed FlateDecode or uncompressed) to detect PDF/A-3 XMP markers (`pdfaid:part` 3), embedded XML attachment names (`factur-x.xml`, `zugferd-invoice.xml`, `xrechnung.xml`), and actual EN 16931 XML payloads.
   - Immediately flags plain visual PDFs lacking embedded XML (`FLAT_PDF_NO_XML`, exit code `1`) — the #1 cause of French PA/PDP `rejetée` errors and German GoBD archive failures.
   - Automatically runs full cent-level math, IBAN, Leitweg-ID, SIRET, TVA, and small-business validation on extracted XML payloads.
2. **`bin/validate-eu-einvoice.mjs` (Node.js >= 18, zero deps)** — Validates XRechnung (UBL 2.1) and Factur-X / ZUGFeRD (CII) `.xml` invoices 100% offline:
   - Exact cent-level arithmetic checks (`Line sum = Net`, `Net + VAT = Gross`, `Gross - Prepaid = Payable`)
   - EU IBAN country lengths and Mod-97 check digits (ISO 13616)
   - German `Leitweg-ID` (BT-10) ISO 7064 Mod-97-10 check digits, `USt-IdNr.`, and `§ 19 UStG` *Kleinunternehmer* 0% VAT clause
   - French 14-digit `SIRET` (Luhn + La Poste rule), French `TVA intracommunautaire` key, and `Art. 293 B du CGI` *auto-entrepreneur* 0% VAT clause
3. **`python/check_eu_ids.py` (Python >= 3.9, stdlib only)** — Standalone offline identifier checker for EU IBANs, German Leitweg-IDs, German USt-IdNr., French SIRET, and French TVA numbers.
4. **`checklists/germany-xrechnung-zugferd-2025-2028-checklist.md`** — Practical rollout timeline & pre-send checklist for German *E-Rechnungspflicht*.
5. **`checklists/france-facturx-2026-2027-checklist.md`** — Practical PA/PDP reception & emission checklist for France's September 2026 / 2027 *Factur-X* reform.
6. **`samples/`** — Synthetic XML & PDF test fixtures:
   - `fr-facturx-hybrid-valid.pdf` (valid PDF/A-3 hybrid Factur-X with compressed `factur-x.xml`)
   - `fr-plain-flat-no-xml.pdf` (plain visual PDF with zero embedded XML)
   - `de-xrechnung-kleinunternehmer-valid.xml`
   - `fr-facturx-autoentrepreneur-valid.xml`
   - `de-xrechnung-math-error-sample.xml`

---

## Quick Start

### 1. Check whether a PDF is a real hybrid Factur-X / ZUGFeRD PDF/A-3 or a plain flat PDF

```bash
# Valid hybrid Factur-X PDF/A-3 (exits 0 — embedded factur-x.xml extracted & validated)
node bin/check-hybrid-pdf-xml.mjs samples/fr-facturx-hybrid-valid.pdf

# Plain visual PDF without embedded XML (exits 1 — flags PA/PDP & GoBD rejection risk)
node bin/check-hybrid-pdf-xml.mjs samples/fr-plain-flat-no-xml.pdf
```

### 2. Validate a valid German XRechnung 3.0 XML sample

```bash
node bin/validate-eu-einvoice.mjs samples/de-xrechnung-kleinunternehmer-valid.xml
```

### 3. Validate a valid French Factur-X XML sample

```bash
node bin/validate-eu-einvoice.mjs samples/fr-facturx-autoentrepreneur-valid.xml
```

### 4. Catch math, IBAN, and Leitweg-ID errors on a broken invoice

```bash
node bin/validate-eu-einvoice.mjs samples/de-xrechnung-math-error-sample.xml
```

### 5. Validate EU business identifiers offline with Python

```bash
python3 python/check_eu_ids.py \
  --iban DE89370400440532013000 \
  --leitweg 04011000-1234512345-06 \
  --siret 12345678200010 \
  --fr-tva FR11123456782
```

### 6. Run the full offline test suite

```bash
node tests/run-tests.mjs
```

---

## Privacy First

- **100% offline & local** — zero network requests, zero file uploads, zero external dependencies.
- All sample files use synthetic placeholder company names and test identifiers only.

## Compliance Guides & Visual Workbench

- [FacturSeal EN / DE / FR Local Workbench](https://facturseal.newideas.cc/?utm_source=github) ([Deutsch](https://facturseal.newideas.cc/de/?utm_source=github) · [Français](https://facturseal.newideas.cc/fr/?utm_source=github))
- [Germany XRechnung & ZUGFeRD Guide for § 19 UStG Kleinunternehmer](https://facturseal.newideas.cc/guides/xrechnung-zugferd-kleinunternehmer-19-ustg/?utm_source=github)
- [France Factur-X 2026 Guide for Auto-Entrepreneurs (Art. 293 B du CGI)](https://facturseal.newideas.cc/guides/factur-x-2026-auto-entrepreneur-art-293-b/?utm_source=github)
- Browser Extensions: [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/aaggllpckkihoipoocnaljigldlhilil) · [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/facturseal-e-invoice-viewer/)

## License

MIT — free to use in personal, bookkeeping, and commercial workflows.
