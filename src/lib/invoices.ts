/**
 * Reads the "Xero invoices" text kept on a budget in Productive.
 * One invoice per entry, entries split by a semicolon or a new line, each written as
 * number, date, amount before GST: "INV-0912, 2026-12-01, 5940.00".
 * Reading is forgiving: a missing date or amount leaves that part empty, and a
 * thousands comma in the amount ("5,940.00") is read as part of the number.
 */
import type { InvoiceLine } from "@/lib/types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseInvoices(text: unknown): InvoiceLine[] {
  if (typeof text !== "string") return [];
  const out: InvoiceLine[] = [];
  for (const entry of text.split(/[;\n]+/)) {
    const parts = entry
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) continue;
    const number = parts[0].slice(0, 40);
    const rest = parts.slice(1);
    const dateAt = rest.findIndex((p) => DATE.test(p) && !Number.isNaN(Date.parse(p)));
    const date = dateAt >= 0 ? rest[dateAt] : null;
    const money = rest
      .filter((_, i) => i !== dateAt)
      .join("")
      .replace(/[^0-9.\-]/g, "");
    const amount = money && Number.isFinite(Number(money)) ? Number(money) : null;
    out.push({ number, date, amount });
    if (out.length >= 50) break;
  }
  return out;
}
