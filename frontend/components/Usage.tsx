"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Totals = { input: number; output: number; requests: number; cost: number | null };
type Row = Totals & { day: string; category: string; calls: number; missing: number };
type WindowLimit = { limit: number; remaining: number; reset: string | null };
type Usage = {
  daily: Row[]; session: number; daily_target: number | null; vapi: number;
  recent: (Totals & { time: string; models: string; request_id: string; status: number })[];
  limits: { model: string; status: number; quota: { observed: string; tokens?: WindowLimit; requests?: WindowLimit } }[];
};

const number = (n: number) => n.toLocaleString();
const usd = (n: number | null) => n == null ? "—" : "$" + n.toFixed(6);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const sum = (rows: Row[]) => rows.reduce<Totals>((a, r) => ({
  input: a.input + r.input, output: a.output + r.output, requests: a.requests + r.requests,
  cost: a.cost == null && r.cost == null ? null : (a.cost ?? 0) + (r.cost ?? 0),
}), { input: 0, output: 0, requests: 0, cost: null });

function useUsage(full: boolean) {
  const [data, setData] = useState<Usage>();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    let sequence = 0;
    async function load() {
      if (document.hidden) return;
      const id = ++sequence;
      try {
        const response = await fetch("/api/usage", { cache: "no-store" });
        if (!response.ok) throw Error();
        const next = await response.json();
        if (active && id === sequence) { setData(next); setFailed(false); }
      } catch {
        if (active && id === sequence) setFailed(true);
      }
    }
    void load();
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = full ? window.setInterval(load, 30000) : undefined;
    window.addEventListener("ring:conversations-updated", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      clearInterval(timer);
      clearInterval(poll);
      window.removeEventListener("ring:conversations-updated", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [full]);
  const today = data?.daily?.filter(r => r.day === dayOf(new Date(now))) || [];
  const chat = sum(today.filter(r => r.category === "chat"));
  const used = chat.input + chat.output;
  const target = data?.daily_target;
  const windows = (data?.limits ?? []).flatMap(({ model, quota }) =>
    (["tokens", "requests"] as const).flatMap(key => {
      const w = quota[key];
      if (!w) return [];
      const left = w.reset ? Math.ceil((Date.parse(w.reset) - now) / 1000) : null;
      const reset = left == null ? "Reset unknown" : left <= 0 ? "Awaiting next request" :
        "Resets in " + (left > 3600 ? Math.floor(left/3600) + "h " : "") +
        (left >= 60 ? Math.floor(left/60)%60 + "m " : "") + left%60 + "s";
      return [{ ...w, model, observed: quota.observed, reset, expired: left !== null && left <= 0,
        label: key === "tokens" ? "Tokens per minute" : "Requests per day" }];
    }));
  const low = windows.find(w => !w.expired && w.remaining <= w.limit * .2);
  const notice = low ? low.model + " · " + low.label + " · " + number(low.remaining) + " left. " + low.reset :
    target && used >= .8 * target ? "Daily token target " + (used >= target ? "reached" : "nearly reached") + ". Resets at midnight UTC. Chat remains available." : "";
  return { data, failed, today, chat, windows, notice, used, target };
}

export function UsageWarning() {
  const { notice } = useUsage(false);
  return notice ? <Link href="/dashboard/usage" role="status" className="border-b border-amber-900 bg-amber-950/40 px-4 py-2 text-xs text-amber-200">{notice}</Link> : null;
}

function period(day: string, range: string) {
  if (range === "Monthly") return day.slice(0, 7);
  if (range === "Daily") return day;
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay()+6)%7);
  return dayOf(d);
}

export function UsagePage() {
  const [range, setRange] = useState("Daily");
  const { data, failed, today, chat, windows, notice, used, target } = useUsage(true);
  if (!data) return <p role="status" className="p-8 text-zinc-400">{failed ? "Usage unavailable. Retrying shortly." : "Loading usage…"}</p>;
  const groups = new Map<string, Row[]>();
  for (const row of (data.daily ?? []).filter(r => r.category === "chat")) {
    const key = period(row.day, range);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const history = Array.from(groups, ([key, values]) => ({ key, ...sum(values) }));
  const peak = Math.max(1,...history.map(r => r.input+r.output));
  const all = sum(data.daily.filter(r => r.category === "chat"));
  const calls = (key: string) => today.find(r => r.category === key)?.calls ?? 0;
  return <div className="mx-auto max-w-4xl space-y-8 p-4 text-sm tabular-nums md:p-8">
    <header><h1 className="text-2xl font-semibold tracking-tight">Usage</h1>
      <p className="mt-1 text-zinc-400">Your chat activity today · UTC</p></header>
    {failed && <p role="alert">Refresh failed. Showing the last available figures.</p>}
    {notice && <p role="status" className="text-amber-300">{notice}</p>}
    <section>
      <div className="flex items-baseline gap-2"><strong className="text-4xl font-medium tracking-tight">{number(used)}</strong><span className="text-zinc-400">tokens {target ? "of " + number(target) : ""}</span></div>
      {target && <progress aria-label="Daily token target" className="mt-3 w-full accent-teal-400" max={target} value={Math.min(target, used)}/>}
      <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-5">
        {[["Input",number(chat.input)],["Output",number(chat.output)],["Requests",number(chat.requests)],["This session",number(data.session)],["Est. cost",usd(chat.cost)]].map(([label,value]) =>
          <div key={label}><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 text-lg">{value}</dd></div>)}
      </dl>
      <p className="mt-3 text-xs text-zinc-400">A session ends after 30 minutes of inactivity. Estimates use list prices before free allowances.</p>
      {today.some(r => r.category === "chat" && r.missing > 0) && <p className="mt-2 text-amber-300">Some responses lacked token counts. Totals are partial.</p>}
    </section>
    {!!windows.length && <section className="space-y-4 border-t border-zinc-800 pt-5">
      <h2 className="text-base font-semibold">Groq organization limits</h2>
      {windows.map(w => <div key={w.label+w.model}>
        <div className="flex flex-wrap justify-between gap-1"><span>{w.label} · {w.model.split("/").pop()}</span><span>{number(w.remaining)} of {number(w.limit)} left at last check</span></div>
        <progress className="my-1 h-2 w-full appearance-none [&::-webkit-progress-bar]:bg-zinc-800 [&::-webkit-progress-value]:bg-teal-400 [&::-moz-progress-bar]:bg-teal-400" aria-label={w.label+" used"} value={w.limit-w.remaining} max={w.limit}/>
        <div className="flex justify-between text-xs text-zinc-400"><time>{new Date(w.observed).toLocaleString()}</time><span>{w.reset}</span></div>
      </div>)}
      <p className="text-xs text-zinc-400">Latest provider response in Ring. Other apps may also use this quota. Groq does not report daily token balance here.</p>
    </section>}
    <section className="border-t border-zinc-800 pt-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Usage history</h2>
        <div className="flex gap-3">{["Daily","Weekly","Monthly"].map(v=><button key={v} aria-pressed={range===v} onClick={()=>setRange(v)} className={v===range?"text-teal-300 underline underline-offset-4":"text-zinc-400 hover:text-white"}>{v}</button>)}</div>
      </div>
      <p className="mb-3 text-xs text-zinc-400">Last 366 days · {number(all.input)} input · {number(all.output)} output · {number(all.requests)} requests</p>
      {!history.length ? <p className="text-zinc-400">Your first chat request will appear here.</p> : <>
        <div className="ring-scroll max-h-72 divide-y divide-zinc-800 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 sm:hidden">
          {history.map(r => <div key={r.key} className="py-3">
            <div className="flex justify-between"><span>{range === "Weekly" ? "Week of " : ""}{r.key}</span><span>{usd(r.cost)}</span></div>
            <div className="mt-1 flex justify-between text-xs text-zinc-400"><span>{number(r.input)} in · {number(r.output)} out</span><span>{r.requests} requests</span></div>
            <div className="mt-2 h-1 bg-teal-400" style={{width:100*(r.input+r.output)/peak+"%"}}/>
          </div>)}
        </div>
        <div className="ring-scroll hidden max-h-80 overflow-auto rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 sm:block"><table className="w-full min-w-[490px] text-right">
          <thead className="sticky top-0 z-10 bg-[#161618] text-xs text-zinc-400"><tr>{[range==="Weekly"?"Week of":"Period","Input","Output","Requests","Est. cost"].map(h=><th key={h} className="py-2.5 font-normal first:text-left">{h}</th>)}</tr></thead>
          <tbody>{history.map(r=><tr key={r.key} className="border-t border-zinc-800">
            <td className="py-3 text-left">{r.key}<div className="mt-1 h-1 bg-teal-400" style={{width:100*(r.input+r.output)/peak+"%"}}/></td>
            <td>{number(r.input)}</td><td>{number(r.output)}</td><td>{r.requests}</td><td>{usd(r.cost)}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </section>
    {!!data.recent?.length && <section className="border-t border-zinc-800 pt-5">
      <h2 className="mb-3 text-base font-semibold">Recent chat requests</h2>
      <div className="ring-scroll max-h-80 divide-y divide-zinc-800 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/50 px-4">
        {data.recent.map(r=><div className="flex flex-wrap items-center justify-between gap-2 py-3" key={r.request_id}>
          <div><time>{new Date(r.time).toLocaleString()}</time><p className="text-xs text-zinc-400">{r.models} {r.status >= 400 && "· Provider returned "+r.status}</p></div>
          <span className="text-zinc-300">{r.input??"—"} in · {r.output??"—"} out</span><span>{usd(r.cost)}</span>
        </div>)}
      </div>
    </section>}
    <section className="border-t border-zinc-800 pt-5">
      <h2 className="mb-3 text-base font-semibold">Other activity today</h2>
      {[["Background AI requests",calls("background")],["Embedding requests",calls("embedding")],["Transcriptions",calls("transcription")],["Saved Vapi calls",data.vapi]].map(([label,n])=><div className="flex justify-between py-1" key={label}><span className="text-zinc-400">{label}</span>{n}</div>)}
      <p className="mt-3 text-xs text-zinc-400">These counts are separate from chat. Vapi billing stays in your Vapi account.</p>
    </section>
  </div>;
}
