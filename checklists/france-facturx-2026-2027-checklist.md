# France E-Invoicing Reform Checklist (Factur-X 2026 / 2027 · EN 16931)

Practical compliance checklist for French *auto-entrepreneurs (micro-entreprises)*, independent consultants, SMEs (*TPE/PME*), and accounting firms navigating France's mandatory e-invoicing reform (*Réforme de la facturation électronique*).

---

## Official Rollout Timeline (France)

- **September 1, 2026 (IN FORCE)**:
  - **All French VAT-registered businesses** (including *auto-entrepreneurs* under *franchise en base de TVA*) must **receive** electronic invoices via a registered platform (PA / PDP — *Plateforme Agréée*).
  - Large enterprises (*GE*) and mid-cap companies (*ETI*) must **issue** e-invoices.
- **September 1, 2027**:
  - All SMEs (*PME*), very small businesses (*TPE*), and *micro-entrepreneurs* must **issue** compliant e-invoices (Factur-X / UBL / CII) and submit e-reporting where applicable.

---

## PA / PDP Reception & Pre-Send Anti-Rejection Checklist

- [ ] **Hybrid Factur-X PDF/A-3 Container**: Verify your PDF embeds an authentic EN 16931 `factur-x.xml` (not a plain visual Word/Canva PDF that triggers PA/PDP `rejetée` errors) using `node bin/check-hybrid-pdf-xml.mjs <invoice.pdf>` or the zero-upload browser checker at [Vérificateur XML Factur-X (PDF/A-3)](https://facturseal.newideas.cc/fr/tools/verifier-xml-factur-x-pdf/?utm_source=github).
- [ ] **Never Re-Save via "Print to PDF"**: Printing or re-scanning a received Factur-X invoice strips the embedded `factur-x.xml` original needed for audit trails (*piste d'audit fiable*) and 10-year commercial retention (*art. L123-22 C. com.*, 6-year fiscal *art. L102 B LPF*).
- [ ] **Exact Cent Totals**: Line items (`HT`) sum cleanly to subtotal (`HT`), `HT + TVA = TTC`, and `Net à payer` matches.
- [ ] **French 14-Digit SIRET Verification**: Validate seller and buyer SIRET numbers (9-digit SIREN + 5-digit NIC passing Luhn or the official INSEE La Poste rule) using `python3 python/check_eu_ids.py --siret ...` or [Vérificateur SIRET & TVA FR](https://facturseal.newideas.cc/fr/tools/verifier-factur-x-siret-tva/?utm_source=github).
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
