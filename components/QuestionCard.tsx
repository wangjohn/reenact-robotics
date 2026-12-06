"use client";

import { ArrowUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Input } from "./ui";

/** Reenact's clarifying question. It waits ten minutes for the answer, then carries on with its best guess (`assumed`). */
export function QuestionCard({ question, suggestions, assumed, onAnswer }: { question: string; suggestions: string[]; assumed?: boolean; onAnswer: (text: string) => void }) {
  const [text, setText] = useState("");
  const card = useRef<HTMLDivElement>(null);
  // It may open below the fold, on a phone or in a long list of work.
  useEffect(() => {
    card.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  return (
    <div ref={card} className="flex flex-col gap-2 rounded-control border border-second bg-white p-3" data-testid="question">
      <p className="text-base font-semibold">{question}</p>
      <p className="pb-1 text-sm text-muted">
        {assumed
          ? "Reenact is carrying on with its best guess. Answer any time and it will adjust."
          : "If you are away, Reenact carries on with its best guess after 10 minutes."}
      </p>
      {suggestions.map((suggestion) => (
        <Button key={suggestion} className="h-auto min-h-11 justify-start py-2 text-left" onClick={() => onAnswer(suggestion)}>
          {suggestion}
        </Button>
      ))}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onAnswer(text.trim());
        }}
      >
        <Input placeholder={suggestions.length ? "Or say it your way" : "Your answer"} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="primary" size="icon" aria-label="Send the answer" disabled={!text.trim()}>
          <ArrowUp className="size-5" />
        </Button>
      </form>
    </div>
  );
}
