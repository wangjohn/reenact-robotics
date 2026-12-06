"use client";

import { useState } from "react";
import { Button, Card, Input } from "./ui";

/** A clarifying question. Reenact waits ten minutes for the answer, then carries on with its best guess (`assumed`). */
export function QuestionCard({ question, suggestions, assumed, onAnswer }: { question: string; suggestions: string[]; assumed?: boolean; onAnswer: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <Card className="flex flex-col gap-3 border-second p-4 shadow-float">
      <p className="text-xs font-medium text-second-ink">Reenact has a question</p>
      <p className="text-base font-medium">{question}</p>
      <p className="text-sm text-muted">
        {assumed
          ? "Reenact is carrying on with its best guess. Answer any time and it will adjust."
          : "If you are away, Reenact carries on with its best guess after 10 minutes."}
      </p>
      <div className="flex flex-wrap gap-2">
        {suggestions.map((suggestion) => (
          <Button key={suggestion} className="h-auto min-h-11 py-2 text-left" onClick={() => onAnswer(suggestion)}>
            {suggestion}
          </Button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onAnswer(text.trim());
        }}
      >
        <Input placeholder="Or say it your way" value={text} onChange={(e) => setText(e.target.value)} />
        <Button variant="primary" type="submit" disabled={!text.trim()}>
          Answer
        </Button>
      </form>
    </Card>
  );
}
