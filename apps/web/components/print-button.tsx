"use client";

import { ghostBtn } from "../lib/styles";

export function PrintButton() {
  return (
    <button type="button" className={`${ghostBtn} whitespace-nowrap print:hidden`} onClick={() => window.print()}>
      Print or save as PDF
    </button>
  );
}
