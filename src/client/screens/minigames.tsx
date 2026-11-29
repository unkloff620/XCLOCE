"use client";
/*
 * Мини-игры двора (пока кнопками, потом станут объектами во дворе): блэкджек, зонк (кости) и апгрейдер находок.
 * Правила и выплаты — content/games.ts, карты и кости — на сервере (server/systems/games.ts).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useGame, useNow } from "../store.tsx";
import { Avatar, Coin, DropKind, Modal, RewardChips } from "../ui.tsx";
import { Icon } from "../art/icons.tsx";
import { ItemArt } from "../art/items.tsx";
import { Help } from "../help.tsx";
import { haptic } from "../telegram.ts";
import { sfx } from "../sound.ts";
import { full } from "../format.ts";
import { api, type DuelView, type GameView, type Granted, type PokerInfo, type PokerPlay } from "../api.ts";
import { ART_VER } from "../preload.ts";
import { TATTOO_SETS } from "../../content/tattoos.ts";
import { CURRENCY_DEFS, type Currency } from "../../content/currencies.ts";
import { BlackjackWindow } from "./blackjack.tsx";
import { DayTopNote } from "../day-top.tsx";
import { OPEN_GAME_EVENT, takePendingGame } from "../game-invites.tsx";
import { Roach } from "../art/roach.tsx";
import { itemById } from "../../content/items.ts";
import { yardTime } from "../../content/yard.ts";
import {
  ITEM_VALUES, RANKS, SUITS, UPGRADE_MODES, upgradeChanceOf, upgradeMode, upgradeTarget, upgradeValue, zonkGroups, zonkScore, ZONK_ROUNDS,
  ZONK_BANK_MIN, ZONK_CONT_PENALTY, ZONK_DAY_PRIZE, ZONK_FAIL_XP, ZONK_LEVELS,
  POKER_CHEATS, POKER_HANDS, POKER_MAX_LEVEL, POKER_RULES, POKER_FREE, POKER_CHIP, POKER_STICKER, POKER_CASES, POKER_CASE_TATTOO, pokerCheats, pokerHandDef, pokerPay,
  type PokerHand, type UpgradeMode, DUEL_FEE, DUEL_ROUNDS, DUEL_STAKES,
  ZONK_DICE, GAME_RULES, ZONK_BAGS, ZONK_BAG_TATTOO_CHANCE, ZONK_MATCHES,
} from "../../content/games.ts";

/* ---------------- a playing card (poker) ---------------- */
export function PlayingCard({ r, s, back, i, flip }: { r?: number; s?: number; back?: boolean; i: number; flip?: boolean }) {
  // the drawn deck (public/assets/cards, tools/scene/build-cards.py)
  if (back || r === undefined || s === undefined) return <span className="pcard img back" style={{ ["--i" as string]: i, backgroundImage: "url(/assets/cards/back.webp)" }} />;
  const face = { ["--i" as string]: i, backgroundImage: `url(/assets/cards/${s}-${r}.webp)` };
  // flip: the card lands face down and turns over (one after another by --i)
  if (flip) {
    return (
      <span className="pflip" role="img" aria-label={`${RANKS[r]}${SUITS[s]}`} style={{ ["--i" as string]: i }}>
        <span className="pcard img back pf-side pf-back" style={{ backgroundImage: "url(/assets/cards/back.webp)" }} />
        <span className="pcard img pf-side" style={face} />
      </span>
    );
  }
  return <span className="pcard img" role="img" aria-label={`${RANKS[r]}${SUITS[s]}`} style={face} />;
}
/** when the flip of card i (0…4) shows its face, ms — keep in step with .pflip in screens.css */
const flipAt = (i: number) => 180 + i * 140 + 220;

/* ---------------- zonk ---------------- */
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]], 2: [[28, 28], [72, 72]], 3: [[26, 26], [50, 50], [74, 74]], 4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]], 6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};
function DieFace({ v }: { v: number }) {
  return (
    <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true">
      {(PIPS[v] ?? []).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="9.5" fill={v === 1 ? "#e8173c" : "#1e1006"} />)}
    </svg>
  );
}
const counts = (dice: number[]) => {
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) n[d]++;
  return n;
};
/** the scoring table on the right of the board; a row lights up when the roll has it, brighter when it is picked */
const COMBOS: { key: string; dice: number[]; label: string; test: (n: number[], len: number) => boolean }[] = [
  { key: "1", dice: [1], label: "100", test: (n) => n[1] >= 1 },
  { key: "5", dice: [5], label: "50", test: (n) => n[5] >= 1 },
  { key: "111", dice: [1, 1, 1], label: "1000", test: (n) => n[1] >= 3 },
  ...[2, 3, 4, 5, 6].map((f) => ({ key: `${f}${f}${f}`, dice: [f, f, f], label: String(f * 100), test: (n: number[]) => n[f] >= 3 })),
  // four, five, six of a kind: the three's points ×2, ×4, ×8
  { key: "4k", dice: [3, 3, 3, 3], label: "×2", test: (n) => n.some((x) => x === 4) },
  { key: "5k", dice: [3, 3, 3, 3, 3], label: "×4", test: (n) => n.some((x) => x === 5) },
  { key: "6k", dice: [3, 3, 3, 3, 3, 3], label: "×8", test: (n) => n.some((x) => x === 6) },
  { key: "str", dice: [1, 2, 3, 4, 5, 6], label: "1500", test: (n, len) => len === 6 && n.slice(1).every((x) => x === 1) },
  { key: "pairs", dice: [2, 2, 4, 4, 6, 6], label: "750", test: (n, len) => len === 6 && n.filter((x) => x === 2).length === 3 },
];
/** the dice worth keeping: everything that scores (all six for a straight or three pairs) */
function bestPick(roll: number[]): number[] {
  const n = counts(roll);
  if (roll.length === 6 && (n.slice(1).every((x) => x === 1) || n.filter((x) => x === 2).length === 3)) return roll.map((_, i) => i);
  return roll.map((v, i) => (v === 1 || v === 5 || n[v] >= 3 ? i : -1)).filter((i) => i >= 0);
}
function ZonkHelp() {
  return (
    <Help topic="zonk" title="Зонк">
      <p>Выбери уровень и набери его цель за {ZONK_ROUNDS} попыток. Набрал — партия сразу кончается победой.</p>
      <ul>
        {ZONK_LEVELS.map((l) => (
          <li key={l.level}>Уровень {l.level}: {full(l.target)} очков. Вход {l.entry.amount} ₽{l.level === 1 ? ` (первые ${GAME_RULES.zonk.freePerDay} игры дня — бесплатно)` : ""}, победа — {rewardText(l.win)} и +{l.winXp} опыта.</li>
        ))}
      </ul>
      <p>В попытке бросаешь 6 костей и забираешь очковые (нажми на кость — она встанет в лесенку), потом решаешь: «Бросить» оставшиеся — рискнуть ради большего, или «Сохранить» очки попытки — это можно от {ZONK_BANK_MIN} очков. Бросок без единой очковой кости — «Зонк»: очки этой попытки сгорают. Забрал все шесть — бросаешь все шесть заново.</p>
      <p>Четыре одинаковых кости — очки тройки ×2, пять — ×4, шесть — ×8. Шесть разных (1–6) — 1500, три пары — 750.</p>
      <p>Не набрал цель или нажал «Сдаться» — +{ZONK_FAIL_XP} опыта. Каждые 100 опыта — новый уровень зонка.</p>
      <p>Очки попыток пишутся мелом слева, стрелка показывает текущую. На листке сверху — лучший счёт дня среди всех игроков: в полночь по Москве он получает приз: {ZONK_DAY_PRIZE.currencies?.RUB} ₽ и {ZONK_DAY_PRIZE.items?.[0]?.qty} фишки. На листе справа — комбинации.</p>
      <p>Набрал цель уровня — можно выбрать: «Закончить» и забрать награду или «Продолжить» ради рекорда дня на свой страх и риск. Продолжение награду не увеличит, два зонка подряд отнимают {full(ZONK_CONT_PENALTY)} очков, и если к концу очков станет меньше цели — уровень не пройден.</p>
      <p>По стене бегает таракан — прихлопни его, это 50 папирос (иногда фишка для покера).</p>
      <p><b>Дуэли:</b> в меню уровней нажми [+] в «Дуэлях», выбери игрока и ставку. Если он не в игре — ему придёт сообщение в Telegram. У каждого {DUEL_ROUNDS} попыток, очки соперника видны прямо во время партии. Больше очков — забираешь банк (минус {Math.round(DUEL_FEE * 100)}%), ничья — ставки назад.</p>
    </Help>
  );
}

const rewardText = (r: { currencies?: Partial<Record<string, number>>; items?: { id: string; qty: number }[] }) =>
  [...(r.items ?? []).map((it) => `${full(it.qty)} ${(itemById(it.id)?.name ?? it.id).toLowerCase()}`), ...Object.entries(r.currencies ?? {}).map(([c, v]) => `${full(v ?? 0)} ${c === "RUB" ? "₽" : c}`)].join(" + ");

/*
 * The room picture (public/assets/yard/zonk-room.webp, 841×1870 — every place below is in those pixels): a lamp and the
 * «ЗОНК» sign on top, the framed chalkboard in the middle, a table at the bottom. It covers the whole window; only the
 * top and the bottom (the lamp and the table) may be cut on a short screen.
 */
const ZW = 841, ZH = 1870;
const zx = (x: number) => `${(x / ZW) * 100}%`;
const zy = (y: number) => `${(y / ZH) * 100}%`;
/** chalk lines of the rounds on the left board, top to bottom */
const ZK_LINES = [561, 624, 688, 751, 815, 880, 946, 1014, 1081, 1148];
/** the chalk ladder: row r (0 = the top) has r + 1 cells; the kept dice fill it from the bottom row up */
const LADDER_ROWS = [758, 842, 927, 1014, 1103, 1194];
const LADDER_COLS = [246, 328, 409, 490, 571, 652];
/** one chalk cell */
const CELL = { w: 73, h: 78 };
/** the ladder: one throw a step — the first throw's dice on the bottom row (6 cells), the next on the row above (5)… */
const ladderCell = (row: number, col: number) => ({ x: LADDER_COLS[col], y: LADDER_ROWS[LADDER_ROWS.length - 1 - row] });
type LadderGroup = { dice: { v: number; i: number }[]; points: number | null; old: boolean };
/**
 * The kept dice of each throw on its own row (row 0 — the bottom one), combination by combination: a chalk bracket
 * under each combination, the throw's points at the row's end (right of its cells; under the bottom row's).
 */
function layoutLadder(throws: LadderGroup[][]) {
  const dice: { v: number; i: number; old: boolean; row: number; col: number }[] = [];
  const marks: { row: number; from: number; to: number; bad: boolean; old: boolean }[] = [];
  const sums: { row: number; label: string; bad: boolean; old: boolean }[] = [];
  throws.slice(0, LADDER_ROWS.length).forEach((groups, row) => {
    let col = 0, sum = 0, bad = false;
    for (const gr of groups) {
      const from = col;
      for (const d of gr.dice) if (col < LADDER_ROWS.length - row) dice.push({ ...d, old: gr.old, row, col: col++ });
      if (col > from) marks.push({ row, from, to: col - 1, bad: gr.points === null, old: gr.old });
      if (gr.points === null) bad = true; else sum += gr.points;
    }
    if (groups.length) sums.push({ row, label: bad ? "✕" : `+${full(sum)}`, bad, old: groups.every((g) => g.old) });
  });
  return { dice, marks, sums };
}
/** where the dice land: the open chalk field above the ladder */
const FIELD_SLOTS = [[250, 470], [356, 470], [250, 566], [356, 566], [250, 662], [356, 662], [462, 662]] as const;
/** the cup lies in the field's top right corner, its mouth to the dice */
const CUP = { x: 520, y: 545 };
function landing(seed: number, i: number) {
  const r = (k: number) => {
    const v = Math.sin(seed * 9301 + i * 49297 + k * 233) * 10000;
    return v - Math.floor(v);
  };
  // every die takes its own slot of the field (the slots shuffled by the roll), nudged a little inside it
  const order = FIELD_SLOTS.map((_, k) => k).sort((p, q) => Math.sin(seed * 131 + p * 17) - Math.sin(seed * 131 + q * 17));
  const [sx, sy] = FIELD_SLOTS[order[i % FIELD_SLOTS.length]];
  return { x: sx + r(1) * 30, y: sy + r(2) * 26, rot: Math.round(r(3) * 44 - 22), spin: (r(4) > 0.5 ? 1 : -1) * (360 + Math.round(r(5) * 360)) };
}

/**
 * Now and then a small cockroach dashes along the top edge of the board's frame, either way: runs, stops for a moment
 * (legs still), runs on. Feet line and size in room pixels; the stop is between ROACH_STOP of the run.
 */
const ROACH_LANES = { frame: { feet: 323, w: 50, dur: 3 } } as const;
const ROACH_STOP = [0.4, 0.62] as const;
type RoachRun = { key: number; lane: keyof typeof ROACH_LANES; dir: "left" | "right" };
function useRoach() {
  const [run, setRun] = useState<RoachRun | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const next = (first: boolean) => {
      t = setTimeout(() => {
        setRun({ key: Date.now(), lane: "frame", dir: Math.random() < 0.5 ? "left" : "right" });
        next(false);
        // at night (Moscow time) the roaches come out more often
      }, (first ? 3 : yardTime(Date.now()) === "night" ? 5 + Math.random() * 7 : 9 + Math.random() * 14) * 1000);
    };
    next(true);
    return () => clearTimeout(t);
  }, []);
  return { run, done: () => setRun(null) };
}
function RoachRunner({ run, onDone }: { run: RoachRun; onDone: () => void }) {
  const { act } = useGame();
  const l = ROACH_LANES[run.lane];
  const h = (l.w * 480) / 660;
  // the legs stop while it stands (the run itself holds still in the CSS keyframes over the same share)
  const [still, setStill] = useState(false);
  // a tap squashes it: it stays flat where it was hit, what it paid floats up, then it is gone
  const [dead, setDead] = useState<{ text: ReactNode } | null>(null);
  useEffect(() => {
    const a = setTimeout(() => setStill(true), ROACH_STOP[0] * l.dur * 1000);
    const b = setTimeout(() => setStill(false), ROACH_STOP[1] * l.dur * 1000);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [l.dur]);
  const squash = async () => {
    if (dead) return;
    setDead({ text: null });
    haptic.ok();
    sfx("splat");
    const r = await act<{ reward: { currencies?: Partial<Record<string, number>>; items?: { id: string; qty: number }[] } | null }>("roach_squash", {});
    const pap = r?.reward?.currencies?.PAP;
    const chip = r?.reward?.items?.some((i) => i.id === POKER_CHIP);
    setDead({ text: r?.reward ? <>+{pap ?? 0} <Icon name="PAP" size={16} />{chip ? " +фишка" : ""}</> : "" });
    if (chip) sfx("chips");
    setTimeout(onDone, 1400);
  };
  return (
    <button type="button" key={run.key} className={`zb-roach ${run.dir} ${still || dead ? "still" : ""} ${dead ? "dead" : ""}`} aria-label="Прихлопнуть таракана"
      onPointerDown={(e) => { e.preventDefault(); void squash(); }}
      onAnimationEnd={(e) => { if (e.target === e.currentTarget && !dead) onDone(); }}
      style={{ top: `${((l.feet - (h * 455) / 480) / ZH) * 100}%`, width: `${(l.w / ZW) * 100}%`, ["--dur" as string]: `${l.dur}s` }}>
      <Roach />
      {dead?.text && <b className="zb-roach-got num">{dead.text}</b>}
    </button>
  );
}

interface Rival { id: number; name: string; photo: string | null; xp: number; online: boolean }

/** [+] in the duels: find a player (who is in the game now, my clan, my last rivals — or by name) and the stake */
function DuelPicker({ onClose }: { onClose: () => void }) {
  const { state, act, busy } = useGame();
  const [q, setQ] = useState("");
  const [list, setList] = useState<Rival[] | null>(null);
  const [who, setWho] = useState<Rival | null>(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api.get<{ players: Rival[] }>(`/api/duel-rivals?q=${encodeURIComponent(q.trim())}`).then((r) => { if (alive) setList(r.players); }).catch(() => { if (alive) setList([]); });
    }, q ? 350 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  const usd = state?.wallet.RUB ?? 0; // duels are played for roubles
  const busyWith = new Set((state?.duels ?? []).filter((d) => d.status === "open" || d.status === "playing").map((d) => d.rival.id));
  const call = async (stake: number) => {
    if (!who) return;
    const r = await act("duel_create", { to: who.id, stake }, `Вызов отправлен: ${who.name}, ставка ${stake} ₽`);
    if (r) { haptic.ok(); onClose(); }
  };
  return (
    <Modal title="Вызов на дуэль" onClose={onClose} maxWidth={420}>
      <div className="dp">
        <div className="dp-rules">{DUEL_ROUNDS} попыток у каждого · у кого больше очков — забирает банк (−{Math.round(DUEL_FEE * 100)}%) · ничья — ставки назад</div>
        {!who ? (
          <>
            <input className="dp-search" placeholder="Ник игрока" value={q} onChange={(e) => setQ(e.target.value)} maxLength={32} />
            {!q && <span className="tiny muted">В игре сейчас, твой клан и прошлые соперники</span>}
            <div className="dp-list">
              {list === null ? <span className="tiny muted center">Ищем…</span>
                : !list.length ? <span className="tiny muted center">{q ? "Никого не нашли" : "Сейчас никого — найди по нику"}</span>
                : list.map((p) => {
                  const taken = busyWith.has(p.id);
                  return (
                    <button key={p.id} type="button" className="dp-row" disabled={taken} onClick={() => { haptic.tap(); setWho(p); }}>
                      <span className="dp-ava"><Avatar name={p.name} photo={p.photo} size={34} />{p.online && <i className="dp-on" aria-label="в игре" />}</span>
                      <b className="ellipsis grow">{p.name}</b>
                      <small>{taken ? "уже дуэль" : p.online ? "в игре" : "напишем в Telegram"}</small>
                    </button>
                  );
                })}
            </div>
          </>
        ) : (
          <>
            <div className="dp-who">
              <Avatar name={who.name} photo={who.photo} size={48} />
              <span className="grow col" style={{ minWidth: 0 }}>
                <b className="ellipsis">{who.name}</b>
                <small className="muted">{who.online ? "сейчас в игре" : "не в сети — получит уведомление в Telegram"}</small>
              </span>
              <button className="btn gold sm" onClick={() => setWho(null)}>Другой</button>
            </div>
            <span className="tiny muted">Ставка (спишется сейчас, вернётся при отказе):</span>
            <div className="dp-stakes">
              {DUEL_STAKES.map((st) => (
                <button key={st} className="btn gold" disabled={busy === "duel_create" || usd < st} onClick={() => call(st)}>
                  {st} <Icon name="RUB" size={15} />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** the end of a duel: who won, and both players' points attempt by attempt */
function DuelResult({ d, onClose }: { d: DuelView; onClose: () => void }) {
  const { state } = useGame();
  const done = d.status === "done";
  const head = !done ? "Ждём соперника" : d.won === true ? "Победа!" : d.won === false ? "Поражение" : "Ничья";
  const cls = !done ? "wait" : d.won === true ? "win" : d.won === false ? "lose" : "draw";
  const me = state?.player;
  const myTotal = d.myPoints ?? d.myRounds.reduce((a, b) => a + b, 0);
  const rivalTotal = d.rivalPoints ?? 0;
  useEffect(() => {
    if (!done) return;
    if (d.won === true) { haptic.big(); sfx("victory"); } else if (d.won === false) { haptic.err(); sfx("error"); }
  }, [done, d.won]);
  return (
    <Modal title="Дуэль в зонк" onClose={onClose} maxWidth={420}>
      <div className={`dr ${cls}`}>
        <b className="dr-head display">{head}</b>
        <div className="dr-vs">
          <span className="dr-side"><Avatar name={me?.name ?? "Я"} photo={me?.photo ?? null} size={44} /><i className="ellipsis">Ты</i></span>
          <b className="dr-score num">{full(myTotal)} : {d.rivalPoints === null && !d.rivalRounds.length ? "—" : full(rivalTotal)}</b>
          <span className="dr-side"><Avatar name={d.rival.name} photo={d.rival.photo} size={44} /><i className="ellipsis">{d.rival.name}</i></span>
        </div>
        <div className="dr-table">
          <span className="dr-th">Попытка</span><span className="dr-th">Ты</span><span className="dr-th ellipsis">{d.rival.name}</span>
          {Array.from({ length: DUEL_ROUNDS }, (_, i) => {
            const a = d.myRounds[i], b = d.rivalRounds[i];
            return [
              <span key={`n${i}`} className="dr-n num">{i + 1}</span>,
              <span key={`a${i}`} className={`num ${a === undefined ? "none" : a === 0 ? "zonk" : a > (b ?? -1) ? "best" : ""}`}>{a === undefined ? "—" : a === 0 ? "зонк" : full(a)}</span>,
              <span key={`b${i}`} className={`num ${b === undefined ? "none" : b === 0 ? "zonk" : b > (a ?? -1) ? "best" : ""}`}>{b === undefined ? "—" : b === 0 ? "зонк" : full(b)}</span>,
            ];
          })}
          <span className="dr-tot">Итого</span><b className="num dr-tot">{full(myTotal)}</b><b className="num dr-tot">{d.rivalPoints === null && !d.rivalRounds.length ? "—" : full(rivalTotal)}</b>
        </div>
        <div className="dr-money">
          {!done ? (d.rivalPlaying ? `${d.rival.name} ещё играет: попытка ${Math.min(d.rivalRounds.length + 1, DUEL_ROUNDS)}/${DUEL_ROUNDS}` : d.rivalRounds.length ? "Соперник доигрывает" : `${d.rival.name} ещё не начинал — пришлём итог, когда сыграет`)
            : d.won === true ? <>Банк твой: +{d.pot} <Icon name="RUB" size={15} /></>
            : d.won === false ? <>Ставка ушла: −{d.stake} <Icon name="RUB" size={15} /></>
            : "Ставки вернулись обоим"}
        </div>
        <button className="btn gold block" onClick={onClose}>Ок</button>
      </div>
    </Modal>
  );
}

const SEEN_KEY = "xc-duels-seen";
function seenDuels(): number[] {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"); } catch { return []; }
}
function markSeen(id: number) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([id, ...seenDuels().filter((x) => x !== id)].slice(0, 40))); } catch { /* storage blocked */ }
}

/** «4:12» till a call goes away */
function clockLeft(at: number) {
  const s = Math.max(0, Math.round((at - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** «Дуэли» over the level menu: who I played, who won; a dot when a call waits or a duel is mine to play */
function DuelsButton({ onPlay, onShow }: { onPlay: (id: number) => void; onShow: (id: number) => void }) {
  const { state } = useGame();
  const [open, setOpen] = useState(false);
  const waits = (state?.duels ?? []).filter((d) => (d.status === "open" && !d.mine) || (d.status === "playing" && d.myPoints === null)).length;
  return (
    <>
      <button type="button" className="zb-duels-btn" onClick={() => { haptic.tap(); setOpen(true); }} aria-label="Дуэли">
        ⚔ Дуэли{waits > 0 && <i className="num">{waits}</i>}
      </button>
      {open && (
        <Modal title="Дуэли" onClose={() => setOpen(false)}>
          <DuelsList onPlay={(id) => { setOpen(false); onPlay(id); }} onShow={(id) => { setOpen(false); onShow(id); }} />
        </Modal>
      )}
    </>
  );
}

/** zonk duels (in the «Дуэли» window): [+] to call someone, calls to me (yes / no), my calls, duels to play, results */
function DuelsList({ onPlay, onShow }: { onPlay: (id: number) => void; onShow: (id: number) => void }) {
  const { state, act, busy } = useGame();
  useNow();
  const [pick, setPick] = useState(false);
  const list = (state?.duels ?? []).filter((d) => d.status === "open" || d.status === "playing" || d.status === "done");
  return (
    <div className="zb-duels">
      <div className="zb-duels-top">
        <b className="zb-duels-h">Дуэли</b>
        <button type="button" className="zb-duel-add" onClick={() => { haptic.tap(); setPick(true); }} aria-label="Вызвать на дуэль">+<small>вызвать</small></button>
      </div>
      {!list.length && <small className="zb-duels-none">Вызови игрока: {DUEL_ROUNDS} попыток у каждого, банк — тому, у кого больше</small>}
      {list.slice(0, 4).map((d) => {
        const vs = <span className="zb-duel-vs"><Avatar name={d.rival.name} photo={d.rival.photo} size={20} /><i className="ellipsis">{d.rival.name}</i></span>;
        const stake = <span className="zb-duel-stake num">{d.stake} <Icon name="RUB" size={12} /></span>;
        let tail: ReactNode = null;
        if (d.status === "open" && !d.mine) {
          tail = <span className="zb-duel-acts">
            {d.expiresAt && <small>{clockLeft(d.expiresAt)}</small>}
            <button className="zb-duel-btn ok" disabled={!!busy} onClick={() => act("duel_answer", { id: d.id, answer: "accept" }, "Вызов принят — играй свою партию")}>Принять</button>
            <button className="zb-duel-btn" disabled={!!busy} onClick={() => act("duel_answer", { id: d.id, answer: "decline" }, "Вызов отклонён")}>✕</button>
          </span>;
        } else if (d.status === "open") {
          tail = <span className="zb-duel-acts"><small>ждём{d.expiresAt ? ` · ${clockLeft(d.expiresAt)}` : ""}</small><button className="zb-duel-btn" disabled={!!busy} onClick={() => act("duel_answer", { id: d.id, answer: "cancel" }, "Вызов отменён, ставка вернулась")}>✕</button></span>;
        } else if (d.status === "playing") {
          tail = d.myPoints !== null ? <button className="zb-duel-btn" onClick={() => onShow(d.id)}>{full(d.myPoints)} : {d.rivalPoints === null ? "—" : full(d.rivalPoints)}</button>
            : d.started ? <small>доиграй партию</small>
            : <button className="zb-duel-btn ok" disabled={!!busy} onClick={() => onPlay(d.id)}>Играть</button>;
        } else {
          tail = <button className={`zb-duel-btn res ${d.won === true ? "win" : d.won === false ? "lose" : ""}`} onClick={() => onShow(d.id)}>{full(d.myPoints ?? 0)}:{full(d.rivalPoints ?? 0)} · {d.won === true ? `+${d.pot}` : d.won === false ? "проигрыш" : "ничья"}</button>;
        }
        return <div key={d.id} className={`zb-duel ${d.status}`}>{vs}{stake}{tail}</div>;
      })}
      {pick && <DuelPicker onClose={() => setPick(false)} />}
    </div>
  );
}

/** the zonk's holdall: its bags (ZONK_BAGS) one by one, ‹ › or a swipe; each for its matches — authority, papirosы,
 *  нычки and ZONK_BAG_TATTOO_CHANCE of a piece of its set (the set all got — papirosы and teeth on top) */
function ZonkBags({ onClose }: { onClose: () => void }) {
  const { state, act, busy } = useGame();
  const [i, setI] = useState(0);
  const [got, setGot] = useState<{ reward: Granted; tattoo: string | null } | null>(null);
  const [shake, setShake] = useState(0);
  const [turn, setTurn] = useState<{ n: number; dir: 1 | -1; from: number } | null>(null);
  const [drag, setDrag] = useState(0);
  const touch = useRef<number | null>(null);
  const b = ZONK_BAGS[i];
  const set = TATTOO_SETS.find((x) => x.id === b.set);
  const own = new Set((state?.inventory ?? []).filter((x) => x.qty > 0).map((x) => x.id));
  const mine = set ? set.pieces.filter((p) => own.has(p.id)).length : 0;
  const matches = (state?.inventory ?? []).find((x) => x.id === ZONK_MATCHES)?.qty ?? 0;
  const go = (d: 1 | -1) => {
    setTurn((t) => ({ n: (t?.n ?? 0) + 1, dir: d, from: i }));
    setI((v) => (v + d + ZONK_BAGS.length) % ZONK_BAGS.length);
    setGot(null);
    haptic.tap();
  };
  useEffect(() => {
    if (!turn) return;
    const t = window.setTimeout(() => setTurn((x) => (x && x.n === turn.n ? { ...x, from: -1 } : x)), 380);
    return () => clearTimeout(t);
  }, [turn]);
  const pic = (k: number, extra = "") => (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={`fo-bags-pic zbags-pic ${extra}`} src={ZONK_BAGS[k].img} alt="" draggable={false} />
  );
  const open = async () => {
    if (matches < b.price) return;
    setGot(null);
    haptic.tap();
    setShake((v) => v + 1);
    const r = await act<{ tattoo: string | null; reward: Granted }>("zonk_bag", { bag: b.id });
    if (!r) return;
    setGot(r);
    // the «win» sound only for a tattoo piece
    if (r.tattoo) { haptic.big(); sfx("win"); } else { haptic.ok(); sfx("reward"); }
  };
  return (
    <div className="fo-bags zbags-full" role="dialog" aria-label="Сумка"
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; setDrag(0); }}
      onTouchMove={(e) => { if (touch.current != null) setDrag(e.touches[0].clientX - touch.current); }}
      onTouchEnd={(e) => { const x0 = touch.current; touch.current = null; setDrag(0); if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}>
      <div className="fo-bags-head">
        <span className="fo-chip"><ItemArt id={ZONK_MATCHES} size={20} /><b className="num">{full(matches)}</b></span>
        <b>{b.name}</b>
        <button type="button" className="zbags-x" onClick={onClose} aria-label="Закрыть">×</button>
      </div>
      <div className="fo-bags-dots">{ZONK_BAGS.map((x, k) => <i key={x.id} className={k === i ? "on" : ""} />)}</div>
      <div className="fo-bags-stage">
        <button type="button" className="fo-bags-arrow" onClick={() => go(-1)} aria-label="Предыдущий">‹</button>
        {turn && turn.from >= 0 && (
          <div key={`out-${turn.n}`} className={`fo-bags-bag fo-bags-out-bag ${turn.dir > 0 ? "out-l" : "out-r"}`} aria-hidden="true">{pic(turn.from)}</div>
        )}
        <div key={`in-${turn?.n ?? 0}`} className={`fo-bags-bag ${turn ? (turn.dir > 0 ? "in-r" : "in-l") : ""} ${drag ? "drag" : ""}`}
          style={drag ? { transform: `translateX(${drag}px) rotate(${drag / 40}deg)` } : undefined}>
          <span key={`${b.id}-${shake}`} className="fo-bags-pic-wrap">{pic(i, shake ? "shake" : "")}</span>
          {!got && (
            <div className="fo-bags-can" aria-label="Что может выпасть">
              <span title="Авторитет"><Icon name="xp" size={26} /></span>
              <span title="Папиросы"><Icon name="PAP" size={26} /></span>
              <span title="Нычки"><Icon name="nychki" size={26} /></span>
              {set && (
                <span className="tat" title={`Наколка сета «${set.name}» — ${Math.round(ZONK_BAG_TATTOO_CHANCE * 100)}%`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/assets/fortune/tattoo-icon.webp?v=2" alt="" />
                  <b className="tat-of num">{mine}/{set.pieces.length}</b>
                </span>
              )}
            </div>
          )}
        </div>
        <button type="button" className="fo-bags-arrow" onClick={() => go(1)} aria-label="Следующий">›</button>
      </div>
      <button type="button" className={`fo-bags-out ${got ? "on" : ""}`} onClick={() => setGot(null)} disabled={!got} aria-label="Убрать награду">
        {got && (
          <>
            <RewardChips r={{ ...got.reward, items: got.reward.items?.filter((x) => x.id !== got.tattoo) }} size={40} />
            {got.tattoo && (
              <span className="fo-paper">
                <ItemArt id={got.tattoo} size={64} />
                <span>Наколка!</span>
              </span>
            )}
          </>
        )}
      </button>
      <div className="fo-bags-foot">
        <button type="button" className="btn gold rb-open" disabled={busy === "zonk_bag" || matches < b.price} onClick={() => void open()}>
          {got ? "Ещё раз" : "Открыть"} · <ItemArt id={ZONK_MATCHES} size={22} /> {full(b.price)}
        </button>
      </div>
    </div>
  );
}

export function ZonkWindow({ onClose }: { onClose: () => void }) {
  const roach = useRoach();
  const { state, act, busy } = useGame();
  const info = state?.games?.zonk;
  const active = info?.active ?? null;
  const [last, setLast] = useState<GameView | null>(null);
  // the zonk's bags on the table under the board: tattoo sets for matches
  const [bag, setBag] = useState<string | null>(null);
  const g = active ?? last;
  // the duel result window: opens when my duel game ends and when a duel I played has finished since I looked
  const [showDuel, setShowDuel] = useState<number | null>(null);
  const duelOpen = showDuel !== null ? (state?.duels ?? []).find((d) => d.id === showDuel) ?? null : null;
  useEffect(() => {
    if (showDuel !== null) return;
    const seen = seenDuels();
    const fresh = (state?.duels ?? []).find((d) => d.status === "done" && d.started && !seen.includes(d.id));
    if (fresh) setShowDuel(fresh.id);
  }, [state?.duels, showDuel]);
  const closeDuel = () => {
    const d = duelOpen;
    if (d && d.status === "done") markSeen(d.id);
    setShowDuel(null);
  };
  const duelNow = g?.duel ? (state?.duels ?? []).find((d) => d.id === g.duel) ?? null : null;
  const roll = g?.roll ?? [];
  // the picked dice belong to one roll: a new roll starts with nothing picked — in the same render, so a stale index
  // never points past the new roll
  const rollKey = `${g?.id}:${g?.status}:${g?.round}:${g?.history?.length ?? 0}:${roll.join(",")}`;
  const [sel, setSel] = useState<{ key: string; idx: number[] }>({ key: "", idx: [] });
  const pick = sel.key === rollKey ? sel.idx.filter((i) => i < roll.length) : [];
  const setPick = (f: number[] | ((p: number[]) => number[])) => setSel((s0) => {
    const cur = s0.key === rollKey ? s0.idx : [];
    return { key: rollKey, idx: typeof f === "function" ? f(cur) : f };
  });
  const picked = pick.map((i) => roll[i]);
  const pts = picked.length ? zonkScore(picked) : null;
  const playing = g?.status === "active";
  const seed = (g?.id ?? 1) * 13 + (g?.history?.length ?? 0) * 7 + (g?.round ?? 1) * 31;
  // the cup shakes and pours every time a new roll comes
  const [throwing, setThrowing] = useState(0);
  // the cup rattles, then the dice knock on the board
  useEffect(() => {
    if (!throwing) return;
    sfx("shake");
    const t = setTimeout(() => sfx("dice"), 320);
    return () => clearTimeout(t);
  }, [throwing]);
  /*
   * A roll without points: the dice first fall on the board as they came (the kept ones stay in the ladder), and only
   * then «Зонк! −N» jumps out; after that the next attempt is thrown. The server has already moved on — this is the replay.
   */
  const [show, setShow] = useState<{ key: number; roll: number[]; points: number; history: { kept: number[]; points: number }[] } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const run = async (type: string, body: Record<string, unknown>) => {
    haptic.tap();
    sfx("tap");
    const before = type === "zonk_move" && body.then === "roll" ? [...(g?.history ?? []), ...(picked.length && pts !== null ? [{ kept: picked, points: pts }] : [])] : [];
    const scoresBefore = type === "game_start" || type === "duel_play" ? 0 : scores.length;
    const r = await act<GameView>(type, body);
    if (!r) return;
    setLast(r);
    // the hints switch changes nothing on the table: no new throw
    if (type === "zonk_hints") return;
    if (r.ask && !g?.ask) { haptic.ok(); sfx("reward"); }
    const done = () => {
      if (r.status === "done" && r.duel) { setShowDuel(r.duel); return; }
      if (r.status === "done") { if (r.result?.won) { haptic.ok(); sfx("victory"); } else { haptic.err(); sfx("error"); } }
    };
    const zonk = r.last?.zonk && r.last.roll && (r.scores?.length ?? 0) > scoresBefore && type !== "zonk_give_up" ? r.last : null;
    if (zonk) {
      setShow({ key: Date.now() % 100000, roll: zonk.roll!, points: zonk.points, history: before });
      setThrowing((t) => t + 1);
      timers.current.push(setTimeout(() => { haptic.err(); sfx("zonk"); }, 1250));
      timers.current.push(setTimeout(() => {
        setShow(null);
        if (r.status === "active") setThrowing((t) => t + 1);
        done();
      }, 2900));
      return;
    }
    if (r.status === "active") setThrowing((t) => t + 1);
    done();
  };
  const toggle = (i: number) => { haptic.tap(); sfx("tap"); setPick((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i])); };
  const bankMin = info?.bankMin ?? ZONK_BANK_MIN;
  const turn = (g?.turn ?? 0) + (pts ?? 0);
  const nRoll = counts(playing ? roll : []);
  const nPick = counts(picked);
  // hints (the scoring dice and combinations light up) only when switched on for this game — they cost 2 ₽ once a game
  const hintsOn = playing && !!g?.hints;
  const hints = hintsOn ? new Set(bestPick(roll)) : new Set<number>();
  // the ladder: earlier throws of this attempt (fixed) and the dice picked now (a tap puts one back), with their points
  // by the rules all six dice scored ("hot dice") are thrown again: the ladder shows the throws of the current six only,
  // the sixes played before are one chalk line above it (how many and their points)
  const hist = show ? show.history : playing ? g?.history ?? [] : [];
  let setStart = 0, used = 0, past = 0, pastSets = 0;
  hist.forEach((h, k) => {
    used += h.kept.length;
    if (used >= ZONK_DICE) { past += hist.slice(setStart, k + 1).reduce((t, x) => t + (x.points ?? 0), 0); pastSets++; used = 0; setStart = k + 1; }
  });
  const ladder = layoutLadder([
    ...hist.slice(setStart).map((h) => zonkGroups(h.kept).map((gr) => ({ dice: gr.dice.map((v) => ({ v, i: -1 })), points: gr.points, old: true }))),
    ...(show || !playing ? [] : (() => {
      const free = [...pick];
      return [zonkGroups(picked).map((gr) => ({
        dice: gr.dice.map((v) => { const k = free.findIndex((i) => roll[i] === v); const i = free[k]; free.splice(k, 1); return { v, i }; }),
        points: gr.points, old: false,
      }))];
    })()),
  ]);
  // all six dice played: «Дополнительный бросок» jumps out, the ladder is wiped and the six are thrown again
  const [extra, setExtra] = useState(0);
  const extraKey = playing ? `${g?.id}:${g?.round}:${pastSets}` : "";
  const prevExtra = useRef(extraKey);
  const autoAt = useRef(0);
  useEffect(() => {
    const was = prevExtra.current;
    prevExtra.current = extraKey;
    if (Date.now() - autoAt.current < 4000) return; // shown already, when the last die was picked
    if (extraKey && was && was !== extraKey && was.split(":").slice(0, 2).join(":") === extraKey.split(":").slice(0, 2).join(":") && pastSets > 0) {
      setExtra(Date.now() % 100000);
      haptic.ok();
      sfx("reward");
    }
  }, [extraKey, pastSets]);
  const onBoard = playing || !!show;
  const fieldRoll = show ? show.roll : playing ? roll : [];
  const fieldSeed = show ? show.key : seed;
  const rounds = g?.rounds ?? ZONK_ROUNDS;
  // while a zonk replays, its attempt is not written on the board yet
  const scores = (g?.scores ?? []).slice(0, show ? -1 : undefined);
  const total = playing ? g?.total ?? 0 : g?.result?.points ?? g?.total ?? 0;
  const target = g?.target ?? 0;
  const left = (() => { const l = (g?.left ?? 6) - pick.length; return l <= 0 ? 6 : l; })();
  const canBank = playing && !show && pts !== null && turn >= bankMin;
  // every die of the throw is in the ladder and every one scores: no button to press — «Дополнительный бросок» at once,
  // and the six are thrown again
  const allIn = playing && !show && !g?.ask && roll.length > 0 && pick.length === roll.length && pts !== null;
  useEffect(() => {
    if (!allIn) return;
    const t = setTimeout(() => {
      autoAt.current = Date.now();
      setExtra(Date.now() % 100000);
      haptic.ok();
      sfx("reward");
      void run("zonk_move", { pick, then: "roll" });
    }, 450);
    return () => clearTimeout(t);
  }, [allIn, rollKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const lvl = info ? Math.max(0, Math.min(100, ((info.xp - info.from) / Math.max(1, info.to - info.from)) * 100)) : 0;
  const hint = !hintsOn || show || g?.ask ? null
    : pick.length === 0 ? "Нажми на очковые кости"
    : pts === null ? "Есть кости без очков — верни их"
    : turn < bankMin ? `Сохранить можно от ${bankMin}`
    : null;
  const rec = info?.record ?? null;
  return (
    <Modal onClose={onClose} full>
      <div className="gstage bleed">
        {/* the picture is the whole window: no title line, just [?] in the corner opposite [×] */}
        <div className="zb-help"><ZonkHelp /></div>
        <div className="zb" style={{ ["--throw" as string]: throwing }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="zb-bg" src="/assets/yard/zonk-room.webp" alt="" draggable={false} />
          {/* the lamp over the sign is alive: its light breathes, dims and flickers, the room darkens with it */}
          <span className="zb-dark" aria-hidden="true" />
          <span className="zb-lamp" aria-hidden="true" />
          <span className="zb-bulb" aria-hidden="true" style={{ left: zx(395), top: zy(8), width: zx(60), height: zy(40) }} />
          {roach.run && <RoachRunner key={roach.run.key} run={roach.run} onDone={roach.done} />}

          {/* the paper at the top left: the best game of the day */}
          <div className="zb-rec" style={{ left: zx(30), top: zy(350), width: zx(162), height: zy(100) }}>
            <b className="zb-rec-h">{rec?.day === "yesterday" ? "Рекорд вчера" : "Рекорд дня"}</b>
            {rec ? (
              <span className="zb-rec-who">
                <Avatar name={rec.name} photo={rec.photo} size={26} />
                <span className="zb-rec-name">
                  <i className="ellipsis">{rec.name}</i>
                  <b className="num">{full(rec.points)}</b>
                </span>
              </span>
            ) : <span className="zb-rec-none">пока никого</span>}
          </div>

          {/* the left board: every attempt's points in chalk over its line; the arrow points at the attempt now */}
          {ZK_LINES.slice(0, rounds).map((y, i) => {
            const sc = scores[i];
            return (
              <span key={i} className={`zb-rd ${sc ? (sc.zonk ? "zonk" : "ok") : ""}`} style={{ left: zx(46), width: zx(132), top: zy(y - 56), height: zy(54) }}>
                <i>{i + 1}</i>
                <b className="num">{sc ? (sc.zonk ? "Зонк" : full(sc.points)) : ""}</b>
              </span>
            );
          })}
          {onBoard && scores.length < rounds && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={scores.length} className="zb-arrow" src="/assets/yard/zonk-arrow.webp" alt="" draggable={false}
              style={{ left: zx(176), top: zy(ZK_LINES[scores.length] - 50), width: zx(64) }} />
          )}
          <button className="zb-btn red" style={{ left: zx(39), top: zy(1369), width: zx(145), height: zy(76) }} disabled={!playing || !!show || busy === "zonk_give_up"}
            onClick={() => run("zonk_give_up", {})}>Сдаться</button>

          {/* the chalk head of the big board: the level, the score against the target, this attempt */}
          <div className="zb-head" style={{ left: zx(244), top: zy(368), width: zx(360) }}>
            {g ? (
              <>
                <span>{g.duel ? "Дуэль" : <>Уровень <b className="num">{g.level ?? 1}</b></>} · попытка <b className="num">{Math.min(scores.length + (onBoard ? 1 : 0), rounds)}/{rounds}</b></span>
                <span className="zb-score"><b className="num">{full(total)}</b>{!g.duel && total < target && <small className="num">/{full(target)}</small>}{!g.duel && total >= target && <small className="zb-got">цель ✓</small>}</span>
                {duelNow && (
                  <span className="zb-rival">
                    <Avatar name={duelNow.rival.name} photo={duelNow.rival.photo} size={18} />
                    <i className="ellipsis">{duelNow.rival.name}</i>
                    <b className="num">{duelNow.rivalPoints === null ? "—" : full(duelNow.rivalPoints)}</b>
                    <small className="num">{duelNow.rivalDone ? "сыграл" : duelNow.rivalRounds.length ? `${duelNow.rivalRounds.length}/${DUEL_ROUNDS}` : "ещё не играл"}</small>
                  </span>
                )}
              </>
            ) : <span className="zb-head-menu">Выбери уровень<DuelsButton onPlay={(id) => run("duel_play", { id })} onShow={setShowDuel} /></span>}
          </div>

          {/* the thrown dice in the open field; a tap sends a die to the ladder */}
          {fieldRoll.map((v, i) => {
            if (!show && pick.includes(i)) return null;
            const l = landing(fieldSeed, i);
            return (
              <button key={`${fieldSeed}-${throwing}-${i}`} className={`zb-die ${!show && hints.has(i) ? "hint" : ""} ${show ? "dead" : ""}`} disabled={!!show}
                onClick={() => toggle(i)} aria-label={`кость ${v}`}
                style={{ left: zx(l.x), top: zy(l.y), ["--rot" as string]: `${l.rot}deg`, ["--spin" as string]: `${l.spin}deg`,
                  ["--fx" as string]: `${((CUP.x - 20 - l.x) / ZW) * 100}cqw`, ["--fy" as string]: `${((CUP.y - l.y) / ZW) * 100}cqw`, ["--d" as string]: `${0.28 + i * 0.05}s` }}>
                <DieFace v={v} />
              </button>
            );
          })}
          <span key={`cup-${throwing}`} className={`zb-cup ${throwing ? "pour" : ""}`} style={{ left: zx(CUP.x - 30), top: zy(CUP.y - 60), width: zx(92) }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/yard/zonk-cup.webp" alt="" draggable={false} />
          </span>

          {/* the chalk ladder: the dice kept this attempt (earlier throws fixed, the ones picked now go back on a tap) */}
          {ladder.dice.map((d, k) => {
            const c = ladderCell(d.row, d.col);
            const style = { left: zx(c.x + 7), top: zy(c.y + 9), width: zx(59), height: zy(59) };
            return d.i < 0
              ? <span key={`k${k}`} className="zb-kept old" style={style}><DieFace v={d.v} /></span>
              : <button key={`p${d.i}`} className="zb-kept" style={style} onClick={() => toggle(d.i)} aria-label={`вернуть ${d.v}`}><DieFace v={d.v} /></button>;
          })}
          {pastSets > 0 && playing && !show && (
            <span className="zb-hot num" style={{ left: zx(336), top: zy(LADDER_ROWS[0] + 6), width: zx(255), height: zy(64) }}>
              доп. бросок{pastSets > 1 ? ` ×${pastSets}` : ""} · сыграно +{full(past)}
            </span>
          )}
          {extra > 0 && playing && !show && (
            <div key={`x${extra}`} className="zb-flash extra" style={{ left: zx(236), top: zy(560), width: zx(400) }}>Дополнительный бросок</div>
          )}
          {/* a thin chalk bracket under each combination of a throw */}
          {ladder.marks.map((m, k) => {
            const a = ladderCell(m.row, m.from), b = ladderCell(m.row, m.to);
            return (
              <span key={`m${k}-${m.row}-${m.from}`} className={`zb-br thin ${m.bad ? "bad" : ""} ${m.old ? "old" : ""}`} style={{ left: zx(a.x + 8), width: zx(b.x + CELL.w - 8 - (a.x + 8)), top: zy(a.y + CELL.h + 1), height: zy(10) }}>
                <i />
              </span>
            );
          })}
          {/* each throw's points at its row's end */}
          {ladder.sums.map((m) => {
            const end = ladderCell(m.row, LADDER_ROWS.length - 1 - m.row);
            return (
              <span key={`s${m.row}`} className={`zb-sum num ${m.bad ? "bad" : ""} ${m.old ? "old" : ""}`} style={{ left: zx(end.x + CELL.w + 6), top: zy(end.y), width: zx(92), height: zy(CELL.h) }}>{m.label}</span>
            );
          })}
          {/* this attempt's points so far: what «Сохранить» would write down */}
          {playing && !show && turn > 0 && (
            <span key={turn} className={`zb-turn ${pts === null && pick.length ? "bad" : ""}`} style={{ left: zx(246), top: zy(1312), width: zx(372), height: zy(46) }}>+{full(turn)}</span>
          )}

          {/* the sheet on the right: the combinations; a row lights up when the roll has it, brighter when it is picked */}
          {/* the combinations written on the picture's paper: the dice of each and what it scores (four dice and more: the
              points over the dice); a row lights up when the roll has it (hints), green when it is picked */}
          <div className="zb-sheet2" style={{ left: zx(648), top: zy(418), width: zx(186), height: zy(630) }}>
            <b className="zb-sheet2-h">Фартовые<br />комбинации</b>
            {COMBOS.map((c) => {
              const can = hintsOn && c.test(nRoll, roll.length);
              const on = picked.length > 0 && c.test(nPick, picked.length);
              return (
                <div key={c.key} className={`zb-c2 ${c.dice.length > 3 ? "wide" : ""} ${can ? "can" : ""} ${on ? "on" : ""}`}>
                  <span className="zb-c2-dice">{c.dice.map((d, k) => <i key={k}><DieFace v={d} /></i>)}</span>
                  <b className="num">{c.label}</b>
                </div>
              );
            })}
          </div>

          {show ? (
            <div key={`z${show.key}`} className="zb-flash zonk late" style={{ left: zx(236), top: zy(560), width: zx(380) }}>
              {show.points ? `Зонк! −${full(show.points)}` : "Зонк!"}
            </div>
          ) : playing && g?.last && !g.last.zonk ? (
            <div key={`${g.round}-${scores.length}`} className="zb-flash" style={{ left: zx(236), top: zy(560), width: zx(380) }}>
              +{full(g.last.points)} записано
            </div>
          ) : null}
          {/* the hints switch: off at the start of every game; the first switch-on of a game costs 2 ₽ */}
          {playing && !show && (
            <button className={`zb-hints ${hintsOn ? "on" : ""}`} style={{ left: zx(246), top: zy(1372), width: zx(372), height: zy(66) }} disabled={busy === "zonk_hints"}
              onClick={() => run("zonk_hints", { on: !g?.hints })} aria-pressed={hintsOn}>
              <i className="zb-hints-sw" aria-hidden="true"><em /></i>
              <span className="zb-hints-t">{hint ?? "Подсказки"}{!g?.hintsPaid && <small className="num">2 ₽</small>}</span>
            </button>
          )}

          <button className="zb-btn grey" style={{ left: zx(630), top: zy(1308), width: zx(164), height: zy(61) }} disabled={!playing || !!show || busy === "zonk_move" || pts === null}
            onClick={() => run("zonk_move", { pick, then: "roll" })}>Бросить<small className="num">{left}</small></button>
          <button className={`zb-btn grey ${canBank ? "ready" : ""}`} style={{ left: zx(630), top: zy(1383), width: zx(164), height: zy(61) }} disabled={!canBank || busy === "zonk_move"}
            onClick={() => run("zonk_move", { pick, then: "bank" })}>Сохранить</button>

          {/* the holdall on the table under the board (the user 2026-11-29): the zonk's bags inside, for matches */}
          <button type="button" className="zb-hold" style={{ left: zx(300), top: zy(1395), width: zx(240), height: zy(235) }} onClick={() => { haptic.tap(); setBag("open"); }} aria-label="Сумка">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/zonk/holdall.webp" alt="" draggable={false} />
          </button>
          {bag && <ZonkBags onClose={() => setBag(null)} />}

          {/* the target reached: the prize is already paid — finish, or play on for the day record */}
          {playing && !show && g?.ask && (
            <div className="zb-ask" style={{ left: zx(236), top: zy(520), width: zx(562) }}>
              <b className="display">Цель набрана!</b>
              <span className="num zb-ask-pts">{full(total)} очков</span>
              <span className="zb-res-got">{g.prize?.reward && <RewardChips r={g.prize.reward} size={14} />}<em>+{g.prize?.xp ?? 0} опыта</em></span>
              <small>Закончишь — награда твоя. Продолжишь — она не вырастет, два зонка подряд отнимут {full(ZONK_CONT_PENALTY)} очков, а если к концу очков станет меньше цели — проиграл. Зато можно побить рекорд дня.</small>
              <span className="zb-ask-btns">
                <button className="zb-duel-btn" disabled={!!busy} onClick={() => run("zonk_choice", { go: "end" })}>Закончить</button>
                <button className="zb-duel-btn ok" disabled={!!busy} onClick={() => run("zonk_choice", { go: "continue" })}>Продолжить</button>
              </span>
            </div>
          )}

          {/* no game running: the levels to choose from (and how the last game ended) */}
          {!playing && !show && info && (
            <div className="zb-menu" style={{ left: zx(236), top: zy(440), width: zx(562), height: zy(850) }}>
              {/* the last game's result; ✕ puts it away — back to the menu with «Дуэли» on top */}
              {g?.status === "done" && g.result && (
                <div className="zb-res-wrap">
                  {g.duel ? (
                    <button type="button" className="zb-res" onClick={() => setShowDuel(g.duel!)}>
                      <b className="display">Дуэль сыграна</b>
                      <span className="num">{full(g.result.points ?? 0)} очков</span>
                      <span className="zb-res-got"><em>посмотреть итог</em></span>
                    </button>
                  ) : (
                    <div className={`zb-res ${g.result.won ? "win" : "lose"}`}>
                      <b className="display">{g.result.won ? "Пройдено!" : g.result.outcome === "gave_up" ? "Сдался" : "Не хватило"}</b>
                      <span className="num">{full(g.result.points ?? 0)} из {full(g.target ?? 0)}</span>
                      <span className="zb-res-got">{g.result.reward && <RewardChips r={g.result.reward} size={14} />}<em>+{g.result.xp ?? 0} опыта</em></span>
                    </div>
                  )}
                  <button type="button" className="zb-res-x" onClick={() => { haptic.tap(); setLast(null); }} aria-label="Закрыть итог" title="Закрыть">✕</button>
                </div>
              )}
              <div className="zb-xp" title={`${info.xp} опыта зонка`}>
                <span>Зонк <b className="num">{info.level}</b> ур.</span>
                <span className="zb-xp-bar"><i style={{ width: `${lvl}%` }} /></span>
                <small className="num">{info.xp - info.from}/{info.to - info.from}</small>
              </div>
              {info.levels.map((l) => {
                const free = l.level === 1 && info.freeLeft > 0;
                const cash = state?.wallet[l.entry.currency] ?? 0;
                const poor = !free && cash < l.entry.amount;
                return (
                  <button key={l.level} className={`zb-lvl ${poor ? "poor" : ""}`} disabled={poor || busy === "game_start"} onClick={() => run("game_start", { game: "zonk", level: l.level })}>
                    <b className="zb-lvl-n display">{l.level}</b>
                    <span className="zb-lvl-main">
                      <b className="num">{full(l.target)} очков</b>
                      <span className="zb-lvl-win">приз {(l.win.items ?? []).map((it) => <span key={it.id} className="row" style={{ gap: 3, display: "inline-flex" }} title={itemById(it.id)?.name}><ItemArt id={it.id} size={13} /><b className="num">{full(it.qty)}</b></span>)}{Object.entries(l.win.currencies ?? {}).map(([c, v]) => <Coin key={c} c={c as Currency} v={v ?? 0} size={13} />)} · +{l.winXp} опыта</span>
                    </span>
                    <span className="zb-lvl-pay">{free ? "бесплатно" : <>{l.entry.amount} <Icon name={l.entry.currency} size={15} /></>}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {duelOpen && <DuelResult d={duelOpen} onClose={closeDuel} />}
    </Modal>
  );
}

/* ---------------- poker ---------------- */
function PokerHelp() {
  return (
    <Help topic="poker" title="Покер">
      <p>Сразу сдаётся 5 карт. Собралась комбинация из таблицы под картами — получаешь награду, чем старше комбинация, тем больше.</p>
      <p>Каждый день {POKER_FREE} раздачи бесплатно, дальше раздача — {POKER_RULES.price.amount} слитка, до {POKER_RULES.perDay} раздач в сутки. «Фишка» (из кейса у барыги, чашек колеса удачи, заданий) оплачивает одну раздачу вместо денег. Стрит-флеш даёт «Связку ключей»: с ней на боссов нападают без пропусков (кроме Вадима и Боцмана).</p>
      <p>Каждая раздача даёт опыт покера (за старшие комбинации — больше). Уровень покера открывает шулерство (замены карт); всего уровней {POKER_MAX_LEVEL}. Стрит-флеш и роял-флеш, если ключи или Ворон уже есть, дают слитки.</p>
      <p>Шулерство: {POKER_CHEATS.slice().reverse().map((c) => `с ${c.level} уровня — ${c.swaps} ${c.swaps === 1 ? "замена" : c.swaps <= 4 ? "замены" : "замен"}`).join(", ")}. После раздачи нажми на любую карту на столе — она уйдёт, а на её место придёт новая из колоды. Комбинация считается, когда замены кончатся или ты нажмёшь «Вскрыть».</p>
    </Help>
  );
}

function MiniCard({ r, s }: { r: number; s: number }) {
  return <span className={`pk-mini ${s === 1 || s === 2 ? "red" : ""}`}><b>{RANKS[r]}</b><i>{SUITS[s]}</i></span>;
}

/** an amount over a reward icon: 3000 → 3K, 2.3 → 2.3 */
const qtyText = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}K` : String(Math.round(v * 100) / 100));
/** a combination's prize as icons only, the amount at the icon's top right */
function PrizeIcons({ hand, level, owned }: { hand: PokerHand; level: number; owned?: { keys: boolean; raven: boolean } }) {
  const pay = pokerPay(hand, level);
  // a one-of-a-kind prize the player has already (the keys, «Ворон»): only the gold bars of the repeat
  const def = pokerHandDef(hand);
  const isRaven = (def.pay.items ?? []).some((x) => x.id === "raven");
  if (def.repeat && (isRaven ? owned?.raven : owned?.keys)) {
    const gold = def.repeat.currencies?.GOLD ?? 0;
    return (
      <>
        <span className="pkt-cell" title={`Уже есть — ${gold} слитков`}><Icon name="GOLD" size={22} /><b className="num">{qtyText(gold)}</b></span>
        <span className="pkt-cell empty" /><span className="pkt-cell empty" />
      </>
    );
  }
  const parts = [
    ...Object.entries(pay.currencies ?? {}).map(([c, v]) => ({ key: c, icon: <Icon name={c as Currency} size={22} />, n: v ?? 0, title: `${v} ${CURRENCY_DEFS[c as Currency]?.name ?? c}` })),
    ...(pay.items ?? []).map((it) => ({ key: it.id, icon: <ItemArt id={it.id} size={24} />, n: it.qty, title: `${itemById(it.id)?.name ?? it.id} ×${it.qty}` })),
  ];
  // three cells, always (empty ones when the combination pays less): the columns of the list stay even; a one-of-a-kind
  // thing (the straight flush's «Связка ключей») — just its picture
  return (
    <>
      {[0, 1, 2].map((k) => {
        const p = parts[k];
        const one = itemById(p?.key ?? "")?.maxStack === 1;
        return p
          ? <span key={p.key} className={`pkt-cell ${one ? "one" : ""}`} title={p.title}>{p.icon}{!one && <b className="num">{p.key in (pay.currencies ?? {}) ? qtyText(p.n) : `×${p.n}`}</b>}</span>
          : <span key={`e${k}`} className="pkt-cell empty" />;
      })}
    </>
  );
}

/* the felt picture (public/assets/yard/poker-room.webp, 1080×2400, the whole window): the five gold frames for the cards */
const PW = 1080, PH = 2400;
const px = (x: number) => `${(x / PW) * 100}%`;
const py = (y: number) => `${(y / PH) * 100}%`;
const SLOTS = [84, 273, 462, 651, 840];

export function PokerWindow({ onClose }: { onClose: () => void }) {
  const { state, act, busy } = useGame();
  const info = state?.poker;
  const [play, setPlay] = useState<PokerPlay | null>(null);
  const [deal, setDeal] = useState(0);
  const p = play?.poker ?? info;
  // a hand left waiting for its swaps (the window was closed): it comes back
  const open = play ?? (info?.active ? { kind: "poker" as const, phase: "draw" as const, ...info.active, poker: info } : null);
  const level = p?.level ?? 0;
  const pct = !p ? 0 : p.to === null ? 100 : Math.max(0, Math.min(100, ((p.xp - p.from) / (p.to - p.from)) * 100));
  const usd = state?.wallet[POKER_RULES.price.currency] ?? 0;
  const left = p?.left ?? 0;
  const chips = p?.chips ?? 0;
  const cheats = p?.cheats ?? pokerCheats(level);
  const drawing = open?.phase === "draw";
  const nextCheat = POKER_CHEATS.slice().reverse().find((c) => level < c.level);
  // «Сбросить лимит»: when today's hands are over — a round icon button, a question with the price, «Да» / «Нет»
  const [askReset, setAskReset] = useState(false);
  const [cases, setCases] = useState(false);
  const resetPrice = p?.resetPrice;
  // the day's free hands: the deal button is free while they last (they go before the paid ones)
  const free = p?.free ?? 0;
  const canReset = !drawing && free <= 0 && left <= 0 && !!resetPrice && (p?.resets ?? 0) < (p?.resetsMax ?? 0);
  const doReset = async () => {
    setAskReset(false);
    haptic.tap();
    const r = await act<{ poker: NonNullable<typeof info> }>("poker_reset", {}, "Лимит сброшен — раздачи снова доступны");
    if (r) setPlay((x) => (x ? { ...x, poker: r.poker } : x));
  };
  const run = async (type: string, body: Record<string, unknown> = {}) => {
    haptic.tap();
    sfx("tap");
    const r = await act<PokerPlay>(type, body);
    if (r) {
      setPlay(r);
      if (type === "poker_play") {
        setDeal((d) => d + 1);
        // the five cards slide in, then each turns over with a snap
        sfx(body.chip ? "chips" : "deal");
        for (let k = 0; k < 5; k++) setTimeout(() => sfx("card"), flipAt(k));
      }
      if (type === "poker_swap") setTimeout(() => sfx("card"), flipAt(0));
      if (r.phase === "done") { if (r.reward) { haptic.ok(); sfx("victory"); } else haptic.err(); }
    }
  };
  const hand: PokerHand | null = open && open.phase === "done" ? open.hand : null;
  return (
    <Modal onClose={onClose} full>
      <div className="gstage bleed">
        {/* the felt is the whole window: [?] in the corner opposite [×] */}
        <DayTopNote game="poker" refresh={deal} />
        <div className="zb-help pk-help"><PokerHelp /></div>
        <div className="pkt">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="pkt-bg" src="/assets/yard/poker-room.webp?v=2" alt="" draggable={false} />

          {/* the poker's cases (for stickers): the case in the felt's bottom-left corner, the stickers over it */}
          <button type="button" className="pkt-cases" onClick={() => { haptic.tap(); setCases(true); }} aria-label="Чемоданы покера" title="Чемоданы за стикеры">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <b className="num"><ItemArt id={POKER_STICKER} size={14} />{(p?.stickers ?? 0).toLocaleString("ru-RU")}</b>
            <img src={`/assets/items/poker-case.webp?v=${ART_VER.items}`} alt="" draggable={false} />
          </button>

          {/* above the title: the poker level, its experience, the swaps it gives, the hands left today */}
          <div className="pkt-top" style={{ left: px(370), top: py(330), width: px(600) }}>
            <span className="pkt-lvl" title={p ? `${p.xp}${p.to !== null ? ` / ${p.to}` : ""} опыта покера` : undefined}>
              <b className="display num">{level}</b><small>ур.</small>
            </span>
            <span className="pkt-xp"><i style={{ width: `${pct}%` }} /></span>
            <span className="pkt-cheat" title="Шулерство: замены карт после раздачи">
              {cheats > 0 ? (() => { const n = drawing ? open!.swapsLeft : cheats; return <>🃏 <b className="num">{n}</b> {n === 1 ? "замена" : n >= 2 && n <= 4 ? "замены" : "замен"}</>; })() : nextCheat ? <>замены с {nextCheat.level} ур.</> : null}
            </span>
            <span className="pkt-left num" title="Раздач сегодня">{p?.perDay ? `${p.perDay - left}/${p.perDay}` : `${p?.played ?? 0} сегодня`}</span>
          </div>

          {/* the five cards in the gold frames; while swaps are left a tap changes a card */}
          {SLOTS.map((x, i) => {
            const c = open?.cards[i];
            const swappedNow = !!open?.swapped.includes(i);
            const usedCard = hand && hand !== "high" ? open!.used.includes(i) : false;
            const dim = hand && hand !== "high" && !open!.used.includes(i);
            return (
              <button key={i} className={`pkt-slot ${drawing && open!.swapsLeft > 0 ? "can" : ""} ${usedCard ? "used" : ""} ${dim ? "dim" : ""}`} style={{ left: px(x), top: py(733), width: px(163), height: py(200) }}
                disabled={!drawing || open!.swapsLeft <= 0 || busy === "poker_swap"} onClick={() => run("poker_swap", { index: i })} aria-label={drawing ? `Заменить карту ${i + 1}` : undefined}>
                {c
                  ? <PlayingCard key={`${deal}-${i}-${c.r}-${c.s}`} i={swappedNow ? 0 : i} r={c.r} s={c.s} flip />
                  : <PlayingCard key={`b${i}`} i={i} back />}
                {drawing && open!.swapsLeft > 0 && <span className="pkt-swap" aria-hidden="true">⇄</span>}
                {drawing && swappedNow && <span className="pkt-new" aria-hidden="true">новая</span>}
              </button>
            );
          })}

          {/* under the cards: what came (or how many swaps are left) */}
          <div className="pkt-res" style={{ left: px(150), top: py(1036), width: px(780), height: py(90) }}>
            {!open ? <span className="pkt-hint">Сдаём 5 карт — собери комбинацию</span>
              : drawing ? <span className="pkt-hint">{open.swapsLeft > 0 ? <>Нажми на карту, чтобы заменить · осталось <b className="num">{open.swapsLeft}</b></> : "Замены кончились — посмотри карты и вскрывай"}</span>
              : (
                <span className={`pkt-out ${open.reward ? "win" : ""}`}>
                  <b className="display">{open.title}</b>
                  {open.reward ? <RewardChips r={open.reward} size={14} /> : <small>без выигрыша</small>}
                  <small>+{open.gainedXp} оп.{open.levelUp ? <b className="pk-up"> · уровень {level}!</b> : null}</small>
                </span>
              )}
          </div>

          {/* the combinations in the free felt: the sample cards and the prize as icons, no words */}
          <div className="pkt-table" style={{ left: px(130), top: py(1200), width: px(820), height: py(645) }}>
            {POKER_HANDS.map((h) => (
              // the combination on the table lights its five sample cards (not the whole line): gold when counted, dashed while swapping
              <div key={h.id} className={`pkt-row ${hand === h.id ? "on" : ""} ${drawing && open?.hand === h.id ? "now" : ""}`} title={h.name}>
                <span className="pkt-row-cards">{h.sample.map((c, k) => <MiniCard key={k} r={c.r} s={c.s} />)}</span>
                <PrizeIcons hand={h.id} level={level} owned={p?.owned} />
              </div>
            ))}
          </div>

          <div className="pkt-ctrl" style={{ left: px(318), top: py(2027), width: px(444) }}>
            {drawing ? (
              <button className="btn big gold block" disabled={busy === "poker_stand" || busy === "poker_swap"} onClick={() => run("poker_stand")}>Вскрыть</button>
            ) : (
              <div className="pkt-btns">
                {/* the hands are over: the reset (an arrow only) takes the deal button's place while resets are left */}
                {!canReset && (
                  <button className="btn big gold block" disabled={busy === "poker_play" || (free <= 0 && (left <= 0 || usd < POKER_RULES.price.amount))} onClick={() => run("poker_play")} aria-label={free > 0 ? `Раздать бесплатно, осталось ${free}` : "Раздать"}>
                    {free > 0 ? <b className="num">{free}/{p?.freePerDay ?? POKER_FREE}</b> : left <= 0 ? "Завтра" : <><Icon name={POKER_RULES.price.currency} size={18} /><b className="num">{POKER_RULES.price.amount}</b></>}
                  </button>
                )}
                {canReset && (
                  <button type="button" className="btn big gold pkt-reset" disabled={busy === "poker_reset"} onClick={() => setAskReset(true)} aria-label="Сбросить лимит" title="Сбросить лимит">
                    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 12a8 8 0 1 1-2.34-5.66" /><path d="M20 4v5h-5" />
                    </svg>
                  </button>
                )}
                {/* a «Фишка» from the yard: one hand without the money */}
                {chips > 0 && (
                  <button className="btn big gold pkt-chip" disabled={busy === "poker_play"} onClick={() => run("poker_play", { chip: true })} aria-label={`Раздать за фишку, фишек: ${chips}`}>
                    <ItemArt id={POKER_CHIP} size={30} /><b className="num">{chips}</b>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {cases && <PokerCases onClose={() => setCases(false)} stickers={p?.stickers ?? 0} onOpened={(np) => setPlay((x) => (x ? { ...x, poker: np } : x))} />}
      {askReset && resetPrice && (
        <Modal onClose={() => setAskReset(false)} maxWidth={320} className="pkt-ask">
          <p className="pkt-ask-q">Сбросить лимит<br /><span>за <Icon name={resetPrice.currency} size={24} /><b className="num">{resetPrice.amount.toLocaleString("ru-RU")}</b>?</span></p>
          <div className="pkt-ask-btns">
            <button type="button" className="btn gold" disabled={busy === "poker_reset" || usd < resetPrice.amount} onClick={doReset}>Да</button>
            <button type="button" className="btn red" onClick={() => setAskReset(false)}>Нет</button>
          </div>
          {usd < resetPrice.amount && <p className="tiny center" style={{ color: "#ff8a9e", margin: "8px 0 0" }}>Не хватает слитков</p>}
        </Modal>
      )}
    </Modal>
  );
}

/**
 * The poker's cases, a page of their own over the table (like the wheel's bags): bronze, silver, gold — ‹ › or a swipe.
 * Each for its stickers: authority, roubles, dollars, 30% a piece of its own tattoo set, now and then a нычка. Opened —
 * the black case with its lid up, the rewards lying on its velvet; a tap puts the case back.
 */
function PokerCases({ onClose, stickers, onOpened }: { onClose: () => void; stickers: number; onOpened: (p: PokerInfo) => void }) {
  const { state, act, busy } = useGame();
  const [i, setI] = useState(0);
  const [have, setHave] = useState(stickers);
  const [got, setGot] = useState<{ case: number; tattoo: string | null; reward: Granted } | null>(null);
  const [turn, setTurn] = useState<{ n: number; dir: 1 | -1; from: number } | null>(null);
  const [drag, setDrag] = useState(0);
  const touch = useRef<number | null>(null);
  const c = POKER_CASES[i];
  const set = TATTOO_SETS.find((x) => x.id === c.set);
  const own = new Set((state?.inventory ?? []).filter((x) => x.qty > 0).map((x) => x.id));
  const go = (d: 1 | -1) => {
    setTurn((t) => ({ n: (t?.n ?? 0) + 1, dir: d, from: i }));
    setI((v) => (v + d + POKER_CASES.length) % POKER_CASES.length);
    setGot(null);
    haptic.tap();
  };
  useEffect(() => {
    if (!turn) return;
    const t = window.setTimeout(() => setTurn((x) => (x && x.n === turn.n ? { ...x, from: -1 } : x)), 380);
    return () => clearTimeout(t);
  }, [turn]);
  const pic = (k: number) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="fo-bags-pic pkc-pic" src={`/assets/items/poker-case-${POKER_CASES[k].n}.webp?v=${ART_VER.items}`} alt="" draggable={false} />
  );
  const open = async () => {
    if (have < c.price) return;
    haptic.tap();
    const r = await act<{ case: number; tattoo: string | null; reward: Granted; poker: PokerInfo }>("poker_case", { n: c.n });
    if (!r) return;
    setHave(r.poker.stickers ?? have - c.price);
    setGot(r);
    onOpened(r.poker);
    if (r.tattoo) { haptic.big(); sfx("win"); } else { haptic.ok(); sfx("reward"); }
  };
  return (
    <div className="fo-bags pkc-page" role="dialog" aria-label="Кейсы покера" style={{ ["--top" as string]: "14px", ["--bottom" as string]: "18px" }}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; setDrag(0); }}
      onTouchMove={(e) => { if (touch.current != null) setDrag(e.touches[0].clientX - touch.current); }}
      onTouchEnd={(e) => { const x0 = touch.current; touch.current = null; setDrag(0); if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}>
      <div className="fo-bags-head">
        <button type="button" className="back-btn" onClick={onClose} aria-label="Назад">‹</button>
        <b>{c.name}</b>
        <span className="fo-chip"><ItemArt id={POKER_STICKER} size={20} /><b className="num">{have.toLocaleString("ru-RU")}</b></span>
      </div>
      <div className="fo-bags-dots">{POKER_CASES.map((x, k) => <i key={x.n} className={k === i ? "on" : ""} />)}</div>
      <div className="fo-bags-stage">
        <button type="button" className="fo-bags-arrow" onClick={() => go(-1)} aria-label="Предыдущий">‹</button>
        {turn && turn.from >= 0 && (
          <div key={`out-${turn.n}`} className={`fo-bags-bag fo-bags-out-bag ${turn.dir > 0 ? "out-l" : "out-r"}`} aria-hidden="true">{pic(turn.from)}</div>
        )}
        <div key={`in-${turn?.n ?? 0}`} className={`fo-bags-bag ${turn ? (turn.dir > 0 ? "in-r" : "in-l") : ""} ${drag ? "drag" : ""}`}
          style={drag ? { transform: `translateX(${drag}px) rotate(${drag / 40}deg)` } : undefined}>
          {got ? (
            // the opened case: its lid up, what fell out lying on the velvet; a tap puts it back
            <button type="button" className="pkc-got" onClick={() => setGot(null)} aria-label="Закрыть кейс">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="pkc-open" src={`/assets/items/poker-case-${got.case}-open.webp?v=${ART_VER.items}`} alt="" draggable={false} />
              <span className="pkc-in">
                {got.tattoo && <span className="pkc-tat"><ItemArt id={got.tattoo} size={56} /><small>Наколка!</small></span>}
                <span className="pkc-row"><RewardChips r={{ ...got.reward, items: got.reward.items.filter((x) => x.id !== got.tattoo) }} size={26} /></span>
              </span>
            </button>
          ) : (
            <>
              {pic(i)}
              <div className="fo-bags-can" aria-label="Что может выпасть">
                <span title="Авторитет"><Icon name="xp" size={26} /></span>
                <span title="Рубли"><Icon name="RUB" size={26} /></span>
                <span title="Слитки"><Icon name="GOLD" size={26} /></span>
                <span title="Нычки"><Icon name="nychki" size={26} /></span>
                {set && (
                  <span className="tat" title={`Наколка сета «${set.name}» — ${Math.round(POKER_CASE_TATTOO * 100)}%`}>
                    <DropKind kind="tattoo" size={28} />
                    <b className="tat-of num">{set.pieces.filter((x) => own.has(x.id)).length}/{set.pieces.length}</b>
                  </span>
                )}
              </div>
            </>
          )}
        </div>
        <button type="button" className="fo-bags-arrow" onClick={() => go(1)} aria-label="Следующий">›</button>
      </div>
      <div className="fo-bags-foot">
        <button type="button" className="btn gold rb-open" disabled={busy === "poker_case" || have < c.price} onClick={open}>
          {got ? "Ещё раз" : "Открыть"} · <ItemArt id={POKER_STICKER} size={22} /> {c.price.toLocaleString("ru-RU")}
        </button>
        {have < c.price && <span className="fo-muted">Не хватает {(c.price - have).toLocaleString("ru-RU")} стикеров — играй в покер</span>}
      </div>
    </div>
  );
}

/* ---------------- upgrader ---------------- */
const pctText = (c: number) => `${(Math.round(c * 10000) / 100).toLocaleString("ru-RU")}%`;

/*
 * The upgrader cabinet (public/assets/upgrader/room.webp, 1024×1536, tools/upgrader/build-upgrader.py): the drawn
 * machine with two empty item slots and a big round brass dial; everything else sits on it at picture coordinates.
 */
const UW = 1024, UH = 1536;
const ux = (x: number) => `${(x / UW) * 100}%`;
const uy = (y: number) => `${(y / UH) * 100}%`;
// the dial: centre and radius of the dark ring track inside the brass rim (picture pixels)
const DIAL = { x: 511, y: 611, r: 157, box: 420 };

function Gauge({ chance, roll, spinning, won }: { chance: number; roll: number | null; spinning: boolean; won: boolean | null }) {
  // the arc: the lit part is the chance (from the top, clockwise), the arrow lands on the roll
  const k = 200 / DIAL.box, r = DIAL.r * k, c = 2 * Math.PI * r;
  const angle = roll === null ? 0 : roll * 360;
  const tone = chance >= 0.35 ? "hi" : chance >= 0.2 ? "mid" : "lo";
  return (
    <div className={`ug-dial ${tone} ${won === true ? "won" : won === false ? "lost" : ""} ${spinning ? "spinning" : ""}`}
      style={{ left: ux(DIAL.x - DIAL.box / 2), top: uy(DIAL.y - DIAL.box / 2), width: ux(DIAL.box), height: uy(DIAL.box) }}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle className="ug-track" cx="100" cy="100" r={r} />
        <circle className="ug-arc" cx="100" cy="100" r={r} strokeDasharray={`${Math.max(0.5, chance * c)} ${c}`} transform="rotate(-90 100 100)" />
      </svg>
      <div className={`ug-needle ${spinning ? "spin" : ""}`} style={{ ["--a" as string]: `${angle + (spinning ? 1440 : 0)}deg` }} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/assets/upgrader/needle.webp" alt="" draggable={false} style={{ top: `${50 - (DIAL.r / DIAL.box) * 100 - 8}%` }} />
      </div>
      <div className="ug-center">
        <b className="display num">{pctText(chance)}</b>
        <span>{won === true ? "прокачано!" : won === false ? "сгорело" : spinning ? "крутим…" : tone === "hi" ? "хороший шанс" : tone === "mid" ? "средний шанс" : "низкий шанс"}</span>
      </div>
    </div>
  );
}

function UpgraderHelp() {
  return (
    <Help topic="upgrader" title="Апгрейдер">
      <p>Ставишь вещь — находку, оружие, кофе (можно несколько одинаковых) или уже улучшенную вещь — и выбираешь множитель: ×2, ×4, ×8, или шанс: 15%, 30%, 70%. Шанс = 90% ÷ множитель.</p>
      <p>Получилось — в инвентарь падает <b>улучшенная</b> вещь с золотой обводкой: она стоит «ставка × множитель» и столько же даёт при продаже. В остальном это та же вещь: кофе даёт ту же энергию, оружие бьёт так же (возьми его в бой). Не повезло — ставка сгорает.</p>
      <p>Улучшенную вещь можно поставить снова — и так дойти хоть до пушки.</p>
      <p>Вещь для ставки выбирается внизу, на полке автомата. В день есть бесплатные прокруты, дальше прокрут платный — цена на кнопке. Новые бесплатные — после полуночи по Москве.</p>
    </Help>
  );
}

type Stake = { kind: "plain"; id: string } | { kind: "up"; uid: number };

export function UpgraderWindow({ onClose }: { onClose: () => void }) {
  const { state, act, busy } = useGame();
  // while the needle runs the shelf and «Мои улучшенные» stay as they were before the spin: the server has answered
  // already, but the result must not show (the stake gone, the prize there) before the needle stops
  const [frozen, setFrozen] = useState<{ inventory: NonNullable<typeof state>["inventory"]; upgraded: NonNullable<typeof state>["upgraded"] } | null>(null);
  const invList = frozen?.inventory ?? state?.inventory;
  const inv = useMemo(() => new Map((invList ?? []).map((x) => [x.id, x.qty])), [invList]);
  const ups = (frozen ? frozen.upgraded : state?.upgraded) ?? [];
  const plain = Object.keys(ITEM_VALUES).filter((id) => (inv.get(id) ?? 0) > 0).sort((a, b) => ITEM_VALUES[a] - ITEM_VALUES[b]);
  const [stake, setStake] = useState<Stake | null>(null);
  const [qty, setQty] = useState(1);
  const [mode, setMode] = useState<UpgradeMode>("x2");
  const [roll, setRoll] = useState<number | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [won, setWon] = useState<boolean | null>(null);
  // the stake as it was when the spin started: shown while the needle runs, then it burns away on a loss
  const [snap, setSnap] = useState<{ id: string; up: boolean; burn: boolean } | null>(null);
  // «Мои улучшенные» opens in its own window from the button at the top right
  const [mineOpen, setMineOpen] = useState(false);
  // the stake that is still there (after a spin the old one may be gone)
  const cur: Stake | null = (() => {
    if (stake?.kind === "up" && ups.some((u) => u.uid === stake.uid)) return stake;
    if (stake?.kind === "plain" && (inv.get(stake.id) ?? 0) > 0) return stake;
    // never pick a stake by itself: when the chosen one is gone the player chooses the next one on the shelf
    return null;
  })();
  const up = cur?.kind === "up" ? ups.find((u) => u.uid === cur.uid) ?? null : null;
  const curId = cur ? (cur.kind === "up" ? up?.itemId ?? "" : cur.id) : "";
  const have = cur?.kind === "plain" ? inv.get(cur.id) ?? 0 : 1;
  const q = cur?.kind === "plain" ? Math.max(1, Math.min(qty, have)) : 1;
  const stakeValue = cur ? (cur.kind === "up" ? up?.value ?? 0 : (ITEM_VALUES[cur.id] ?? 0) * q) : 0;
  const m = upgradeMode(mode)!;
  const chance = upgradeChanceOf(m.mult);
  const value = upgradeValue(stakeValue, m.mult);
  const target = upgradeTarget(value);
  const pickStake = (s: Stake) => {
    setStake(s);
    setQty(1);
    setWon(null);
    setRoll(null);
  };
  const spins = state?.upgradeSpins;
  const spinFree = (spins?.freeLeft ?? 1) > 0;
  const spinPrice = spins?.price ?? { currency: "RUB" as const, amount: 500 };
  const canSpin = spinFree || (state?.wallet[spinPrice.currency] ?? 0) >= spinPrice.amount;
  const go = async () => {
    if (!cur || spinning) return;
    setWon(null);
    setSpinning(true);
    if (state) setFrozen({ inventory: state.inventory, upgraded: state.upgraded });
    setSnap({ id: curId, up: !!up, burn: false });
    haptic.tap();
    sfx("tap");
    const body = cur.kind === "up" ? { uid: cur.uid, mode } : { stake: cur.id, qty: q, mode };
    const r = await act<{ won: boolean; roll: number; uid: number | null }>("upgrade", body);
    if (!r) {
      setSpinning(false);
      setFrozen(null);
      setSnap(null);
      return;
    }
    setRoll(r.roll);
    setTimeout(() => {
      setSpinning(false);
      setFrozen(null);
      setWon(r.won);
      if (r.won) {
        haptic.big();
        sfx("victory");
        // the prize becomes the next stake: one more tap to go higher
        if (r.uid) setStake({ kind: "up", uid: r.uid });
        setSnap(null);
      } else {
        haptic.err();
        sfx("failgame");
        setSnap((s) => (s ? { ...s, burn: true } : null));
      }
    }, 1600);
  };
  const stakeName = cur ? `${itemById(curId)?.name ?? ""}${up ? " ★" : q > 1 ? ` ×${q}` : ""}` : "";
  // the six mode buttons and the long button fill the big panel; the stake list lies in the tray at the bottom
  const MODE_W = 115, MODE_GAP = 10, MODE_X = 150;
  return (
    <Modal onClose={onClose} page>
      <div className="sl-help"><UpgraderHelp /></div>
      <button type="button" className="ug-mine-btn" onClick={() => { haptic.tap(); setMineOpen(true); }} aria-label="Мои улучшенные" title="Мои улучшенные ★">
        <i className="up-star">★</i>{ups.length > 0 && <b className="num">{ups.length}</b>}
      </button>
      <div className="sl-stage">
        <div className={`ug ${won === true ? "res-won" : won === false ? "res-lost" : ""}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="sl-bg" src="/assets/upgrader/room.webp" alt="" draggable={false} />
          <b className="ug-title display" style={{ left: ux(140), top: uy(160), width: ux(620), height: uy(130) }}>Апгрейдер</b>

          {/* the stake slot (cyan) and its plate */}
          <div className={`ug-slot stake ${up ? "upgraded" : ""}`} style={{ left: ux(165), top: uy(420), width: ux(110), height: uy(350) }}>
            <span className="ug-cap">ставка</span>
            {cur || snap ? (
              snap ? (
                <span className={`upg-art ${snap.burn ? "upg-burn" : ""}`} onAnimationEnd={(e) => { if (e.animationName === "upg-burn") setSnap(null); }}>
                  <ItemArt id={snap.id} size={64} />{snap.up && <i className="up-star">★</i>}
                  {snap.burn && <i className="upg-embers" aria-hidden="true" />}
                </span>
              ) : (
                <span className="upg-art"><ItemArt id={curId} size={64} />{up && <i className="up-star">★</i>}</span>
              )
            ) : (
              <span className="ug-empty">{ups.length || plain.length ? "выбери вещь на полке" : "пусто"}</span>
            )}
            <span className="ug-price num">{cur ? `${full(stakeValue)} ₽` : ""}</span>
          </div>
          <span className="ug-plate" style={{ left: ux(160), top: uy(792), width: ux(122), height: uy(52) }} title={stakeName}>{stakeName}</span>

          <Gauge chance={chance} roll={roll} spinning={spinning} won={won} />

          {/* the target slot (gold) and its plate */}
          <div className="ug-slot target upgraded" style={{ left: ux(748), top: uy(420), width: ux(132), height: uy(350) }}>
            <span className="ug-cap">цель</span>
            {cur ? <span className="upg-art"><ItemArt id={target} size={64} /><i className="up-star">★</i></span> : <span className="ug-empty">?</span>}
            <span className="ug-price num gold">{cur ? `${full(value)} ₽` : ""}</span>
          </div>
          <span className="ug-plate" style={{ left: ux(742), top: uy(792), width: ux(142), height: uy(52) }}>{cur ? `${itemById(target)?.name} ★` : ""}</span>

          {/* the strip under the dial: how many of the stake go in, or what the spin is about */}
          <div className="ug-strip" style={{ left: ux(140), top: uy(878), width: ux(744), height: uy(48) }}>
            {!snap && cur?.kind === "plain" && have > 1 ? (
              <>
                {/* the count keeps the width of the biggest one: the slider does not jump while it grows (×5 → ×500) */}
                <span className="num ug-q" style={{ minWidth: `${String(have).length + 1}ch` }}>×{q}</span>
                <input type="range" min={1} max={have} value={q} onChange={(e) => { setQty(Number(e.target.value)); setWon(null); }} aria-label="Сколько ставить" />
                <span className="num">из {have}</span>
              </>
            ) : cur ? (
              <span>{full(stakeValue)} ₽ → <b className="gold">{full(value)} ₽</b></span>
            ) : ups.length || plain.length ? (
              <span>Выбери, что поставить, — на полке внизу ↓</span>
            ) : (
              <span>Нечего ставить. Собери находки во дворе.</span>
            )}
          </div>

          {UPGRADE_MODES.map((x, i) => (
            <button key={x.id} className={`ug-mode ${x.id.startsWith("c") ? `ch-${x.id}` : ""} ${x.id === mode ? "on" : ""}`}
              style={{ left: ux(MODE_X + i * (MODE_W + MODE_GAP)), top: uy(1024), width: ux(MODE_W), height: uy(68) }}
              onClick={() => { setMode(x.id); setWon(null); setRoll(null); }} disabled={spinning}>
              {x.label}
            </button>
          ))}
          <button className="ug-go" style={{ left: ux(162), top: uy(1108), width: ux(700), height: uy(122) }}
            disabled={!cur || spinning || busy === "upgrade" || !canSpin} onClick={go}>
            <span>{spinning ? "Крутим…" : spinFree ? `Бесплатно ${spins!.freeLeft}/${spins!.freePerDay}` : <Coin c={spinPrice.currency} v={spinPrice.amount} size={16} />}</span>
          </button>

          {/* the tray: what to put in */}
          <div className="ug-tray" style={{ left: ux(132), top: uy(1292), width: ux(762), height: uy(104) }}>
            {ups.map((u) => (
              <button key={`u${u.uid}`} className={`ug-chip upgraded ${cur?.kind === "up" && cur.uid === u.uid ? "on" : ""}`} onClick={() => pickStake({ kind: "up", uid: u.uid })} title={`${itemById(u.itemId)?.name} ★`} disabled={spinning}>
                <ItemArt id={u.itemId} size={30} /><span className="num">{full(u.value)}</span>
              </button>
            ))}
            {plain.map((id) => (
              <button key={id} className={`ug-chip ${cur?.kind === "plain" && cur.id === id ? "on" : ""}`} onClick={() => pickStake({ kind: "plain", id })} title={itemById(id)?.name} disabled={spinning}>
                <ItemArt id={id} size={30} /><span className="num">×{inv.get(id)}</span>
              </button>
            ))}
            {!ups.length && !plain.length && <span className="ug-empty">пусто</span>}
          </div>
        </div>
      </div>
      {/* my upgraded things (★), in their own window: sold here for their price, a weapon taken into the fight, a drink drunk */}
      {mineOpen && (
        <Modal title={<>Мои улучшенные ★ <span className="num">{ups.length}</span></>} onClose={() => setMineOpen(false)}>
          <div className="ug-mine">
            {!ups.length && <span className="muted small">Пока пусто — прокачай вещь, и она появится здесь.</span>}
            {ups.map((u) => {
              const d = itemById(u.itemId);
              if (!d) return null;
              return (
                <div key={u.uid} className="ug-mine-row">
                  <ItemArt id={u.itemId} size={34} />
                  <span className="grow ellipsis small"><b>{d.name} ★</b></span>
                  {d.use && <button className="btn sm gold" disabled={!!busy || spinning} onClick={() => void act("up_take", { uid: u.uid, use: true }, `+${d.use?.energy} энергии`)}>Выпить</button>}
                  <button className="btn sm gold" disabled={!!busy || spinning} onClick={async () => { const r = await act<{ got: number }>("up_sell", { uid: u.uid }, (x) => `Продано за ${x.got} ₽`); if (r) haptic.ok(); }}>
                    {full(u.value)} ₽
                  </button>
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </Modal>
  );
}

/* ---------------- the game objects standing in the yard ---------------- */
/** The blackjack table with the «Зонк» board behind it: one object; a tap asks which game to play. */
export function YardGames() {
  const { state } = useGame();
  const [open, setOpen] = useState<"pick" | "blackjack" | "zonk" | "poker" | null>(null);
  // a call accepted from the pop-up (game-invites.tsx) opens its game here
  useEffect(() => {
    const g = takePendingGame();
    if (g) setOpen(g);
    const on = (e: Event) => { takePendingGame(); setOpen((e as CustomEvent<"blackjack" | "zonk" | "poker">).detail); };
    window.addEventListener(OPEN_GAME_EVENT, on);
    return () => window.removeEventListener(OPEN_GAME_EVENT, on);
  }, []);
  const zk = state?.games?.zonk;
  const invites = state?.bjInvites ?? 0;
  // zonk duel calls waiting for my answer (and duels where my game is still to play)
  const calls = (state?.duels ?? []).filter((d) => (d.status === "open" && !d.mine) || (d.status === "playing" && !d.started && d.myPoints === null)).length;
  const free = invites > 0 ? "♠" : zk?.active ? "идёт" : zk?.freeLeft ?? 0;
  const note = (g: typeof zk, paid: string) => (g?.active ? "партия идёт" : g && g.freeLeft > 0 ? `бесплатно: ${g.freeLeft}` : paid);
  return (
    <>
      <button className="yard-obj yard-table" onClick={() => setOpen("pick")} aria-label="Блэкджек, зонк и покер" title="Блэкджек, зонк и покер">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="yard-ring" src="/assets/yard/court-table-ring.webp" alt="" draggable={false} />
        <img src="/assets/yard/court-table.webp" alt="" draggable={false} />
        {free !== 0 && <i className={`yg-badge ${free === "идёт" || free === "♠" ? "live" : ""}`}>{free}</i>}
      </button>
      {open === "pick" && (
        <Modal title="Во что сыграем?" onClose={() => setOpen(null)}>
          {/* three pictures in a row, the name and a short line under each */}
          <div className="game-pick">
            {([
              { id: "poker", name: "Покер", img: "/assets/yard/game-poker.webp",
                note: state?.poker?.active ? "ждёт замен" : state?.poker?.perDay ? `${state.poker.left}/${state.poker.perDay} раздач` : `раздача ${POKER_RULES.price.amount} слитка`, live: !!state?.poker?.active },
              { id: "blackjack", name: "Блэкджек", img: "/assets/yard/game-blackjack.webp",
                note: invites > 0 ? `зовут (${invites})` : "1–25 ₽", live: invites > 0 },
              { id: "zonk", name: "Зонк", img: "/assets/yard/game-zonk.webp", note: calls > 0 ? `вызов (${calls})` : note(zk, `${ZONK_LEVELS.length} уровней`), live: !!zk?.active || calls > 0 },
            ] as const).map((gm) => (
              <button key={gm.id} type="button" data-game={gm.id} className={`game-tile ${gm.live ? "live" : ""}`} onClick={() => setOpen(gm.id)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={gm.img} alt="" draggable={false} />
                <b className="display">{gm.name}</b>
                <small>{gm.note}</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {open === "blackjack" && <BlackjackWindow onClose={() => setOpen(null)} />}
      {open === "zonk" && <ZonkWindow onClose={() => setOpen(null)} />}
      {open === "poker" && <PokerWindow onClose={() => setOpen(null)} />}
    </>
  );
}

/** The upgrader: an arcade cabinet standing in the yard right of the 777 machine. */
export function YardUpgrader() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="yard-obj yard-upgrader" onClick={() => setOpen(true)} aria-label="Апгрейдер" title="Апгрейдер">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="yard-ring" src="/assets/yard/court-upgrader-ring.webp" alt="" draggable={false} />
        <img src="/assets/yard/court-upgrader.webp" alt="" draggable={false} />
      </button>
      {open && <UpgraderWindow onClose={() => setOpen(false)} />}
    </>
  );
}
