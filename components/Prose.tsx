import { Fragment, type ReactNode } from "react";

/** Text under each "## Heading" of what Reenact wrote. Text before the first heading has an empty title. */
export function sections(text: string): { title: string; body: string }[] {
  return text
    .split(/^## +/m)
    .map((part, i) => (i === 0 ? { title: "", body: part.trim() } : { title: part.split("\n")[0].trim(), body: part.split("\n").slice(1).join("\n").trim() }))
    .filter((part) => part.title || part.body);
}

/** **bold** and `code` inside a line. */
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((piece, i) =>
    piece.startsWith("**") ? (
      <strong key={i} className="font-medium">{piece.slice(2, -2)}</strong>
    ) : piece.startsWith("`") ? (
      <Fragment key={i}>{piece.slice(1, -1)}</Fragment>
    ) : (
      piece
    ),
  );
}

/**
 * What Reenact wrote, laid out: paragraphs, bullet and numbered lists, headings, bold. It writes a small part of
 * Markdown, and this shows that part instead of its marks. One size of text throughout.
 */
export function Prose({ children }: { children: string }) {
  const blocks: { kind: "p" | "h" | "ul" | "ol"; lines: string[] }[] = [];
  for (const line of children.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [kind, text] = /^#+ /.test(line) ? (["h", line.replace(/^#+ +/, "")] as const)
      : /^[-*] /.test(line) ? (["ul", line.slice(2)] as const)
      : /^\d+\. /.test(line) ? (["ol", line.replace(/^\d+\. +/, "")] as const)
      : (["p", line] as const);
    const last = blocks.at(-1);
    if (last && last.kind === kind && kind !== "p" && kind !== "h") last.lines.push(text);
    else blocks.push({ kind, lines: [text] });
  }
  return (
    <div className="flex flex-col gap-2 text-sm">
      {blocks.map((block, i) =>
        block.kind === "h" ? (
          <h4 key={i} className="mt-2 font-medium first:mt-0">{block.lines[0]}</h4>
        ) : block.kind === "p" ? (
          <p key={i}>{inline(block.lines[0])}</p>
        ) : block.kind === "ul" ? (
          <ul key={i} className="flex list-disc flex-col gap-1 pl-5 marker:text-muted">{block.lines.map((line, j) => <li key={j}>{inline(line)}</li>)}</ul>
        ) : (
          <ol key={i} className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted">{block.lines.map((line, j) => <li key={j}>{inline(line)}</li>)}</ol>
        ),
      )}
    </div>
  );
}
