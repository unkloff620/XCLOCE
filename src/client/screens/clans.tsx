"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Help } from "../help.tsx";
import { useGame } from "../store.tsx";
import { api } from "../api.ts";
import { ClanLogo, Emblem } from "../art/emblems.tsx";
import { CLAN_SHIELDS, joinEmblem, parseEmblem } from "../../content/clans.ts";
import { Avatar, Bar, Empty, Modal, RewardChips } from "../ui.tsx";
import type { Reward } from "../../content/rewards.ts";
import { full, short } from "../format.ts";
import { Icon } from "../art/icons.tsx";
import { ClanChat } from "./clan-chat.tsx";
import { BUILDING_NAMES, RAID_YARDS, buildingById } from "../../content/raids.ts";

interface ClanRow { id: number; name: string; tag: string; emblem: string; color: string; description: string; members: number; damage: number; xp: number; leader: string; level: number; levelFrom: number; levelTo: number; rank: number }
interface ClanPage extends Omit<ClanRow, "members"> {
  wins: number;
  max: number;
  week: { damage: number; place: number | null; prizes: Reward[] };
  members: { id: number; name: string; photo: string | null; level: number; xp: number; role: string; damage: number }[];
  /** requests to join — only the leader gets them */
  requests: { id: number; name: string; photo: string | null; xp: number; damage: number; at: number }[] | null;
}

/** My request to a clan: where it went, and a button to take it back. */
function MyRequest() {
  const { state, act, busy } = useGame();
  const r = state?.clanRequests?.mine;
  if (!r || state?.clan) return null;
  return (
    <div className="panel row clan-req-mine">
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="tiny muted">ЗАЯВКА ПОДАНА</div>
        <Link href={`/clans/${r.clanId}`} className="ellipsis" style={{ display: "block", color: "inherit" }}><b>{r.name}</b> <span className="muted">[{r.tag}]</span></Link>
        <span className="tiny muted">Ждём ответа лидера</span>
      </div>
      <button className="btn sm red" disabled={busy === "clan_cancel"} onClick={() => act("clan_cancel", {}, "Заявка отменена")}>Отменить</button>
    </div>
  );
}

/** The coat of arms builder: the shield style (shields only), the logo (logos only) and the field colour; the big preview shows them together. */
function ArmsPicker({ symbols, colors, symbol, shield, color, onChange }: {
  symbols: string[]; colors: string[]; symbol: string; shield: string; color: string;
  onChange: (v: { symbol?: string; shield?: string; color?: string }) => void;
}) {
  return (
    <>
      <label className="tiny muted">Стиль герба</label>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {CLAN_SHIELDS.map((x) => (
          <button key={x.id} className={`pick ${x.id === shield ? "on" : ""}`} onClick={() => onChange({ shield: x.id })} title={x.name} aria-label={x.name}>
            <Emblem emblem={joinEmblem(symbol, x.id)} color={color} size={40} bare />
          </button>
        ))}
      </div>
      <label className="tiny muted">Логотип</label>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {symbols.map((e) => (
          <button key={e} className={`pick ${e === symbol ? "on" : ""}`} onClick={() => onChange({ symbol: e })}><ClanLogo symbol={e} size={34} /></button>
        ))}
      </div>
      <label className="tiny muted">Цвет</label>
      <div className="row" style={{ gap: 8 }}>
        {colors.map((x) => (
          <button key={x} className={`swatch ${x === color ? "on" : ""}`} style={{ background: x }} onClick={() => onChange({ color: x })} aria-label={x} />
        ))}
      </div>
    </>
  );
}

/** Leader's clan settings: name, emblem and colour, description. */
function ClanSettings({ c, onClose, onSaved }: { c: ClanPage; onClose: () => void; onSaved: () => void }) {
  const { act, busy } = useGame();
  const [opts, setOpts] = useState<{ emblems: string[]; colors: string[] } | null>(null);
  const [name, setName] = useState(c.name);
  const [symbol, setSymbol] = useState(parseEmblem(c.emblem).symbol);
  const [shield, setShield] = useState<string>(parseEmblem(c.emblem).shield);
  const [color, setColor] = useState(c.color);
  const [desc, setDesc] = useState(c.description ?? "");
  const emblem = joinEmblem(symbol, shield);
  useEffect(() => {
    api.get<{ emblems: string[]; colors: string[] }>("/api/clans").then(setOpts).catch(() => undefined);
  }, []);
  const save = async () => {
    const r = await act("clan_edit", { name, emblem, color, description: desc }, "Клан обновлён");
    if (r) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal title="Настройки клана" onClose={onClose}>
      <div className="col" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "center" }}><Emblem emblem={emblem} color={color} size={84} /></div>
        <label className="tiny muted">Название</label>
        <input className="input" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
        <ArmsPicker symbols={opts?.emblems ?? [symbol]} colors={opts?.colors ?? [c.color]} symbol={symbol} shield={shield} color={color}
          onChange={(v) => { if (v.symbol) setSymbol(v.symbol); if (v.shield) setShield(v.shield); if (v.color) setColor(v.color); }} />
        <label className="tiny muted">Описание <span className="num">({desc.length}/300)</span></label>
        <textarea className="input clan-desc-input" maxLength={300} rows={4} placeholder="Кто вы, кого зовёте, когда бьёте боссов…" value={desc} onChange={(e) => setDesc(e.target.value)} />
        <button className="btn gold block" disabled={busy === "clan_edit" || name.trim().length < 3} onClick={save}>Сохранить</button>
      </div>
    </Modal>
  );
}

function CreateClan({ emblems, colors, onClose }: { emblems: string[]; colors: string[]; onClose: () => void }) {
  const { act, busy } = useGame();
  const [name, setName] = useState("");
  const [tag, setTag] = useState("");
  const [symbol, setSymbol] = useState(emblems[0]);
  const [shield, setShield] = useState<string>("gold");
  const [color, setColor] = useState(colors[0]);
  const emblem = joinEmblem(symbol, shield);
  const go = async () => {
    const r = await act<{ clanId: number }>("clan_create", { name, tag, emblem, color }, "Клан создан!");
    if (r) onClose();
  };
  return (
    <Modal title="Новый клан" onClose={onClose}>
      <div className="col" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: "center" }}><Emblem emblem={emblem} color={color} size={84} /></div>
        <input className="input" placeholder="Название (3–24 символа)" maxLength={24} value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" placeholder="Тег (2–5 букв)" maxLength={5} value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} />
        <ArmsPicker symbols={emblems} colors={colors} symbol={symbol} shield={shield} color={color}
          onChange={(v) => { if (v.symbol) setSymbol(v.symbol); if (v.shield) setShield(v.shield); if (v.color) setColor(v.color); }} />
        <button className="btn gold block" disabled={busy === "clan_create" || name.trim().length < 3 || tag.length < 2} onClick={go}>Создать</button>
      </div>
    </Modal>
  );
}

/** drawn place medals (public/assets/ui/place-*.webp) */
const PLACE_ART = new Set(["gold", "silver", "bronze"]);

export function ClansScreen() {
  const { state } = useGame();
  const router = useRouter();
  const myClan = state?.clan?.id;
  // a member goes straight to the own clan (nothing of the list is shown meanwhile); the full list stays at /clans?all=1
  const [all, setAll] = useState<boolean | null>(null);
  useEffect(() => setAll(new URLSearchParams(window.location.search).has("all")), []);
  const redirect = !!myClan && all === false;
  useEffect(() => {
    if (redirect) router.replace(`/clans/${myClan}`);
  }, [redirect, myClan, router]);
  const [data, setData] = useState<{ clans: ClanRow[]; emblems: string[]; colors: string[] } | null>(null);
  const [create, setCreate] = useState(false);
  const [query, setQuery] = useState("");
  const load = useCallback(() => api.get<typeof data>("/api/clans").then(setData).catch(() => undefined), []);
  const ql = query.trim().toLowerCase();
  const shown = data ? (ql ? data.clans.filter((c) => c.name.toLowerCase().includes(ql) || c.tag.toLowerCase().includes(ql)) : data.clans) : [];
  useEffect(() => {
    void load();
  }, [load, state?.clan?.id]);
  if (all === null || redirect) return null;
  return (
    <div>
      <div className="title">
        <div className="title-row">
          <h1 className="display">Кланы</h1>
          <Help topic="clans" title="Кланы">
            <p>Клан — до 30 человек. Рейтинг кланов и уровень клана считаются по опыту клана — его дают только захваченные в «Захвате» здания и дворы.</p>
            <p>Уровни: 1 — 50 тыс. авторитета, 5 — 3,3 млн, 10 — 20 млн, 25 — 220 млн, 50 — 1,3 млрд, 100 — 8 млрд.</p>
            <p>Каждую неделю топ-10 кланов по урону за неделю получают награды — их получает каждый участник: авторитет, рубли и оружие.</p>
            <p>Создать клан можно бесплатно. Чтобы вступить, подай заявку — лидер примет её или отклонит. Заявка одна: отмени её, чтобы подать в другой клан. Создал свой — заявка снимается сама.</p>
            <p>Лидер разбирает заявки и может исключать участников; если лидер уходит, роль переходит дальше.</p>
            <p>Клановые задания, боссы и войны появятся позже.</p>
          </Help>
        </div>
        {!state?.clan && data && <button className="btn sm gold" onClick={() => setCreate(true)}>+ Создать</button>}
      </div>
      <MyRequest />
      {state?.clan && (
        <Link href={`/clans/${state.clan.id}`} className="panel row" style={{ marginBottom: 12, display: "flex" }}>
          <Emblem emblem={state.clan.emblem} color={state.clan.color} size={48} />
          <div className="grow">
            <div className="tiny muted">МОЙ КЛАН</div>
            <b className="display">{state.clan.name} <span className="muted">[{state.clan.tag}]</span></b>
          </div>
          {(state.clanRequests?.waiting ?? 0) > 0 && <span className="chip red">заявки: {state.clanRequests.waiting}</span>}
          {(state.clanRequests?.chat ?? 0) > 0 && <span className="chip green">💬 {state.clanRequests.chat}</span>}
          <span className="display" style={{ fontSize: 22 }}>›</span>
        </Link>
      )}
      {data && data.clans.length > 0 && (
        <div className="clan-search">
          <span aria-hidden="true">🔍</span>
          <input className="input" placeholder={`Поиск по ${data.clans.length} кланам: название или тег`} value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button className="btn red sm" onClick={() => setQuery("")} aria-label="Очистить">×</button>}
        </div>
      )}
      {!data ? null : data.clans.length === 0 ? (
        <Empty>Кланов ещё нет. Создай первый!</Empty>
      ) : shown.length === 0 ? (
        <Empty>Ничего не нашлось по «{query}»</Empty>
      ) : (
        <div className="col" style={{ gap: 8 }}>
          {shown.map((c) => (
            <Link key={c.id} href={`/clans/${c.id}`} className={`clan-row ${state?.clan?.id === c.id ? "me" : ""}`}>
              <span className="top-n display">{c.rank}</span>
              <Emblem emblem={c.emblem} color={c.color} size={40} />
              <div className="grow" style={{ minWidth: 0 }}>
                <b className="ellipsis" style={{ display: "block" }}>{c.name} <span className="muted">[{c.tag}]</span></b>
                <span className="tiny muted">ур. {c.level} · {c.members} чел. · лидер {c.leader}</span>
              </div>
              <b className="num row" style={{ gap: 3 }} title="Опыт клана"><Icon name="clan-xp" size={16} />{short(c.xp)}</b>
            </Link>
          ))}
        </div>
      )}
      {create && data && <CreateClan emblems={data.emblems} colors={data.colors} onClose={() => setCreate(false)} />}
    </div>
  );
}

/** This week: the clan's damage and place; the top 10 clans by damage get prizes for every member on Monday. */
function ClanWeek({ c }: { c: ClanPage }) {
  const p = c.week.prizes;
  const rows: { place: string; r: Reward; on: boolean }[] = [
    ...p.slice(0, 3).map((r, i) => ({ place: ["gold", "silver", "bronze"][i], r, on: c.week.place === i + 1 })),
    ...(p[3] ? [{ place: `4–${p.length}`, r: p[3], on: !!c.week.place && c.week.place >= 4 && c.week.place <= p.length }] : []),
  ];
  return (
    <div className="panel col" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <b className="display">Награды недели</b>
        <span className="tiny muted">урон клана: <b className="num" style={{ color: "var(--ink)" }}>{short(c.week.damage)}</b></span>
      </div>
      <span className="tiny muted">Топ-{p.length} кланов по урону за неделю. Награду получает каждый участник — в понедельник она придёт в «Призы».</span>
      <div className="col" style={{ gap: 5 }}>
        {rows.map((x) => (
          <div key={x.place} className={`clan-prize${x.on ? " on" : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <span className={`clan-prize-place display${PLACE_ART.has(x.place) ? "" : " rest"}`}>{PLACE_ART.has(x.place) ? <img className="rt-medal" src={`/assets/ui/place-${x.place}.webp`} alt="" draggable={false} /> : x.place}</span>
            <RewardChips r={x.r} size={15} />
          </div>
        ))}
      </div>
    </div>
  );
}

interface ClanEventsView {
  influence: { yard: string; name: string; influence: number }[];
  events: { id: number; at: number; kind: string; player: string | null; other: string | null; yard: string | null; building: string | null; amount: number }[];
}
/**
 * «События»: our influence in the yards (it only grows with the captures; the most influential clan stands on the
 * yard's card), and the crew's events by day — who took what (+influence), and who of the enemies threatens our yards.
 */
function ClanEvents({ id }: { id: number }) {
  const [v, setV] = useState<ClanEventsView | null>(null);
  useEffect(() => { api.get<ClanEventsView>(`/api/clans/${id}/events`).then(setV).catch(() => {}); }, [id]);
  if (!v) return null;
  const day = (t: number) => new Date(t).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
  const days: { d: string; list: ClanEventsView["events"] }[] = [];
  for (const e of v.events) {
    const d = day(e.at);
    if (days[days.length - 1]?.d !== d) days.push({ d, list: [] });
    days[days.length - 1].list.push(e);
  }
  const bName = (b: string | null) => { const f = b ? buildingById(b) : null; return f ? BUILDING_NAMES[f.b.kind] : "здание"; };
  const yName = (y: string | null) => RAID_YARDS.find((x) => x.id === y)?.name ?? "двор";
  return (
    <div className="cev">
      <div className="cev-board">
        <b className="cev-h display">Наше влияние во дворах</b>
        <ul className="cev-inf">
          {v.influence.map((r) => (
            <li key={r.yard}><span>{r.name}</span><Icon name="influence" size={22} /><b className="num">{r.influence.toLocaleString("ru-RU")}</b></li>
          ))}
        </ul>
      </div>
      <b className="cev-h2 display">События клана</b>
      {!days.length && <Empty>Пока тихо. Захватывайте здания — здесь появится, кто что взял.</Empty>}
      {days.map((g) => (
        <div key={g.d} className="cev-day">
          <b className="cev-date">{g.d}</b>
          {g.list.map((e) => (
            <div key={e.id} className={`cev-row ${e.kind === "threat" ? "bad" : "good"}`}>
              <span className="cev-ic">{e.kind === "threat" ? "👎" : "👍"}</span>
              {e.kind === "threat" ? <span>Вражеский клан <b>{e.other ?? "?"}</b> угрожает захватом нашего двора «{yName(e.yard)}»</span>
                : e.kind === "yard" ? <span>Клан взял весь двор «{yName(e.yard)}»: <b className="num">+{e.amount.toLocaleString("ru-RU")}</b> <Icon name="influence" size={16} /> влияния</span>
                : <span><b>{e.player ?? "Боец"}</b> захватил {bName(e.building).toLowerCase()} в «{yName(e.yard)}»: <b className="num">+{e.amount.toLocaleString("ru-RU")}</b> <Icon name="influence" size={16} /> влияния</span>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** a page of the own clan («События», «Чат»): its name on top, then the page; another clan's — back to it */
export function ClanSubPage({ id, children }: { id: number; children: React.ReactNode }) {
  const { state } = useGame();
  if (!state) return null;
  if (state.clan?.id !== id) return <Empty>Это видно только своему клану</Empty>;
  return (
    <div>
      <div className="title">
        <Link href={`/clans/${id}`} className="back-btn" aria-label="В клан">‹</Link>
        <b className="display ellipsis grow" style={{ minWidth: 0 }}>{state.clan.name}</b>
      </div>
      {children}
    </div>
  );
}
export function ClanEventsScreen({ id }: { id: number }) {
  return <ClanSubPage id={id}><ClanEvents id={id} /></ClanSubPage>;
}
export function ClanChatScreen({ id }: { id: number }) {
  return <ClanSubPage id={id}><ClanChat /></ClanSubPage>;
}

export function ClanScreen({ id }: { id: number }) {
  const { state, act, busy } = useGame();
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [kickAsk, setKickAsk] = useState<number | null>(null);
  const [leadAsk, setLeadAsk] = useState<number | null>(null);
  const [c, setC] = useState<ClanPage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api.get<ClanPage>(`/api/clans/${id}`).then(setC).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    void load();
  }, [load, state?.clan?.id]);
  if (err) return <Empty>{err}</Empty>;
  if (!c) return null;
  const mine = state?.clan?.id === c.id;
  const leader = c.members.find((m) => m.role === "leader")?.id === state?.player.id;
  // two taps: «Исключить» → «Точно?» (a slip of the finger does not kick anyone)
  const answer = async (pid: number, name: string, accept: boolean) => {
    const r = await act(accept ? "clan_accept" : "clan_reject", { playerId: pid }, accept ? `${name} теперь в клане` : `Заявка ${name} отклонена`);
    if (r) void load();
  };
  const req = state?.clanRequests?.mine;
  const makeLeader = async (id: number, name: string) => {
    if (leadAsk !== id) { setKickAsk(null); return setLeadAsk(id); }
    setLeadAsk(null);
    const r = await act("clan_transfer", { playerId: id }, `${name} теперь лидер клана`);
    if (r) { setEditing(false); void load(); }
  };
  const kick = async (id: number, name: string) => {
    setLeadAsk(null);
    if (kickAsk !== id) return setKickAsk(id);
    setKickAsk(null);
    const r = await act("clan_kick", { playerId: id }, `${name} исключён`);
    if (r) void load();
  };
  const unread = state?.clanRequests?.chat ?? 0;
  // the clan's own menu under its head: each button opens a page of its own
  // eslint-disable-next-line @next/next/no-img-element
  const ic = (k: string) => <img src={`/assets/ui/clan-${k}.webp`} alt="" draggable={false} />;
  const menu = mine && (
    <nav className="clan-menu" aria-label="Клан">
      {state?.raids?.on && <Link href="/clans/raids" className="clan-menu-b">{ic("raid")}<em>Лагеря</em></Link>}
      <Link href={`/clans/${c.id}/shodnyak`} className="clan-menu-b">{ic("meet")}<em>Сходняк</em></Link>
      {state?.raids?.on && <Link href={`/clans/${c.id}/events`} className="clan-menu-b">{ic("events")}<em>События</em></Link>}
      <Link href="/clans?all=1" className="clan-menu-b">{ic("all")}<em>Все кланы</em></Link>
      <Link href={`/clans/${c.id}/chat`} className="clan-menu-b">{ic("chat")}<em>Чат</em>{unread > 0 && <b className="badge">{unread}</b>}</Link>
    </nav>
  );
  return (
    <div>
      <div className="title">
        <span className="chip">#{c.rank} в рейтинге</span>
        {!mine && <Link href="/clans?all=1" className="btn gold sm">🔍 Все кланы</Link>}
      </div>
      <div className="panel center col clan-head" style={{ alignItems: "center" }}>
        {/* the leader's tools: edit the member list, the clan settings */}
        {leader && (
          <div className="clan-tools row" style={{ gap: 6 }}>
            <button className={`btn sm icon-only ${editing ? "gold" : ""}`} onClick={() => {
                const on = !editing;
                setEditing(on); setKickAsk(null); setLeadAsk(null);
                // the list is further down the page: show it
                if (on) setTimeout(() => document.getElementById("clan-members")?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
              }}
              aria-label={editing ? "Готово" : "Редактировать"} title={editing ? "Готово" : "Редактировать"}>
              {editing ? "✓" : <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z" fill="#ffcc33" stroke="#140d24" strokeWidth="2" strokeLinejoin="round" /><path d="M13 7l4 4" stroke="#140d24" strokeWidth="2" /></svg>}
            </button>
            <button className="btn sm gold" onClick={() => setSettings(true)} aria-label="Настройки клана" title="Настройки клана">⚙</button>
          </div>
        )}
        <Emblem emblem={c.emblem} color={c.color} size={92} />
        {/* the clan level: grows with the members' total boss damage */}
        <div className="clan-level">
          <span className="clan-lv display">{c.level}</span>
          <div className="grow col" style={{ gap: 2, minWidth: 0 }}>
            {c.levelTo > c.levelFrom ? <>
              <Bar value={c.xp - c.levelFrom} max={c.levelTo - c.levelFrom} tone="gold" height={16} label={`${short(c.xp)} / ${short(c.levelTo)}`} />
              <span className="tiny muted">до {c.level + 1} уровня: {short(c.levelTo - c.xp)} опыта клана — за захват зданий и дворов</span>
            </> : <>
              <Bar value={1} max={1} tone="gold" height={16} label={`${short(c.xp)} · максимум`} />
              <span className="tiny muted">Максимальный уровень клана</span>
            </>}
          </div>
        </div>
        <b className="display" style={{ fontSize: 22 }}>{c.name}</b>
        <span className="chip">[{c.tag}]</span>
        {c.description && <p className="clan-desc">{c.description}</p>}
        <div className="stat-grid" style={{ width: "100%" }}>
          <div><b className="num">{c.week.place ? `#${c.week.place}` : "—"}</b><span>место недели</span></div>
          <div><b className="num">{c.members.length}/{c.max}</b><span>участников</span></div>
          <div><b className="num row" style={{ gap: 3, justifyContent: "center" }}><Icon name="clan-xp" size={18} />{short(c.xp)}</b><span>опыт клана</span></div>
          <div><b className="num">{c.wins}</b><span>побед</span></div>
        </div>
        {!state?.clan && (req?.clanId === c.id ? (
          <div className="col" style={{ gap: 6, width: "100%" }}>
            <span className="small muted center">Заявка подана — ждём ответа лидера</span>
            <button className="btn red block" disabled={busy === "clan_cancel"} onClick={() => act("clan_cancel", {}, "Заявка отменена")}>Отменить заявку</button>
          </div>
        ) : req ? (
          <span className="small muted center">У тебя заявка в «{req.name}». Отмени её, чтобы подать сюда.</span>
        ) : (
          <button className="btn gold block" disabled={busy === "clan_join" || c.members.length >= c.max} onClick={() => act("clan_join", { clanId: c.id }, "Заявка отправлена лидеру")}>Подать заявку</button>
        ))}
        {mine && <LeaveClan />}
      </div>
      {menu}
      {/* the clan boss moves to the brigade bosses (Боссы → «Бригадные»), soon */}
      {leader && c.requests && c.requests.length > 0 && (
        <div className="panel col clan-reqs" style={{ gap: 6 }}>
          <b className="display">Заявки · {c.requests.length}</b>
          {c.requests.map((r) => (
            <div key={r.id} className="clan-row">
              <Link href={`/profile?id=${r.id}`} className="row grow" style={{ minWidth: 0, gap: 10, color: "inherit" }}>
                <Avatar name={r.name} photo={r.photo} size={36} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <b className="ellipsis" style={{ display: "block" }}>{r.name}</b>
                  <span className="tiny muted row" style={{ gap: 3 }}><Icon name="xp" size={13} /><b className="num" style={{ color: "var(--ink)" }}>{full(r.xp)}</b> · урон {short(r.damage)}</span>
                </div>
              </Link>
              <button className="btn sm gold" disabled={busy === "clan_accept"} onClick={() => answer(r.id, r.name, true)}>Принять</button>
              <button className="btn sm red" disabled={busy === "clan_reject"} onClick={() => answer(r.id, r.name, false)} aria-label="Отклонить">✕</button>
            </div>
          ))}
        </div>
      )}
      <ClanWeek c={c} />
      <h2 className="h display" id="clan-members">Участники</h2>
      {editing && <div className="tiny muted" style={{ marginBottom: 6 }}>Режим редактирования: «👑» — передать лидерство, «Исключить» — убрать из клана. Лидер после передачи остаётся в клане.</div>}
      <div className="col" style={{ gap: 6 }}>
        {c.members.map((m) => (
          <div key={m.id} className="clan-row">
            <Link href={`/profile?id=${m.id}`} className="row grow" style={{ minWidth: 0, gap: 10, color: "inherit" }}>
              <Avatar name={m.name} photo={m.photo} size={36} />
              <div className="grow" style={{ minWidth: 0 }}>
                <b className="ellipsis" style={{ display: "block" }}>{m.name}</b>
                <span className="tiny muted row" style={{ gap: 3 }}><Icon name="xp" size={13} /><b className="num" style={{ color: "var(--ink)" }}>{full(m.xp)}</b>{m.role === "leader" ? " · лидер" : ""}</span>
              </div>
            </Link>
            {editing && leader && m.role !== "leader" ? (
              <span className="row" style={{ gap: 6, flex: "none" }}>
                <button className={`btn sm ${leadAsk === m.id ? "gold" : ""}`} disabled={busy === "clan_transfer"} onClick={() => makeLeader(m.id, m.name)} aria-label={`Сделать ${m.name} лидером`} title="Передать лидерство">{leadAsk === m.id ? "Сделать лидером?" : "👑"}</button>
                {leadAsk !== m.id && <button className="btn sm red" disabled={busy === "clan_kick"} onClick={() => kick(m.id, m.name)}>{kickAsk === m.id ? "Точно?" : "Исключить"}</button>}
              </span>
            ) : (
              <span className="col" style={{ alignItems: "flex-end", gap: 0 }}><b className="num">{short(m.damage)}</b><span className="tiny muted">урон</span></span>
            )}
          </div>
        ))}
      </div>
      {settings && <ClanSettings c={c} onClose={() => setSettings(false)} onSaved={() => void load()} />}
    </div>
  );
}

/** «Выйти из клана»: the first tap asks «Уверен?» on the same button, the second leaves (the user 2026-11-29); it forgets after a while */
function LeaveClan() {
  const { act, busy } = useGame();
  const [sure, setSure] = useState(false);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 4000); return () => clearTimeout(t); }, [sure]);
  return (
    <button className="btn red block" disabled={busy === "clan_leave"} onClick={() => (sure ? void act("clan_leave", {}, "Ты вышел из клана") : setSure(true))}>
      {sure ? "Уверен?" : "Выйти из клана"}
    </button>
  );
}
