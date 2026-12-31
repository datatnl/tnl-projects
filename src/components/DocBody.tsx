import { Fragment, type ReactNode } from "react";
import type { DocBlock } from "@/lib/types";

/** A Productive doc, drawn from the blocks the server made of it. */
export default function DocBody({ blocks }: { blocks: DocBlock[] }) {
  return (
    <div className="doc-body">
      {blocks.map((b, i) => {
        const inner = b.spans.map((s, j) => {
          let node: ReactNode = s.text;
          if (s.code) node = <code>{node}</code>;
          if (s.bold) node = <strong>{node}</strong>;
          if (s.italic) node = <em>{node}</em>;
          if (s.href)
            node = (
              <a href={s.href} target="_blank" rel="noopener noreferrer">
                {node}
              </a>
            );
          return <Fragment key={j}>{node}</Fragment>;
        });
        if (b.kind === "rule") return <hr key={i} />;
        if (b.kind === "h") return (
          <h4 key={i} className={`doc-h doc-h${b.level || 2}`}>
            {inner}
          </h4>
        );
        const depth = Math.min(4, b.depth || 0);
        const cls = b.kind === "li" ? "doc-li" : b.kind === "quote" ? "doc-quote" : depth ? "doc-more" : undefined;
        return (
          <p key={i} className={cls} style={depth > 1 ? { marginLeft: (depth - 1) * 14 } : undefined}>
            {inner}
          </p>
        );
      })}
    </div>
  );
}
