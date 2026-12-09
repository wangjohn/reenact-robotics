/** What Reenact wrote is shown laid out, not as raw Markdown. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Prose, sections } from "@/components/Prose";

test("what Reenact wrote splits at its headings", () => {
  expect(sections("## Goal\nStack them.\n\n## Preconditions\n- Two blocks.")).toEqual([
    { title: "Goal", body: "Stack them." },
    { title: "Preconditions", body: "- Two blocks." },
  ]);
  expect(sections("Just a sentence.")).toEqual([{ title: "", body: "Just a sentence." }]);
  expect(sections("")).toEqual([]);
});

test("lists, headings and bold are drawn, with none of their marks left", () => {
  const html = renderToStaticMarkup(<Prose>{"## Goal\n**What it does:** stacks `block_1`.\n1. One\n2. Two\n- A\n- B"}</Prose>);
  expect(html).not.toMatch(/##|\*\*|`/);
  expect(html).toContain("<h4");
  expect(html).toMatch(/<ol[^>]*><li>One<\/li><li>Two<\/li><\/ol>/);
  expect(html).toMatch(/<ul[^>]*><li>A<\/li><li>B<\/li><\/ul>/);
  expect(html).toMatch(/<strong[^>]*>What it does:<\/strong> stacks block_1\./);
});
