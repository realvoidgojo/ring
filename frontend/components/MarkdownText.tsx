"use client";

import React, { useMemo } from "react";
import type { DriveCitation } from "@/lib/types";
import { SourceCitation } from "./assistant/SourceCitation";
import { isValidDriveUrl } from "./assistant/driveSourceUtils";

function renderInline(
  text: string,
  citationMap?: Map<number, DriveCitation>
): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\[(\d+)\](?!\()|【(\d+)(?:†[^】]*)?】)/g;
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
          {renderInline(raw.slice(2, -2), citationMap)}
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
          {renderInline(raw.slice(1, -1), citationMap)}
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
    } else if (match[4] || match[5]) {
      const id = Number(match[4] || match[5]);
      const citation = citationMap?.get(id);
      if (citation) {
        tokens.push(<SourceCitation key={key++} citation={citation} />);
      } else {
        tokens.push(match[5] ? `[${id}]` : raw);
      }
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

function tableCells(line: string): string[] {
  const cells = line.trim().split(/(?<!\\)\|/);
  if (cells[0] === "") cells.shift();
  if (cells.at(-1) === "") cells.pop();
  return cells.map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function readTable(lines: string[], start: number) {
  const divider = lines[start + 1]?.trim();
  if (!divider?.includes("|") || !lines[start].includes("|") || !/^[\s:|-]+$/.test(divider)) return;
  const headers = tableCells(lines[start]);
  const markers = tableCells(divider);
  if (!headers.length || headers.length !== markers.length || !markers.every((cell) => /^:?-+:?$/.test(cell))) return;

  const rows: string[][] = [];
  let next = start + 2;
  while (next < lines.length && lines[next].includes("|")) {
    const cells = tableCells(lines[next]);
    if (cells.length !== headers.length) break;
    rows.push(cells);
    next++;
  }
  const align = markers.map((marker) =>
    marker.endsWith(":") ? (marker.startsWith(":") ? "text-center" : "text-right") : "text-left"
  );
  return { headers, rows, align, next };
}

export function MarkdownText({
  text,
  citations,
}: {
  text: string;
  citations?: DriveCitation[];
}) {
  const citationMap = useMemo(() => {
    if (!citations || citations.length === 0) return undefined;
    const map = new Map<number, DriveCitation>();
    for (const c of citations) {
      if (isValidDriveUrl(c.url)) {
        map.set(c.id, c);
      }
    }
    return map.size > 0 ? map : undefined;
  }, [citations]);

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
              {renderInline(paraLines.join("\n"), citationMap)}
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
                <li key={i}>{renderInline(item.text, citationMap)}</li>
              ))}
            </Tag>
          );
          listItems = [];
        };

        for (let i = 0; i < lines.length; i++) {
          const table = readTable(lines, i);
          if (table) {
            flushPara();
            flushList();
            blocks.push(
              <div key={blocks.length} className="ring-scroll my-3 max-w-full overflow-x-auto rounded-xl border border-zinc-700/80">
                <table className="w-full border-collapse text-sm leading-5 [overflow-wrap:anywhere]">
                  <thead className="bg-zinc-800/70 text-zinc-200">
                    <tr>
                      {table.headers.map((header, column) => (
                        <th key={column} scope="col" className={`min-w-24 px-3 py-2.5 font-medium ${table.align[column]}`}>
                          {renderInline(header, citationMap)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, index) => (
                      <tr key={index} className="border-t border-zinc-800">
                        {row.map((cell, column) => (
                          <td key={column} className={`px-3 py-2.5 align-top text-zinc-300 ${table.align[column]}`}>
                            {renderInline(cell, citationMap)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            i = table.next - 1;
            continue;
          }
          const line = lines[i].trimEnd();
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
                {renderInline(headingMatch[2], citationMap)}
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
