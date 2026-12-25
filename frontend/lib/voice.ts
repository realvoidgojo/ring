// 50 ms RMS samples. Ignore isolated clicks and allow pauses within a sentence.
export function createEndpointDetector(silenceMs = 650) {
  let floor = 0.003;
  let voiced = 0;
  let started = false;
  let lastVoice = 0;
  let finished = false;
  return (rms: number, now: number) => {
    if (finished) return "done";
    const threshold = Math.max(started ? 0.007 : 0.011, floor * (started ? 1.9 : 3));
    if (rms >= threshold) {
      voiced++;
      lastVoice = now;
      if (voiced >= 3) started = true;
    } else {
      if (!started) {
        floor = 0.9 * floor + 0.1 * rms;
        voiced = Math.max(0, voiced - 1);
      }
      if (started && now - lastVoice >= silenceMs) {
        finished = true;
        return "send";
      }
    }
    return started ? "speaking" : "waiting";
  };
}

export type ToolFields = Record<string, string[]>;

export function callOptions(fields: ToolFields, zone: string) {
  const prompt = [
    "You are Ring. Talk naturally in the caller's language. Ask one short question at a time.",
    "Use your Ring functions for Gmail, Calendar, Drive and saved memories. Never say you lack access before trying.",
    "Use mail_list for recent emails, calendar_list for upcoming events, calendar_create to schedule.",
    "Ask for missing details and never invent identifiers, times or recipients.",
    "Request one function at a time. The browser requires review for every action.",
    "Say that a review is ready, then wait for Ring's status. Never claim success before confirmation.",
    "The caller sees private results on screen. Do not invent their contents.",
    "Current time: " + new Date().toISOString() + ". User time zone: " + zone,
  ].join(" ");
  return {
    // The SDK declaration incorrectly describes clientMessages as a single string.
    clientMessages: ["transcript", "tool-calls", "status-update", "speech-update"],
    model: {
      provider: "openai" as const, model: "gpt-4.1" as const,
      messages: [{ role: "system" as const, content: prompt }],
      tools: Object.entries(fields).map(([name, keys]) => ({
        type: "function" as const, async: true,
        function: {
          name, description: "Request review for " + name.replaceAll("_", " "),
          parameters: {
            type: "object" as const, required: keys,
            properties: Object.fromEntries(keys.map(key => [key, {
              type: "string" as const, description: key === "start" || key === "end" ? "RFC3339 datetime with UTC offset" :
                key === "to" ? "Exact email address" : key === "id" ? "Exact ID supplied by the user" : key,
            }])),
          },
        },
      })),
    },
  };
}

export function parseToolEvent(event: any, fields: ToolFields, seen: Set<string>) {
  if (event?.type !== "tool-calls") return [];
  const calls = event.toolCallList ?? event.toolCalls ?? event.toolWithToolCallList?.map((item: any) => item.toolCall);
  if (!Array.isArray(calls)) return [];
  return calls.flatMap(call => {
    const action = call?.function?.name;
    if (!call?.id || seen.has(call.id) || !Object.hasOwn(fields, action)) return [];
    seen.add(call.id);
    let args = call.function.arguments ?? {};
    if (typeof args === "string") {
      try { args = JSON.parse(args); } catch { return []; }
    }
    if (!args || Array.isArray(args) || typeof args !== "object") return [];
    return [{ action, args }];
  });
}

function headerValue(headers: Array<{ name: string; value: string }> | undefined, key: string): string {
  return headers?.find((h) => h.name.toLowerCase() === key.toLowerCase())?.value || "";
}

export function formatToolContext(action: string, data: any): string {
  if (!data) return "";
  const clean = (val: unknown, limit = 140) =>
    String(val ?? "").replace(/\s+/g, " ").trim().slice(0, limit);

  if ((action === "mail_list" || action === "mail_search") && Array.isArray(data)) {
    const items = data.slice(0, 10).map((m: any, i: number) => {
      const headers = m?.payload?.headers;
      const subject = clean(headerValue(headers, "Subject") || "(No subject)", 90);
      const from = clean(headerValue(headers, "From"), 70);
      return `${i + 1}. id=${m.id} subject="${subject}" from="${from}"`;
    });
    return items.length ? `Tool [${action}]: ${items.join(" | ")}` : `Tool [${action}]: no emails found`;
  }

  if (action === "mail_read" || action === "draft_read") {
    const subject = clean(headerValue(data?.headers, "Subject") || "(No subject)", 90);
    const from = clean(headerValue(data?.headers, "From"), 70);
    const body = clean(data?.text, 600);
    return `Tool [${action}]: subject="${subject}" from="${from}" body="${body}"`;
  }

  if (action === "draft_list" && Array.isArray(data?.drafts)) {
    const items = data.drafts.slice(0, 10).map((d: any, i: number) => `${i + 1}. id=${d.id}`);
    return items.length ? `Tool [draft_list]: ${items.join(" | ")}` : "Tool [draft_list]: empty";
  }

  if (action === "calendar_list" && Array.isArray(data?.items)) {
    const items = data.items.slice(0, 10).map(
      (e: any, i: number) =>
        `${i + 1}. id=${e.id} title="${clean(e.summary, 80)}" start="${e.start?.dateTime || e.start?.date || ""}"`
    );
    return items.length ? `Tool [calendar_list]: ${items.join(" | ")}` : "Tool [calendar_list]: empty";
  }

  if (action === "drive_search" && Array.isArray(data?.files)) {
    const items = data.files.slice(0, 10).map(
      (f: any, i: number) => `${i + 1}. id=${f.id} name="${clean(f.name, 80)}" type="${f.mimeType}"`
    );
    return items.length ? `Tool [drive_search]: ${items.join(" | ")}` : "Tool [drive_search]: empty";
  }

  if (action === "drive_read") {
    return `Tool [drive_read]: name="${clean(data?.name, 80)}" text="${clean(data?.text, 600)}"`;
  }

  if (action === "memory_search" && Array.isArray(data)) {
    const items = data.slice(0, 6).map((m: any, i: number) => `${i + 1}. ${clean(m?.text, 180)}`);
    return items.length ? `Tool [memory_search]: ${items.join(" | ")}` : "Tool [memory_search]: empty";
  }

  return `Tool [${action}]: ${clean(JSON.stringify(data), 400)}`;
}
