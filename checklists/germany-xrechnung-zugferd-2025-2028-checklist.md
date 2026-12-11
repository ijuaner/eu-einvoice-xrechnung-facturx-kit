# Germany B2B E-Invoicing Checklist (XRechnung 3.0 & ZUGFeRD 2.3 / EN 16931)

Practical pre-flight checklist for German freelancers (*Freiberufler*), *Kleinunternehmer (§ 19 UStG)*, SMEs, and bookkeepers preparing for Germany's mandatory B2B e-invoicing rollout (*E-Rechnungspflicht*).

---

## Rollout Timeline (Germany)

- **Since January 1, 2025**: All domestic B2B businesses (including *Kleinunternehmer*) must be able to **receive and archive** structured EN 16931 e-invoices (XRechnung or ZUGFeRD 2.x).
- **Through December 31, 2026**: Transitional paper/plain-PDF sending allowed with buyer consent.
- **From January 1, 2027**: Businesses with prior-year turnover > €800,000 must **issue** structured e-invoices for domestic B2B transactions.
- **From January 1, 2028**: Full domestic B2B e-invoice issuance applies across remaining businesses (subject to statutory small-business exemptions for outbound sending, though corporate clients often require structured invoices anyway).

---

## Pre-Send & Pre-Payment Verification Checklist

- [ ] **Format Compliance**: Invoice is either **XRechnung 3.0** (`.xml`) or a **ZUGFeRD 2.3 / Factur-X** hybrid PDF/A-3 file carrying an embedded `factur-x.xml` attachment.
- [ ] **Exact Cent Arithmetic**: Sum of all line net amounts equals `TaxExclusiveAmount`; `Net + VAT = Gross`; `Gross - Prepaid = Payable`.
- [ ] **Valid Seller & Buyer Details**: Full legal name, postal address, country code (`DE`), and either German `USt-IdNr.` (`DE` + 9 digits) or *Steuernummer*.
- [ ] **Leitweg-ID (BT-10) for Public Sector**: Mandatory when invoicing German federal, state, or municipal bodies. Verify the 2-digit ISO 7064 check digits offline (`python3 python/check_eu_ids.py --leitweg ...`).
- [ ] **IBAN Mod-97 Verification**: Verify bank IBAN length (22 chars for `DE`) and check digits before paying or sending.
- [ ] **Kleinunternehmer (§ 19 UStG) Rules**:
  - VAT rate set to `0%` with tax category `E` (Exempt from tax).
  - Explicit legal note included: *"Gemäß § 19 UStG wird keine Umsatzsteuer berechnet."*
- [ ] **GoBD Archiving**: Keep the original structured `.xml` or hybrid PDF/A-3 file unaltered — a visual PDF printout alone does not satisfy structured archiving requirements.
