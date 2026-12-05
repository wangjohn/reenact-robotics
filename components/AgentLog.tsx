"use client";

import { Check, CircleAlert, Loader2, MessageCircleQuestion } from "lucide-react";
import { api, type LogEntry } from "@/lib/api";
import { Tag } from "./ui";

/** The agent loop as it happens: one line per tool call, Claude's notes between them. */
export function AgentLog({ sessionId, entries }: { sessionId: number; entries: LogEntry[] }) {
  return (
    <ol className="flex flex-col gap-2">
      {entries.map((entry) => (
        <li key={entry.id}>{render(entry, sessionId)}</li>
      ))}
    </ol>
  );
}

function render(entry: LogEntry, sessionId: number) {
  switch (entry.kind) {
    case "tool":
      return (
        <div className="flex items-center gap-2.5 rounded-control border border-line bg-white px-3 py-2 text-sm">
          {entry.status === "running" && <Loader2 className="size-4 animate-spin text-second" />}
          {entry.status === "ok" && <Check className="size-4 text-primary" />}
          {entry.status === "failed" && <CircleAlert className="size-4 text-fail" />}
          <span>{entry.text}</span>
          {entry.status !== "running" && entry.detail && <span className="truncate text-muted">{entry.detail}</span>}
          {entry.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={api.sessionImage(sessionId, entry.image)} alt="" className="ml-auto h-8 rounded border border-line" />
          )}
        </div>
      );
    case "thinking":
      return <p className="px-1 text-sm whitespace-pre-wrap text-muted italic">{entry.text}</p>;
    case "note":
      return <p className="px-1 text-sm whitespace-pre-wrap">{entry.text}</p>;
    case "question":
      return (
        <div className="flex gap-2.5 rounded-control bg-second-soft px-3 py-2 text-sm">
          <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-second-ink" />
          <div>
            <p className="font-medium">{entry.text}</p>
            <p className="text-muted">You: {entry.detail}</p>
          </div>
        </div>
      );
    case "error":
      return <p className="rounded-control bg-fail-soft px-3 py-2 text-sm text-fail">{entry.text}</p>;
    case "done":
      return (
        <p className="flex items-center gap-2 px-1 text-sm font-medium">
          <Tag kind="motion">done</Tag> {entry.text}
        </p>
      );
  }
}
