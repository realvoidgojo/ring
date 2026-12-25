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
