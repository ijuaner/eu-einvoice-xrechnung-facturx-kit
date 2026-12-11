#!/usr/bin/env python3
"""Offline EU Business & E-Invoice Identifier Validator (Python 3.9+, stdlib only).

Validates EU IBAN (ISO 13616 Mod-97), German Leitweg-ID (ISO 7064 Mod-97-10),
German USt-IdNr., French 14-digit SIRET (Luhn + La Poste rule), and French TVA.

Usage:
  python3 python/check_eu_ids.py --iban DE89370400440532013000
  python3 python/check_eu_ids.py --leitweg 04011000-1234512345-06
  python3 python/check_eu_ids.py --siret 12345678200010 --fr-tva FR11123456782
"""

from __future__ import annotations

import argparse
import re
import sys
from typing import Tuple

IBAN_LENGTHS = {
    "AT": 20, "BE": 16, "BG": 22, "CH": 21, "CY": 28, "CZ": 24, "DE": 22, "DK": 18,
    "EE": 20, "ES": 24, "FI": 18, "FR": 27, "GB": 22, "GR": 27, "HR": 21, "HU": 28,
    "IE": 22, "IS": 26, "IT": 27, "LI": 21, "LT": 20, "LU": 20, "LV": 21, "MC": 27,
    "MT": 31, "NL": 18, "NO": 15, "PL": 28, "PT": 25, "RO": 24, "SE": 24, "SI": 19, "SK": 24,
}


def check_iban(raw: str) -> Tuple[bool, str]:
    clean = re.sub(r"\s+", "", raw).upper()
    if not re.fullmatch(r"[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}", clean):
        return False, "Invalid IBAN pattern"
    cc = clean[:2]
    if cc in IBAN_LENGTHS and len(clean) != IBAN_LENGTHS[cc]:
        return False, f"Expected {IBAN_LENGTHS[cc]} chars for {cc}, got {len(clean)}"
    rearranged = clean[4:] + clean[:4]
    numeric = "".join(str(ord(c) - 55) if c.isalpha() else c for c in rearranged)
    if int(numeric) % 97 != 1:
        return False, "IBAN Mod-97 check failed"
    return True, f"Valid IBAN ({clean})"


def check_leitweg(raw: str) -> Tuple[bool, str]:
    clean = raw.strip().upper()
    m = re.fullmatch(r"([0-9]{2,12})(?:-([A-Z0-9]{1,30}))?-([0-9]{2})", clean)
    if not m:
        return False, "Invalid Leitweg-ID pattern"
    body = m.group(1) + (m.group(2) or "")
    digits = "".join(str(ord(c) - 55) if c.isalpha() else c for c in body)
    expected = 98 - (int(digits + "00") % 97)
    if expected != int(m.group(3)):
        return False, f"Check digits mismatch (expected {expected:02d}, got {m.group(3)})"
    return True, f"Valid Leitweg-ID ({clean})"


def check_siret(raw: str) -> Tuple[bool, str]:
    digits = re.sub(r"\s+", "", raw)
    if not re.fullmatch(r"[0-9]{14}", digits):
        return False, "SIRET must be 14 digits"
    if digits.startswith("356000000"):
        ok = sum(int(c) for c in digits) % 5 == 0
        return (True, f"Valid La Poste SIRET ({digits})") if ok else (False, "La Poste SIRET check failed")
    total = 0
    for idx, ch in enumerate(reversed(digits)):
        val = int(ch)
        if idx % 2 == 1:
            val *= 2
            if val > 9:
                val -= 9
        total += val
    if total % 10 != 0:
        return False, "SIRET Luhn check failed"
    return True, f"Valid SIRET ({digits})"


def check_fr_tva(raw: str) -> Tuple[bool, str]:
    clean = re.sub(r"\s+", "", raw).upper()
    m = re.fullmatch(r"FR([0-9]{2})([0-9]{9})", clean)
    if not m:
        return False, "French TVA must be FR + 2 digits + 9-digit SIREN"
    expected = (12 + 3 * (int(m.group(2)) % 97)) % 97
    if expected != int(m.group(1)):
        return False, f"French TVA key mismatch (expected {expected:02d}, got {m.group(1)})"
    return True, f"Valid French TVA ({clean})"


def check_de_vat(raw: str) -> Tuple[bool, str]:
    clean = re.sub(r"\s+", "", raw).upper()
    if not re.fullmatch(r"DE[0-9]{9}", clean):
        return False, "German USt-IdNr. must be DE + 9 digits"
    return True, f"Valid German USt-IdNr. ({clean})"


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate EU e-invoice identifiers offline.")
    parser.add_argument("--iban", help="EU IBAN to validate")
    parser.add_argument("--leitweg", help="German Leitweg-ID (BT-10) to validate")
    parser.add_argument("--siret", help="French 14-digit SIRET to validate")
    parser.add_argument("--fr-tva", dest="fr_tva", help="French TVA number to validate")
    parser.add_argument("--de-vat", dest="de_vat", help="German USt-IdNr. to validate")
    args = parser.parse_args()

    checks = []
    if args.iban:
        checks.append(("IBAN", *check_iban(args.iban)))
    if args.leitweg:
        checks.append(("LEITWEG_ID", *check_leitweg(args.leitweg)))
    if args.siret:
        checks.append(("FR_SIRET", *check_siret(args.siret)))
    if args.fr_tva:
        checks.append(("FR_TVA", *check_fr_tva(args.fr_tva)))
    if args.de_vat:
        checks.append(("DE_VAT", *check_de_vat(args.de_vat)))

    if not checks:
        parser.print_help()
        return 1

    all_ok = True
    for name, ok, msg in checks:
        print(f"[{'PASS' if ok else 'FAIL'}] {name}: {msg}")
        if not ok:
            all_ok = False
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
