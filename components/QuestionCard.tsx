"use client";

import { useState } from "react";
import type { PendingQuestion } from "@/lib/session";
import { Button, Card, inputClass } from "./ui";

/** Claude's clarifying question. The loop is paused until it is answered. */
export function QuestionCard({ pending }: { pending: PendingQuestion }) {
  const [text, setText] = useState("");
  return (
    <Card className="flex flex-col gap-3 border-second p-4 shadow-float">
      <p className="text-xs font-medium text-second-ink">Claude has a question</p>
      <p className="text-[15px] font-medium">{pending.question}</p>
      <div className="flex flex-wrap gap-2">
        {pending.suggestions.map((suggestion) => (
          <Button key={suggestion} className="h-auto min-h-11 py-2 text-left" onClick={() => pending.answer(suggestion)}>
            {suggestion}
          </Button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) pending.answer(text.trim());
        }}
      >
        <input className={`${inputClass} h-11`} placeholder="Or say it your way" value={text} onChange={(e) => setText(e.target.value)} />
        <Button variant="primary" type="submit" disabled={!text.trim()}>
          Answer
        </Button>
      </form>
    </Card>
  );
}
