"use client";
/*
 * «Путеводитель» (the user 2026-11-29) — a button on the home's right side and its window with two tabs:
 *   «Куда потратить» — the player's currencies, the most piled up first, each with its uses and a way there
 *     (content/guide.ts); the button glows when a currency has piled up and the guide wasn't opened today;
 *   «Поддержка» — write a complaint, an idea or a bug (systems/support.ts); the admin's answers come here (the dot).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { useGame } from "./store.tsx";
import { Icon } from "./art/icons.tsx";
import { Modal } from "./ui.tsx";
import { full } from "./format.ts";
import { api } from "./api.ts";
import { haptic } from "./telegram.ts";
import { GUIDE, PILE } from "../content/guide.ts";
import { CURRENCY_DEFS, exchangeWindow } from "../content/currencies.ts";

const SEEN = "xc2_guide_seen";
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); // the Moscow day
const KIND_NAME = { bug: "Ошибка", complaint: "Жалоба", idea: "Предложение" } as const;
type Kind = keyof typeof KIND_NAME;
interface Ticket { id: number; kind: Kind; text: string; at: number; reply: string | null; repliedAt: number | null }

export function GuideButton() {
  const { state } = useGame();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(true);
  useEffect(() => { try { setSeen(localStorage.getItem(SEEN) === today()); } catch { /* blocked */ } }, []);
  if (!state) return null;
  const piled = GUIDE.some((g) => (state.wallet[g.currency] ?? 0) >= PILE[g.currency]);
  const answers = state.supportUnread ?? 0;
  const glow = (piled && !seen) || answers > 0;
  return (
    <>
      <button className={`menu-toggle ${glow ? "glow" : ""}`} onClick={() => { setOpen(true); setSeen(true); try { localStorage.setItem(SEEN, today()); } catch { /* blocked */ } }} aria-label="Путеводитель" title="Путеводитель: куда потратить и поддержка">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/assets/ui/guide.webp" alt="" draggable={false} width={40} height={40} style={{ width: 40, height: 40, objectFit: "contain" }} />
        {answers > 0 ? <span className="msg-count num">{answers}</span> : glow && <i className="side-dot" />}
      </button>
      {open && <GuideWindow onClose={() => setOpen(false)} startTab={answers > 0 ? "support" : "spend"} />}
    </>
  );
}

function GuideWindow({ onClose, startTab }: { onClose: () => void; startTab: "spend" | "support" }) {
  const [tab, setTab] = useState(startTab);
  return (
    <Modal title="Путеводитель" onClose={onClose} className="guide">
      <div className="row guide-tabs">
        <button className={`btn sm ${tab === "spend" ? "gold" : ""}`} onClick={() => setTab("spend")}>Куда потратить</button>
        <button className={`btn sm ${tab === "support" ? "gold" : ""}`} onClick={() => setTab("support")}>Поддержка</button>
      </div>
      {tab === "spend" ? <Spend onGo={onClose} /> : <Support />}
    </Modal>
  );
}

function Spend({ onGo }: { onGo: () => void }) {
  const { state } = useGame();
  // one currency open at a time (the first — the most piled up — at the start)
  const [open, setOpen] = useState<string | null>(null);
  if (!state) return null;
  const on = {
    heist: !!state.heist?.on,
    tosya: !!state.tosya && state.tosya.next !== null,
    exchange: exchangeWindow(Date.now(), state.exchangeSchedule).open,
  };
  // the most piled up first (by how far over its «piled» mark), then the rest
  const list = GUIDE.map((g) => ({ ...g, have: state.wallet[g.currency] ?? 0, uses: g.uses.filter((u) => !u.when || on[u.when]) }))
    .filter((g) => g.uses.length)
    .sort((a, b) => b.have / PILE[b.currency] - a.have / PILE[a.currency]);
  return (
    <div className="guide-list">
      {list.map((g) => {
        const shown = (open ?? list[0]?.currency) === g.currency;
        return (
        <section key={g.currency} className={`guide-cur ${g.have >= PILE[g.currency] ? "piled" : ""} ${shown ? "on" : ""}`}>
          <button type="button" className="guide-head" onClick={() => setOpen(shown ? "" : g.currency)} aria-expanded={shown}>
            <Icon name={g.currency} size={26} />
            <b>{CURRENCY_DEFS[g.currency].name}</b>
            <span className="num">{full(g.have)}</span>
            <i aria-hidden="true">▾</i>
          </button>
          {shown && g.uses.map((u) => (
            <Link key={u.title} href={u.href} className="guide-use" onClick={onGo}>
              <span><b>{u.title}</b><small>{u.why}</small></span>
              <i aria-hidden="true">›</i>
            </Link>
          ))}
        </section>
        );
      })}
    </div>
  );
}

function Support() {
  const { act, busy } = useGame();
  const [kind, setKind] = useState<Kind>("idea");
  const [text, setText] = useState("");
  const [data, setData] = useState<{ tickets: Ticket[]; perDay: number; max: number } | null>(null);
  const [sent, setSent] = useState(false);
  const load = () => api.get<{ tickets: Ticket[]; perDay: number; max: number }>("/api/support").then(setData).catch(() => {});
  useEffect(() => { void load(); }, []);
  const send = async () => {
    if (await act("support_send", { kind, text })) { haptic.ok(); setText(""); setSent(true); void load(); }
  };
  return (
    <div className="guide-support">
      <div className="row guide-kinds">
        {(Object.keys(KIND_NAME) as Kind[]).map((k) => (
          <button key={k} className={`btn sm ${kind === k ? "gold" : ""}`} onClick={() => setKind(k)}>{KIND_NAME[k]}</button>
        ))}
      </div>
      <textarea className="guide-text" value={text} maxLength={data?.max ?? 1000} rows={5} onChange={(e) => { setText(e.target.value); setSent(false); }}
        placeholder={kind === "bug" ? "Что случилось и где? Что ты делал перед этим?" : kind === "complaint" ? "На что жалоба? Если на игрока — его ник" : "Что добавить или поменять в игре?"} />
      <button className="btn gold block" disabled={busy === "support_send" || text.trim().length < 5} onClick={send}>Отправить</button>
      {sent && <p className="small center guide-ok">Отправлено — ответ придёт сюда</p>}
      {!!data?.tickets.length && (
        <div className="guide-tickets">
          {data.tickets.map((t) => (
            <div key={t.id} className="guide-ticket">
              <small className="muted">{KIND_NAME[t.kind] ?? t.kind} · {new Date(t.at).toLocaleDateString("ru-RU")}</small>
              <p>{t.text}</p>
              {t.reply ? <p className="guide-reply"><b>Поддержка:</b> {t.reply}</p> : <small className="muted">Ждёт ответа</small>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
