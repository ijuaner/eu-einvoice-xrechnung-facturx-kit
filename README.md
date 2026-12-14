# EU E-Invoice Validator Kit (XRechnung 3.0 · ZUGFeRD 2.3 · Factur-X)

Zero-dependency **Node.js** & **Python** offline command-line utilities, compliance checklists, and synthetic sample invoices for European **EN 16931** electronic invoicing (**XRechnung 3.0**, **ZUGFeRD 2.3**, and **Factur-X 1.0**).

> **Prefer a visual browser viewer, compliance PDF report, or plain-PDF to ZUGFeRD / Factur-X converter with zero file uploads?**
> Try **[FacturSeal](https://facturseal.newideas.cc?utm_source=github)** — 100% local in-browser e-invoice reader, checker, and converter in English, [Deutsch](https://facturseal.newideas.cc/de/?utm_source=github), and [Français](https://facturseal.newideas.cc/fr/?utm_source=github), or install the free browser extension for [Microsoft Edge](https://microsoftedge.microsoft.com/addons/detail/aaggllpckkihoipoocnaljigldlhilil) and [Firefox](https://addons.mozilla.org/en-US/firefox/addon/facturseal-e-invoice-viewer/).

---

## What's Inside

1. **`bin/validate-eu-einvoice.mjs` (Node.js >= 18, zero deps)** — Validates XRechnung (UBL 2.1) and Factur-X / ZUGFeRD (CII) `.xml` invoices 100% offline:
   - Exact cent-level arithmetic checks (`Line sum = Net`, `Net + VAT = Gross`, `Gross - Prepaid = Payable`)
   - EU IBAN country lengths and Mod-97 check digits (ISO 13616)
   - German `Leitweg-ID` (BT-10) ISO 7064 Mod-97-10 check digits, `USt-IdNr.`, and `§ 19 UStG` *Kleinunternehmer* 0% VAT clause
   - French 14-digit `SIRET` (Luhn + La Poste rule), French `TVA intracommunautaire` key, and `Art. 293 B du CGI` *auto-entrepreneur* 0% VAT clause
2. **`python/check_eu_ids.py` (Python >= 3.9, stdlib only)** — Standalone offline identifier checker for EU IBANs, German Leitweg-IDs, German USt-IdNr., French SIRET, and French TVA numbers.
3. **`checklists/germany-xrechnung-zugferd-2025-2028-checklist.md`** — Practical rollout timeline & pre-send checklist for German *E-Rechnungspflicht*.
4. **`checklists/france-facturx-2026-2027-checklist.md`** — Practical rollout timeline & pre-send checklist for France's September 2026 / 2027 *Factur-X* reform.
5. **`samples/`** — Two valid synthetic invoices (German *Kleinunternehmer* XRechnung & French *Auto-Entrepreneur* Factur-X) plus one intentionally broken sample so you can test error detection in 5 seconds.

---

## Quick Start

### 1. Validate a valid German XRechnung 3.0 sample

```bash
node bin/validate-eu-einvoice.mjs samples/de-xrechnung-kleinunternehmer-valid.xml
```

### 2. Validate a valid French Factur-X sample

```bash
node bin/validate-eu-einvoice.mjs samples/fr-facturx-autoentrepreneur-valid.xml
```

### 3. Catch math, IBAN, and Leitweg-ID errors on a broken invoice

```bash
node bin/validate-eu-einvoice.mjs samples/de-xrechnung-math-error-sample.xml
```

### 4. Validate EU business identifiers offline with Python

```bash
python3 python/check_eu_ids.py \
  --iban DE89370400440532013000 \
  --leitweg 04011000-1234512345-06 \
  --siret 12345678200010 \
  --fr-tva FR11123456782
```

### 5. Run the test suite

```bash
node tests/run-tests.mjs
```

---

## Privacy First

- **100% offline & local** — zero network requests, zero file uploads, zero external dependencies.
- All sample files use synthetic placeholder company names and test identifiers only.

## Compliance Guides

- [Germany XRechnung & ZUGFeRD Guide for § 19 UStG Kleinunternehmer](https://facturseal.newideas.cc/guides/xrechnung-zugferd-kleinunternehmer-19-ustg/?utm_source=github)
- [France Factur-X 2026 Guide for Auto-Entrepreneurs (Art. 293 B du CGI)](https://facturseal.newideas.cc/guides/factur-x-2026-auto-entrepreneur-art-293-b/?utm_source=github)

## License

MIT — free to use in personal, bookkeeping, and commercial workflows.
