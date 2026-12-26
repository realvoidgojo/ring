"use client";

import React from "react";

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      tokens.push(text.slice(last, match.index));
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push(
        <strong key={key++} className="font-semibold text-white">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push(
        <code key={key++} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[0.85em] text-zinc-100">
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith("*") && raw.endsWith("*")) {
      tokens.push(
        <em key={key++} className="italic text-zinc-200">
          {raw.slice(1, -1)}
        </em>
      );
    } else if (match[2] && match[3]) {
      tokens.push(
        <a
          key={key++}
          href={match[3]}
          target="_blank"
          rel="noreferrer"
          className="text-ringaccent underline underline-offset-2 hover:opacity-80 break-all"
        >
          {match[2]}
        </a>
      );
    } else {
      tokens.push(raw);
    }
    last = match.index + raw.length;
  }

  if (last < text.length) {
    tokens.push(text.slice(last));
  }
  return tokens.length > 0 ? tokens : [text];
}

export function MarkdownText({ text }: { text: string }) {
  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-sm leading-relaxed text-zinc-100 break-words">
      {parts.map((part, pIdx) => {
        if (part.startsWith("```") && part.endsWith("```") && part.length >= 6) {
          const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, "");
          return (
            <pre
              key={pIdx}
              className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-200"
            >
              <code>{inner.trimEnd()}</code>
            </pre>
          );
        }

        const lines = part.split("\n");
        const blocks: React.ReactNode[] = [];
        let listItems: { ordered: boolean; text: string }[] = [];
        let paraLines: string[] = [];

        const flushPara = () => {
          if (!paraLines.length) return;
          blocks.push(
            <p key={blocks.length} className="whitespace-pre-wrap">
              {renderInline(paraLines.join("\n"))}
            </p>
          );
          paraLines = [];
        };

        const flushList = () => {
          if (!listItems.length) return;
          const ordered = listItems[0].ordered;
          const Tag = ordered ? "ol" : "ul";
          blocks.push(
            <Tag
              key={blocks.length}
              className={ordered ? "list-decimal pl-5 space-y-1" : "list-disc pl-5 space-y-1"}
            >
              {listItems.map((item, i) => (
                <li key={i}>{renderInline(item.text)}</li>
              ))}
            </Tag>
          );
          listItems = [];
        };

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();
          if (!trimmed) {
            flushPara();
            flushList();
            continue;
          }
          const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
          if (headingMatch) {
            flushPara();
            flushList();
            const level = headingMatch[1].length;
            const cls =
              level === 1
                ? "text-base font-semibold text-white pt-1"
                : level === 2
                  ? "text-[15px] font-semibold text-white pt-1"
                  : "text-sm font-semibold text-zinc-100";
            blocks.push(
              <div key={blocks.length} className={cls}>
                {renderInline(headingMatch[2])}
              </div>
            );
            continue;
          }
          const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
          if (bulletMatch) {
            flushPara();
            if (listItems.length && listItems[0].ordered) flushList();
            listItems.push({ ordered: false, text: bulletMatch[1] });
            continue;
          }
          const orderedMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
          if (orderedMatch) {
            flushPara();
            if (listItems.length && !listItems[0].ordered) flushList();
            listItems.push({ ordered: true, text: orderedMatch[1] });
            continue;
          }
          flushList();
          paraLines.push(line);
        }
        flushPara();
        flushList();

        return <React.Fragment key={pIdx}>{blocks}</React.Fragment>;
      })}
    </div>
  );
}
