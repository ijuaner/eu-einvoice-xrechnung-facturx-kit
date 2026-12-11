# France E-Invoicing Reform Checklist (Factur-X 2026 / 2027 · EN 16931)

Practical compliance checklist for French *auto-entrepreneurs (micro-entreprises)*, independent consultants, SMEs (*TPE/PME*), and accounting firms preparing for the French mandatory e-invoicing reform (*Réforme de la facturation électronique*).

---

## Official Rollout Timeline (France)

- **September 1, 2026**:
  - **All French VAT-registered businesses** (including *auto-entrepreneurs* under *franchise en base de TVA*) must be able to **receive** electronic invoices via a registered platform (PDP / *Plateforme Agréée*).
  - Large enterprises and mid-cap companies (*ETI*) must **issue** e-invoices.
- **September 1, 2027**:
  - All SMEs (*PME*), very small businesses (*TPE*), and *micro-entrepreneurs* must **issue** compliant e-invoices (Factur-X / UBL / CII) and submit e-reporting where applicable.

---

## Pre-Send & Pre-Payment Verification Checklist

- [ ] **Hybrid Factur-X File**: Keep your readable PDF layout while embedding a valid EN 16931 `factur-x.xml` inside a PDF/A-3 container.
- [ ] **Exact Cent Totals**: Line items (`HT`) sum cleanly to subtotal (`HT`), `HT + TVA = TTC`, and `Net à payer` matches.
- [ ] **French 14-Digit SIRET Verification**: Validate seller and buyer SIRET numbers (9-digit SIREN + 5-digit NIC passing the official Luhn check) using `python3 python/check_eu_ids.py --siret ...`.
- [ ] **French TVA Intracommunautaire**: Confirm `FR` + 2-digit key + 9-digit SIREN matches `(12 + 3 * (SIREN % 97)) % 97`.
- [ ] **Auto-Entrepreneur Mention Obligatoire (0% TVA)**:
  - VAT rate `0%` with exempt category (`E`).
  - Include exact mandatory notice: *"TVA non applicable, art. 293 B du CGI"*.
- [ ] **IBAN Validation**: Confirm French IBAN is 27 characters (`FR..`) and passes Mod-97 check digits before sending or paying.
- [ ] **Mandatory New B2B Invoice Mentions**:
  - Buyer SIREN number
  - Delivery address (if different from billing address)
  - Transaction nature (*livraison de biens*, *prestation de services*, or *mixte*)
  - Option for VAT payment on debits (*Option pour le paiement de la taxe d'après les débits*), if applicable.
