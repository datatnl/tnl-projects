/**
 * Turns the body of a Productive doc into a flat list of blocks the panel can
 * draw. Server only.
 *
 * Productive stores a doc body as ProseMirror JSON, sent as a string. Its node
 * names are not fully documented, so this reads by family (anything named like
 * a list is a list, and so on) and falls back to plain text for a node it does
 * not know. A body that is not JSON is shown as plain paragraphs.
 */
import type { DocBlock, DocSpan } from "@/lib/types";

interface Node {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
  content?: Node[];
}

const MAX_BLOCKS = 400;

const kind = (n: Node) => String(n.type || "").toLowerCase().replace(/[^a-z]/g, "");
const isList = (k: string) => ["ul", "ol", "bulletlist", "orderedlist", "checklist", "tasklist", "list"].includes(k);
const isItem = (k: string) => ["li", "listitem", "checklistitem", "taskitem", "item"].includes(k);
const isQuote = (k: string) => ["blockquote", "banner", "callout"].includes(k);
const isRule = (k: string) => ["divider", "horizontalrule", "hr"].includes(k);
const isBreak = (k: string) => ["br", "hardbreak"].includes(k);

function safeHref(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return /^https?:\/\//i.test(value.trim()) ? value.trim() : undefined;
}

/** The inline text of a node, with bold, italic, code and links kept. */
function spans(node: Node, out: DocSpan[] = []): DocSpan[] {
  const k = kind(node);
  if (typeof node.text === "string" && node.text) {
    const span: DocSpan = { text: node.text };
    for (const mark of node.marks || []) {
      const m = String(mark.type || "").toLowerCase();
      if (m === "strong" || m === "bold") span.bold = true;
      else if (m === "em" || m === "italic") span.italic = true;
      else if (m === "code") span.code = true;
      else if (m === "link") {
        const href = safeHref(mark.attrs?.href);
        if (href) span.href = href;
      }
    }
    out.push(span);
  } else if (isBreak(k)) {
    out.push({ text: " " });
  } else if (k === "mention") {
    const label = node.attrs?.label ?? node.attrs?.["mention-label"];
    if (typeof label === "string" && label) out.push({ text: label });
  }
  for (const child of node.content || []) spans(child, out);
  return out;
}

const hasText = (list: DocSpan[]) => list.some((s) => s.text.trim());

function walk(node: Node, depth: number, inItem: { first: boolean } | null, quoted: boolean, out: DocBlock[]) {
  if (out.length >= MAX_BLOCKS) return;
  const k = kind(node);
  const children = node.content || [];

  if (isRule(k)) {
    out.push({ kind: "rule", spans: [] });
    return;
  }
  if (k === "heading") {
    const text = spans(node);
    if (hasText(text)) out.push({ kind: "h", level: Math.min(3, Math.max(1, Number(node.attrs?.level) || 2)), spans: text });
    return;
  }
  if (isList(k)) {
    for (const child of children) walk(child, depth + 1, null, quoted, out);
    return;
  }
  if (isItem(k)) {
    const state = { first: true };
    // An item whose content is plain text, with no paragraph inside it.
    if (children.length && children.every((c) => typeof c.text === "string" || isBreak(kind(c)))) {
      const text = spans(node);
      if (hasText(text)) out.push({ kind: "li", depth: Math.max(1, depth), spans: text });
      return;
    }
    for (const child of children) walk(child, depth, state, quoted, out);
    return;
  }
  if (isQuote(k)) {
    for (const child of children) walk(child, depth, inItem, true, out);
    return;
  }
  if (k === "table") {
    for (const row of children) {
      const cells = (row.content || []).map((cell) => spans(cell).map((s) => s.text).join("").trim()).filter(Boolean);
      if (cells.length) out.push({ kind: "p", spans: [{ text: cells.join(" | ") }] });
    }
    return;
  }
  // Anything else that holds other blocks (the doc itself, columns and the like).
  const holdsBlocks = children.some((c) => c.content && typeof c.text !== "string" && !isBreak(kind(c)) && kind(c) !== "mention");
  if (k === "doc" || (holdsBlocks && k !== "paragraph")) {
    for (const child of children) walk(child, depth, inItem, quoted, out);
    return;
  }
  // A paragraph, or an unknown node that only holds text.
  const text = spans(node);
  if (!hasText(text)) return;
  if (inItem?.first) {
    inItem.first = false;
    out.push({ kind: "li", depth: Math.max(1, depth), spans: text });
  } else {
    out.push({ kind: quoted ? "quote" : "p", ...(inItem ? { depth: Math.max(1, depth) } : {}), spans: text });
  }
}

export function parseDocBody(body: unknown): DocBlock[] {
  let root: unknown = body;
  if (typeof body === "string") {
    const trimmed = body.trim();
    if (!trimmed) return [];
    try {
      root = JSON.parse(trimmed);
      // Some APIs wrap JSON in a string twice.
      if (typeof root === "string") root = JSON.parse(root);
    } catch {
      return trimmed
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, MAX_BLOCKS)
        .map((line) => ({ kind: "p" as const, spans: [{ text: line }] }));
    }
  }
  if (!root || typeof root !== "object") return [];
  const out: DocBlock[] = [];
  walk(root as Node, 0, null, false, out);
  return out;
}
