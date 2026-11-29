"use client";
/*
 * «Захват» (бывшие «Ходки») (content/raids.ts): the clan takes the district's yards one after another.
 *  - RaidsScreen: the yards as case-file cards (‹ › or a swipe): the yard's photo on a paper clip, the wins to take it,
 *    what taking it gives; «Захватить» leads into the yard (only the first one is open until it is taken);
 *  - RaidYardScreen: the yard from above — its six buildings in rows and the main one (twice as big) at the top.
 *  - RaidAttackScreen: the fight for a building — the wall with its window, the board (the clan's wins, a win's reward),
 *    the HP and the weapons like in a boss fight.
 * The progress is the clan's (GET /api/raids); the fights are each player's own.
 */
import { hitGapOk } from "../hit-gap.ts";
import { weaponStats } from "../weapon-stats.ts";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Tray } from "../api.ts";
import { Bar } from "../ui.tsx";
import { ItemArt } from "../art/items.tsx";
import { BossRig, hasBossRig } from "../art/boss-rig.tsx";
import { Emblem } from "../art/emblems.tsx";
import { useFx } from "../fx/attack.tsx";
import { alleyCreak, setMusicTrack, sfx, weaponSfx } from "../sound.ts";
import { TalentProgress } from "./boss.tsx";
import { BoostIcons, FightTray, HitLog, SidePanel, TopList, WeaponPanel, slotsOf } from "./fight-kit.tsx";
import type { Hit } from "../api.ts";
import { WeaponShopWindow } from "./shop.tsx";
import { TalentWindow } from "./talents.tsx";
import { CritBurn, preloadCritBanner } from "../art/crit-burn.tsx";
import { GainLine, Modal } from "../ui.tsx";
import { BossPhoto } from "./boss-parts.tsx";
import { FIGHT_HOURS, type BossDef } from "../../content/bosses.ts";
import { rushPrice } from "../../content/items.ts";
import { clock } from "../format.ts";
import { usePageReady } from "../route-loader.tsx";
import { useGame, useNow } from "../store.tsx";
import { ART_VER } from "../preload.ts";
import { Icon } from "../art/icons.tsx";
import { haptic } from "../telegram.ts";
import { useRouter } from "next/navigation";
import { FORTS, campDefMax, RAID_BAG_PRICES, RAID_BAG_SETS, RAID_MODE_NAME, type RaidMode } from "../../content/raids.ts";
import { TATTOO_SETS, tattooPiece } from "../../content/tattoos.ts";
import { GROUND_H, GROUND_W, YARD_LIGHTS, groundH, groundY } from "../../content/raids.ts";
import { takenWord, yardReady } from "../../content/raids.ts";
import { RAID_LOGO_AT } from "../../content/raid-logos.ts";
import { BUILDING_NAMES, RAID_YARDS, YARD_TREES, YARD_WALKERS, buildingReward, buildingTake, flagId, raidYardById, yardTotal, type BuildingKind, type RaidBuilding } from "../../content/raids.ts";
import { itemById } from "../../content/items.ts";

const A = "/assets/raids";

type ClanMark = { id: number; name: string; tag: string; emblem: string; color: string };
type CampBuilding = { id: string; wins: number; need: number; taken: boolean; holder: ClanMark | null; defense: number; protectUntil: number; shielded: boolean; claim: number | null };
type Claim = { id: number; building: string; yard: string; whole: boolean; clanXp: number; influence: number; flag: string; flags: number };
interface RaidsView {
  clanId: number | null;
  /** I am the leader (I pick the camp, I collect the medals) */
  leader: boolean;
  level: number;
  /** the camp my clan is taking now */
  camp: string | null;
  rebar: number;
  clan: { emblem: string; color: string } | null;
  claims: Claim[];
  yards: { id: string; open: boolean; needLevel: number; done: boolean; target: string | null; buildings: CampBuilding[];
    /** my clan's influence here; the clan with the most of it; the rating */
    influence: number; owner: ClanMark | null; leader: (ClanMark & { influence: number }) | null; rating: (ClanMark & { influence: number })[] }[];
  fight: { id: number; building: string; mode: RaidMode; hp: number; hpMax: number; hits: number; endsAt: number | null; top?: { playerId: number; name: string; damage: number }[] } | null;
  /** my flags of the yards 1…5 */
  flags?: number[];
  /** the pieces of each bag's set I have */
  bags?: { have: number; of: number }[];
  weapons: Tray[];
}
/** the clan's progress (refreshed while the screen is open) */
function useRaids() {
  const [v, setV] = useState<RaidsView | null>(null);
  const load = useCallback(() => api.get<RaidsView>("/api/raids").then(setV).catch(() => {}), []);
  useEffect(() => { void load(); const t = window.setInterval(() => document.visibilityState === "visible" && load(), 15_000); return () => clearInterval(t); }, [load]);
  return { v, setV, load };
}

export function RaidsScreen() {
  const { v } = useRaids();
  usePageReady(!!v);
  const [i, setI] = useState(0);
  const touch = useRef<number | null>(null);
  const y = RAID_YARDS[i];
  // the yards' cards turn like the pages of «Личное дело»: forward — the card flies off to the left and the next one
  // was lying under it; back — the card sinks and the previous one comes back from the left. A finger drags the card.
  const [anim, setAnim] = useState<"" | "out-l" | "out-r" | "in-l" | "in-r">("");
  const [drag, setDrag] = useState(0);
  const busy = useRef(false);
  const go = (d: number) => {
    if (busy.current) return;
    busy.current = true;
    haptic.tap(); sfx("page");
    setAnim(d > 0 ? "out-l" : "out-r");
    window.setTimeout(() => {
      setI((v) => (v + d + RAID_YARDS.length) % RAID_YARDS.length);
      setDrag(0);
      setAnim(d > 0 ? "in-r" : "in-l");
      window.setTimeout(() => { setAnim(""); busy.current = false; }, 280);
    }, 220);
  };
  const moving = drag ? { transform: `translateX(${drag}px) rotate(${drag * 0.015}deg)`, transition: "none" } : undefined;
  const yv = v?.yards.find((x) => x.id === y.id);
  const open = !!yv?.open;
  const taken = yv?.buildings.filter((b) => b.taken).length ?? 0;
  const { act, busy: acting } = useGame();
  const router = useRouter();
  const mineCamp = v?.camp === y.id;
  const pick = async () => {
    haptic.tap();
    if (mineCamp || (await act("raid_camp", { yard: y.id }))) router.push(`/clans/raids/${y.id}`);
  };
  return (
    <div className="fit-page rd-page"
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchMove={(e) => { const x0 = touch.current; if (x0 == null || busy.current) return; setDrag(e.touches[0].clientX - x0); }}
      onTouchEnd={(e) => { const x0 = touch.current; touch.current = null; if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); else setDrag(0); }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="rd-bg" src={`${A}/yard-bg.webp`} alt="" draggable={false} />
      {/* the bag of the yards: the bags of tattoo sets, opened for the flags (a page of its own) */}
      <Link href="/clans/raids/bags" className="rd-bagbtn" aria-label="Меняла" onClick={() => haptic.tap()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${A}/bag-all.webp`} alt="" draggable={false} />
        {(v?.flags ?? []).some((n) => n > 0) && <i className="rd-bagbtn-n">{(v?.flags ?? []).reduce((a, n) => a + n, 0)}</i>}
      </Link>
      <div className="title-row rd-title">
        <Link href={v?.clanId ? `/clans/${v.clanId}` : "/clans"} className="back-btn" aria-label="В клан">‹</Link>
        <b>Лагеря</b>
        <span className="rd-dots">{RAID_YARDS.map((x, k) => <i key={x.id} className={k === i ? "on" : ""} />)}</span>
      </div>
      <div className="rd-cardrow">
        <button type="button" className="rd-arrow" data-nosfx onClick={() => go(-1)} aria-label="Предыдущий двор">‹</button>
        <div className="rd-cardstack">
        {/* the next yards' cards lie under the open one */}
        {[2, 1].map((k) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={k} className={`rd-under u${k}`} src={`${A}/card.webp?v=2`} alt="" draggable={false} aria-hidden="true" />
        ))}
        <div className={`rd-card ${anim}`} key={y.id} style={moving}>
          {/* the yard's «План» lies under the card, its tab sticking out over the top */}
          {y.art && <YardPlan art={y.art} />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="rd-card-paper" src={`${A}/card.webp?v=2`} alt="" draggable={false} />
          <div className="rd-photo">
            {/* the yard's own photo: its ground with its buildings (build-yard-art.py), or the old common one */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className={y.art ? "own" : ""} src={y.art ? `${A}/${y.art}/photo.webp?v=${ART_V}` : `${A}/yard-bg.webp`} alt="" draggable={false} />
            <span className="rd-wins num">{yv?.done ? "Лагерь наш" : `Наших зданий ${taken}/${y.buildings.length}`}</span>
            {mineCamp && !yv?.done && <span className="rd-times num">захватываем</span>}
            {!open && yardReady(y) && <span className="rd-lock"><Icon name="lock" size={34} /></span>}
            {/* a yard not drawn yet: closed for now — a red stamp over its photo */}
            {!yardReady(y) && <span className="rd-shut">Закрыто</span>}
          </div>
          {/* the coffee stain in the corner: the clan with the most influence in this yard */}
          {yv?.leader && (
            <span className="rd-leader" title={`Самые влиятельные: ${yv.leader.name} — ${yv.leader.influence.toLocaleString("ru-RU")}`}>
              <Emblem emblem={yv.leader.emblem} color={yv.leader.color} size={44} />
              <span className="rd-leader-n">{yv.leader.tag.slice(0, 4).toUpperCase()}</span>
            </span>
          )}
          {/* the other coffee stain, on the right: the clan that holds the whole camp now (its main building) */}
          {yv?.owner && (
            <span className="rd-leader rd-owner" title={`Лагерь держит: ${yv.owner.name}`}>
              <Emblem emblem={yv.owner.emblem} color={yv.owner.color} size={44} />
              <span className="rd-leader-n">{yv.owner.tag.slice(0, 4).toUpperCase()}</span>
            </span>
          )}
          <div className="rd-body">
            <span className="rd-kicker">лагерь №{y.n}</span>
            <b className="rd-name">{y.name}</b>
            <span className="rd-sub">{y.subtitle}</span>
            {!yardReady(y) ? <span className="rd-closed shut">Лагерь пока закрыт</span>
              : v && !v.clanId ? <span className="rd-closed">Лагеря — для бригады. Вступи в бригаду или создай свою</span>
              : !open ? <span className="rd-closed">Откроется с {yv?.needLevel ?? "?"} уровня бригады</span>
              : mineCamp || yv?.done ? <Link href={`/clans/raids/${y.id}`} className="btn gold rd-go">В лагерь</Link>
              : v?.leader ? <button type="button" className="btn gold rd-go" disabled={acting === "raid_camp"} onClick={() => void pick()}>Захватить</button>
              : <span className="rd-closed">{v?.camp ? `Бригада захватывает «${RAID_YARDS.find((x) => x.id === v.camp)?.name}»` : "Лагерь выбирает бригадир"}</span>}
            {!!yv?.rating.length && (
              <span className="rd-rating">
                {yv.rating.slice(0, 3).map((c, k) => (
                  <span key={c.id} className={`rd-rate ${c.id === v?.clanId ? "me" : ""}`}><b className="num">{k + 1}</b><Emblem emblem={c.emblem} color={c.color} size={18} /><i className="ellipsis">{c.name}</i><b className="num">{c.influence.toLocaleString("ru-RU")}</b></span>
                ))}
              </span>
            )}
            <span className="rd-h">Награды за захват лагеря</span>
            <YardRewards y={y} />
          </div>
        </div>
        </div>
        <button type="button" className="rd-arrow" data-nosfx onClick={() => go(1)} aria-label="Следующий двор">›</button>
      </div>
    </div>
  );
}

/**
 * The yard's plan sheet (the artist's plan.webp): it lies under the card with its tab «План» sticking out over the top.
 * A tap on the tab: the sheet slides up from behind the card and comes down in front of it; the tab again, or a swipe
 * up on the sheet — it slides up and goes back under the card.
 */
/** the artist's yards redrawn (2026-11-22): a new version of their pictures past the caches */
const ART_V = 2;
function YardPlan({ art }: { art: string }) {
  const [st, setSt] = useState<"under" | "opening" | "open" | "closing">("under");
  const y0 = useRef<number | null>(null);
  const toggle = () => {
    haptic.tap();
    setSt((s) => (s === "under" || s === "closing" ? "opening" : "closing"));
  };
  const close = () => setSt((s) => (s === "open" || s === "opening" ? "closing" : s));
  return (
    <div className={`rd-plan ${st}`}
      onAnimationEnd={() => setSt((s) => (s === "opening" ? "open" : s === "closing" ? "under" : s))}
      onTouchStart={(e) => { if (st === "open") { e.stopPropagation(); y0.current = e.touches[0].clientY; } }}
      onTouchMove={(e) => { if (st === "open") e.stopPropagation(); }}
      onTouchEnd={(e) => { if (st !== "open") return; e.stopPropagation(); const d = y0.current == null ? 0 : e.changedTouches[0].clientY - y0.current; y0.current = null; if (d < -40) { haptic.tap(); close(); } }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${A}/${art}/plan.webp?v=${ART_V}`} alt="План двора" draggable={false} />
      <button type="button" className="rd-plan-tab" onClick={toggle} aria-label="План" />
    </div>
  );
}

/** the rewards of a full capture of the yard (each building and the yard's bonus together): the yard's influence, the
 *  clan's experience, the flags — the icons and the numbers only */
function YardRewards({ y }: { y: (typeof RAID_YARDS)[number] }) {
  const t = yardTotal(y);
  const fmt = (n: number) => n.toLocaleString("ru-RU");
  return (
    <div className="rd-rewards">
      <span title="Влияние двора"><Icon name="influence" size={15} /><b className="num">+{fmt(t.influence)}</b></span>
      <span title="Опыт клана"><Icon name="clan-xp" size={15} /><b className="num">+{fmt(t.clanXp)}</b></span>
      <span title={`Флаги ${"★".repeat(y.n)}`}><ItemArt id={flagId(y.n)} size={15} /><b className="num">+{fmt(t.flags)}</b></span>
    </div>
  );
}

/** «1:24» to a time (ms), ticking */
/**
 * «Сумки за флаги» — a page of its own (the back alley behind the block): on the left, top down, how many flags of
 * each yard I have; in the middle, on the ground, the bag of one yard (its fabric and stars — the yard's flag's),
 * turned left and right with the arrows or a swipe; under it only the yard's name. Each bag holds a set of tattoos
 * and opens for its yard's flags (the sets are being drawn: no button yet).
 */
/*
 * The back alley (the artist's picture, 1024×1536, drawn like `cover`): darkness behind the doorway, the wall with its
 * hole for the door, the door on its hinges (right edge) — the wind pushes it open now and then, it swings back and
 * rattles, and creaks as it goes (sound.ts alleyCreak); the lamp over it flickers. The sound of the page is the alley
 * itself (setMusicTrack("alley")): the wind, the drops — no music.
 */
const DOOR = { x: 689, y: 315, w: 204, h: 544 };
function AlleyScene() {
  const door = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    setMusicTrack("alley");
    return () => setMusicTrack("calm");
  }, []);
  useEffect(() => {
    const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    let ang = 0, vel = 0, target = 1.5, raf = 0, last = performance.now();
    let next = last + 1500 + Math.random() * 2500, back = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (now > next) {
        // a gust: the door swings open a little or a lot, then the wind lets go
        const open = 5 + Math.random() * (Math.random() < 0.3 ? 26 : 12);
        target = open;
        back = now + 600 + Math.random() * 900;
        next = now + 2600 + Math.random() * 4500;
        alleyCreak(Math.min(1, open / 30), 0.6 + open / 40);
      }
      if (back && now > back) {
        // it falls back towards the frame: a shorter creak
        back = 0;
        target = 0.5 + Math.random() * 2;
        alleyCreak(Math.min(0.7, ang / 40), 0.5 + ang / 60);
      }
      // a heavy door on rusty hinges: a soft spring, much friction; a little rattle near the frame
      const jitter = ang < 4 ? Math.sin(now / 37) * 0.25 : 0;
      vel += ((target - ang) * 9 - vel * 3.2) * dt;
      ang = Math.max(0, ang + vel * dt);
      if (door.current) door.current.style.transform = `rotateY(${(ang + jitter).toFixed(2)}deg)`;
      raf = requestAnimationFrame(tick);
    };
    if (!reduce) raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const pc = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <div className="rb-scene" aria-hidden="true">
      <div className="rb-art">
        {/* behind the doorway: the dark of the basement */}
        <i className="rb-dark" style={{ left: pc(696, 1024), top: pc(324, 1536), width: pc(192, 1024), height: pc(526, 1536) }} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="rb-bg" src={`${A}/bags-bg.webp?v=2`} alt="" draggable={false} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={door} className="rb-door" src={`${A}/bags-door.webp?v=2`} alt="" draggable={false}
          style={{ left: pc(DOOR.x, 1024), top: pc(DOOR.y, 1536), width: pc(DOOR.w, 1024), height: pc(DOOR.h, 1536) }} />
        {/* the lamp over the door: its glow flickers */}
        <i className="rb-lamp" style={{ left: pc(765, 1024), top: pc(215, 1536) }} />
        <i className="rb-lamp-wash" />
      </div>
    </div>
  );
}

/** «6/21»: how many pieces of a tattoo set I own — on a bag, so one sees whether it is still worth opening */
export function TatCount({ set }: { set: string }) {
  const { state } = useGame();
  const s = TATTOO_SETS.find((x) => x.id === set);
  if (!s || !state) return null;
  const own = new Set(state.inventory.filter((x) => x.qty > 0).map((x) => x.id));
  const have = s.pieces.filter((p) => own.has(p.id)).length;
  return (
    <span className={`tat-count ${have >= s.pieces.length ? "full" : ""}`} title={`Наколок сета «${s.name}»: ${have} из ${s.pieces.length}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/assets/fortune/tattoo-icon.webp?v=2" alt="" />
      <b className="num">{have}/{s.pieces.length}</b>
    </span>
  );
}

export function RaidBagsScreen() {
  const { act, busy } = useGame();
  const [v, setV] = useState<RaidsView | null>(null);
  const [got, setGot] = useState<{ n: number; tattoo: string | null; reward: Granted } | null>(null);
  useEffect(() => { api.get<RaidsView>("/api/raids").then(setV).catch(() => {}); }, []);
  usePageReady(!!v);
  const flags = v?.flags ?? [0, 0, 0, 0, 0];
  const [n, setN] = useState(0);
  const [anim, setAnim] = useState("");
  const touch = useRef<number | null>(null);
  const go = (d: number) => {
    haptic.tap(); sfx("page");
    setAnim(d > 0 ? "from-r" : "from-l");
    setN((x) => (x + d + 5) % 5);
  };
  return (
    <div className="fit-page rb-page"
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => { const x0 = touch.current; touch.current = null; if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); }}>
      <AlleyScene />
      <div className="title-row rd-title">
        <Link href="/clans/raids" className="back-btn" aria-label="К дворам">‹</Link>
        <b>Меняла</b>
      </div>
      {/* my flags, top down: ★ … ★★★★★ */}
      <ul className="rb-flags">
        {flags.map((q, k) => (
          <li key={k} className={k === n ? "on" : ""}>
            <ItemArt id={flagId(k + 1)} size={34} />
            <b className="num">{q.toLocaleString("ru-RU")}</b>
          </li>
        ))}
      </ul>
      <div className="rb-shelf">
        <button type="button" className="rb-arrow" data-nosfx onClick={() => go(-1)} aria-label="Предыдущая сумка">◀</button>
        <div className="rb-bag">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="rb-bag-pic">
            <img key={n} className={anim} src={`/assets/items/raid-bag-${n + 1}.webp?v=${ART_VER.items}`} alt="" draggable={false} />
            {/* how many tattoos of its set are mine already */}
            <TatCount set={RAID_BAG_SETS[n]} />
          </span>
          <b className="rb-name display">{RAID_YARDS[n].name}</b>
          {/* the game's gold button — the same on the bags of «Колесо удачи» */}
          {(() => {
            // the whole set is his: the bag is closed (nothing instead)
            const whole = !!v?.bags?.[n] && v.bags[n].have >= v.bags[n].of;
            return (
          <button type="button" className="btn gold rb-open" disabled={!!busy || whole || flags[n] < RAID_BAG_PRICES[n]}
            onClick={async () => {
              haptic.tap();
              const r = await act<RaidsView & { tattoo: string | null; reward: Granted }>("raid_bag", { n: n + 1 });
              if (r) { setV(r); setGot({ n, tattoo: r.tattoo, reward: r.reward }); }
            }}>
            {whole ? "Сет собран" : <>Открыть · <ItemArt id={flagId(n + 1)} size={22} /> {RAID_BAG_PRICES[n]}</>}
          </button>
            );
          })()}
        </div>
        <button type="button" className="rb-arrow" data-nosfx onClick={() => go(1)} aria-label="Следующая сумка">▶</button>
      </div>
      {got && (
        <Modal title={`Сумка «${RAID_YARDS[got.n].name}»`} onClose={() => setGot(null)}>
          <div className="col center" style={{ gap: 8, alignItems: "center" }}>
            {got.tattoo && <>
              <ItemArt id={got.tattoo} size={120} />
              <b className="display">{tattooPiece(got.tattoo)?.name ?? "Наколка"}</b>
              <span className="muted small">Наколка в инвентаре — набить можно в редакторе героя</span>
            </>}
            <button type="button" className="btn gold" onClick={() => setGot(null)}>Забрать</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function FightTime({ endsAt }: { endsAt: number }) {
  const now = useNow();
  const left = Math.max(0, endsAt - now);
  return (
    <div className="arena-time">
      <Bar value={left} max={FIGHT_HOURS * 3600_000} tone="health" height={18} label={<><Icon name="clock" size={12} /> {clock(left)}</>} />
    </div>
  );
}


/** a taken building's emblem: on its left roof corner, found on each picture by tools/raids/logo-spots.py */
const logoAt = (art: string | undefined, b: RaidBuilding) => {
  const [x, y] = RAID_LOGO_AT[`${art ? `${art}/` : ""}b-${b.pic ?? b.kind}`] ?? [8, 20];
  return { left: `${x}%`, top: `${y}%` };
};

/** a building on the yard's ground; the one to attack now glows, a taken one carries the clan's flag */
function Building({ b, art, target, taken, yard, clan, prog, onMedal, onFort }: { b: RaidBuilding; art?: string; target: boolean; taken: boolean; yard: string; clan: RaidsView["clan"]; prog?: CampBuilding; onMedal?: () => void; onFort?: () => void }) {
  const router = useRouter();
  const enemy = !taken && prog?.holder;
  const pic = `${A}/${art ? `${art}/` : ""}b-${b.pic ?? b.kind}.webp?v=${ART_V}`;
  return (
    <button type="button" className={`rd-bld k-${b.kind} ${target ? "target" : ""} ${taken ? "taken" : ""}`} style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, zIndex: Math.round(b.y * 10), ["--pic" as string]: `url(${pic})` }}
      onClick={() => { haptic.tap(); if (target) router.push(`/clans/raids/${yard}/${b.id}`); else if (taken && onFort) onFort(); }} aria-label={BUILDING_NAMES[b.kind]}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pic} alt="" draggable={false} />
      {/* the one being taken: the clan's wins over it so far, small on its left */}
      {target && prog && <span className="rd-bld-count">{prog.wins}/{prog.need}</span>}
      {/* taken: the clan's logo over its top-left corner */}
      {taken && <span className="rd-bld-logo" style={logoAt(art, b)}>{clan ? <Emblem emblem={clan.emblem} color={clan.color} size={34} /> : <ItemArt id={flagId(1)} size={24} />}</span>}
      {/* another clan holds it: its logo, a shield while it cannot be attacked */}
      {enemy && <span className="rd-bld-logo enemy" style={logoAt(art, b)}><Emblem emblem={enemy.emblem} color={enemy.color} size={30} />{prog?.shielded && <i className="rd-bld-shield"><Icon name="lock" size={14} /></i>}</span>}
      {/* the reward waits for the leader: the medal */}
      {prog?.claim && <span className="rd-bld-medal" role="button" onClick={(e) => { e.stopPropagation(); haptic.tap(); onMedal?.(); }}><Icon name="ach-damage" size={26} /></span>}
    </button>
  );
}

/** the yard's life: trees swaying (each at its own pace) and little people walking slowly back and forth */
function YardLife({ n }: { n: number }) {
  return (
    <>
      {YARD_TREES.map((t, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={`t${i}`} className="rd-tree" src={`${A}/tree${t.n}.webp`} alt="" draggable={false}
          style={{ left: `${t.x}%`, top: `${groundY(n, t.y)}%`, width: `${t.w}%`, zIndex: Math.round(groundY(n, t.y) * 10), animationDuration: `${3.6 + i * 0.7}s`, animationDelay: `${-i * 1.3}s` }} />
      ))}
      {YARD_WALKERS.map((w, i) => (
        <span key={`w${i}`} className="rd-walker" aria-hidden="true"
          style={{ ["--x1" as string]: `${w.from[0]}%`, ["--y1" as string]: `${groundY(n, w.from[1])}%`, ["--x2" as string]: `${w.to[0]}%`, ["--y2" as string]: `${groundY(n, w.to[1])}%`,
            zIndex: Math.round(groundY(n, Math.max(w.from[1], w.to[1])) * 10), animationDuration: `${w.s * 2}s`, animationDelay: `${-i * 7}s` }}>
          <i style={{ animationDuration: `${w.s * 2}s`, animationDelay: `${-i * 7}s` }}>
            {/* the same picture three times: the body (above the hips), and each leg (its half below the hips) swinging
                the opposite way — steps without separate frames */}
            <b className="rd-w-body" style={{ backgroundImage: `url(${A}/man${w.n}.webp)` }} />
            <b className="rd-w-leg l" style={{ backgroundImage: `url(${A}/man${w.n}.webp)` }} />
            <b className="rd-w-leg r" style={{ backgroundImage: `url(${A}/man${w.n}.webp)` }} />
          </i>
        </span>
      ))}
    </>
  );
}

/** the clouds over the yard's edges: soft blobs all round it, drifting a little */
const CLOUDS: { x: number; y: number; s: number }[] = (() => {
  const out: { x: number; y: number; s: number }[] = [];
  let k = 0;
  // big lumps, close together, a double ring: the yard's rim is under thick cloud
  const size = () => 44 + ((k++ * 37) % 20);
  for (let x = -8; x <= 108; x += 9) { out.push({ x, y: -4, s: size() }); out.push({ x: x + 4, y: 104, s: size() }); out.push({ x: x + 2, y: -11, s: size() }); out.push({ x: x + 6, y: 111, s: size() }); }
  for (let y = 0; y <= 100; y += 5) { out.push({ x: -8, y, s: size() }); out.push({ x: 108, y: y + 2, s: size() }); out.push({ x: -16, y: y + 1, s: size() }); out.push({ x: 116, y: y + 3, s: size() }); }
  return out;
})();
/** the lamps of an artist's yard come alive (content/raids.ts YARD_LIGHTS) */
function YardLights({ art }: { art: string }) {
  const ls = YARD_LIGHTS[art];
  if (!ls) return null;
  return (
    <>
    {/* smoke rises over the buildings */}
    {ls.filter((l) => l.k === "smoke").map((l, i) => (
      <span key={`s${i}`} className="rd-smoke" aria-hidden="true" style={{ left: `${l.x}%`, top: `${l.y}%` }}>
        {[0, 1, 2, 3, 4].map((k) => <i key={k} style={{ animationDelay: `${-k * 1.3}s` }} />)}
      </span>
    ))}
    <span className="rd-lights" aria-hidden="true">
      {ls.filter((l) => l.k !== "smoke").map((l, i) => (
        <span key={i} className={`rd-lamp ${l.k ?? ""} ${l.k === "beacon" && i % 2 ? "alt" : ""}`}
          style={{ left: `${l.x}%`, top: `${l.y}%`, ["--d" as string]: `${-((i * 1.37) % 5).toFixed(2)}s`, ["--t" as string]: `${(3.2 + (i % 4) * 0.7).toFixed(1)}s` } as React.CSSProperties}>
          {/* the light on the ground under it */}
          {l.k !== "beacon" && l.k !== "sign" && l.k !== "spark" && <i className="rd-lamp-pool" />}
          <i className="rd-lamp-glow" />
          {l.k === "moths" && <><b className="rd-moth" /><b className="rd-moth m2" /><b className="rd-moth m3" /></>}
        </span>
      ))}
    </span>
    </>
  );
}

function YardClouds() {
  return (
    <span className="rd-clouds" aria-hidden="true">
      {CLOUDS.map((c, i) => (
        <i key={i} style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.s}%`, animationDelay: `${-i * 1.7}s`, animationDuration: `${14 + (i % 5) * 3}s` }} />
      ))}
    </span>
  );
}

export function RaidYardScreen({ id }: { id: string }) {
  const { v, setV, load } = useRaids();
  const [medal, setMedal] = useState<ClaimDone | null>(null);
  const [fortB, setFortB] = useState<string | null>(null);
  // start at the bottom of a tall yard (where the attack starts) and in the middle of a wide one, once its layout has settled
  const scroller = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // the yard's bottom (its gate, where the attack starts) just above the menu, the yard in the middle
    const down = () => {
      const el = scroller.current;
      const sc = el?.querySelector<HTMLElement>(".rd-scene");
      if (!el || !sc) return;
      el.scrollTop = sc.offsetTop + sc.offsetHeight - el.clientHeight + 84;
      el.scrollLeft = sc.offsetLeft + sc.offsetWidth / 2 - el.clientWidth / 2;
    };
    const ts = [0, 120, 400].map((ms) => window.setTimeout(down, ms));
    return () => ts.forEach((t) => window.clearTimeout(t));
  }, [id, !!v]);
  usePageReady(!!v);
  const { state } = useGame();
  const { act: doAct, toast } = useGame();
  const claimOf = async (claimId: number | null) => {
    if (!claimId) return;
    if (!v?.leader) { toast("Награду собирает бригадир"); return; }
    const r = await doAct<ClaimDone & RaidsView>("raid_claim", { claim: claimId });
    if (r) { haptic.ok(); sfx("coinsoft"); setMedal(r); setV(r); }
  };
  const y = raidYardById(id);
  if (!y || !state) return null;
  const yv = v?.yards.find((x) => x.id === y.id);
  return (
    <div className="fit-page rd-page rd-yard">
      {/* the bigger yards are taller than the screen: they scroll, starting at the bottom (where the attack starts) */}
      <div className="rd-yscroll" ref={scroller}>
        {/* the open yard in the middle of a dark country under clouds (like the fog of a strategy game): a finger drags
            the map every way; the yard's edges melt into the dark, clouds lie over them */}
        <div className="rd-world">
        <i className="rd-fog" aria-hidden="true" />
        <div className="rd-scene" style={{ aspectRatio: `${GROUND_W} / ${y.art ? GROUND_H : groundH(y.n)}`, ["--gh" as string]: y.art ? 1 : groundH(y.n) / GROUND_H } as React.CSSProperties}>
          <YardClouds />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="rd-map-bg" src={`${A}/${y.art ? `${y.art}/ground` : y.n > 1 ? `yard-ground-${y.n}` : "yard-ground2"}.webp?v=${ART_V}`} alt="" draggable={false} />
          {/* the main one first in the markup: it stands behind (higher on the picture); the artist's yards have their
              own trees drawn in */}
          {!y.art && <YardLife n={y.n} />}
          {y.art && <YardLights art={y.art} />}
          {[...y.buildings].reverse().map((b) => <Building key={b.id} b={b} art={y.art} yard={y.id} clan={v?.clan ?? null} target={!!yv?.open && yv.target === b.id} taken={!!yv?.buildings.find((x) => x.id === b.id)?.taken} prog={yv?.buildings.find((x) => x.id === b.id)}
            onMedal={() => void claimOf(yv?.buildings.find((x) => x.id === b.id)?.claim ?? null)} onFort={b.id === y.buildings[0].id ? () => toast("КПП — ваша первая точка, его не отбить. Баррикады ставят на здания, взятые дальше по маршруту") : () => setFortB(b.id)} />)}
        </div>
        </div>
      </div>
      <div className="title-row rd-title">
        <Link href="/clans/raids" className="back-btn" aria-label="К лагерям">‹</Link>
        <b>Лагерь №{y.n} · {y.name}</b>
        <span className="rd-progress num">{yv?.buildings.filter((b) => b.taken).length ?? 0}/{y.buildings.length}</span>
      </div>
      {medal && <MedalWindow c={medal} onClose={() => setMedal(null)} />}
      {fortB && v && <FortWindow v={v} buildingId={fortB} onDone={(nv) => setV(nv)} onClose={() => setFortB(null)} />}
    </div>
  );
}

/** the defenders of the raid buildings (boss rigs of their own, src/client/art/boss-rig-data.ts): Гопник in the garages
 *  and the houses, Ларёчник in the kiosks and the boiler houses (the garage with the chimney); in the main building both
 *  of them together */
const GOPNIK = { id: "gopnik", name: "Гопник" }, LAREK = { id: "larek", name: "Ларёчник" };
const RAID_DEFENDERS: Record<BuildingKind, { id: string; name: string }[]> = {
  garage: [GOPNIK], barrack: [GOPNIK], khrush: [GOPNIK], shop: [GOPNIK], kiosk: [LAREK], boiler: [LAREK], main: [GOPNIK, LAREK],
  checkpoint: [LAREK], tanks: [LAREK], pipes: [LAREK], office: [GOPNIK], warehouse: [GOPNIK],
  shed: [GOPNIK], tower: [LAREK], booth: [LAREK], workshop: [GOPNIK], tent: [LAREK], row: [LAREK], pavilion: [GOPNIK], hangar: [GOPNIK], dorm: [GOPNIK], house: [GOPNIK],
};
const defendersOf = (kind: BuildingKind) => RAID_DEFENDERS[kind] ?? [GOPNIK];
/** the fight's room: Ларёчник fights inside his kiosk, the main building is the gang's hall, Гопник — in the basement */
const arenaOf = (kind: BuildingKind) => (kind === "main" ? "arena-main" : ["kiosk", "boiler", "checkpoint", "tanks", "pipes", "tower", "booth", "tent", "row"].includes(kind) ? "arena-kiosk" : "arena-garage2");
/** the defenders' rigs: one in the middle, or two side by side (the main building) */
function Defenders({ kind, hpShare, outfit }: { kind: BuildingKind; hpShare?: number; outfit?: string }) {
  const ds = defendersOf(kind);
  if (ds.length === 1) return <BossRig id={ds[0].id} hpShare={hpShare} outfit={outfit} />;
  return (
    <div className="rd-duo">
      {ds.map((d, i) => <div key={d.id} className={`rd-duo-${i}`}><BossRig id={d.id} hpShare={hpShare} outfit={outfit} /></div>)}
    </div>
  );
}
/** the defender as a boss for the win card (BossPhoto: his live rig knocked out, stars over the head) */
const defenderDef = (kind: BuildingKind, outfit?: string) => {
  const d = defendersOf(kind)[0];
  // in the yard's own clothes when it has them (the promzona's work clothes)
  return { id: outfit && hasBossRig(`${d.id}-${outfit}`) ? `${d.id}-${outfit}` : d.id, name: d.name, photo: {}, theme: { accent: "#e6b65a", a: "#3a2614" } } as unknown as BossDef;
};

interface RaidHit { weapon: string; damage: number; crit: boolean; count: number; left: number | null; readyAt: number | null; status: "active" | "won"; hp: number; hpMax: number;
  talentDamage: number; talentsGained: number;
  reward?: Granted; buildingTaken?: boolean; yardTaken?: boolean; takeGot?: Granted | null; yardGot?: Granted | null; clanXp?: number; influence?: number }
type Granted = Parameters<typeof GainLine>[0]["r"];

/**
 * The attack on a building: a brick wall over the whole screen, the room behind its window (the defenders will stand
 * there, animated like the bosses, behind the bars), the board under the window — the clan's wins and what a win gives;
 * «Атаковать» starts my fight, then the HP and the weapons (like a boss fight).
 */
export function RaidAttackScreen({ yard, building }: { yard: string; building: string }) {
  const { v, setV, load } = useRaids();
  usePageReady(!!v);
  const { state, act, busy, toast } = useGame();
  const router = useRouter();
  // the boss fight's kit: the weapons panel, «Топ» (my clan on this building) and «Инфо» (my hits)
  const [panel, setPanel] = useState(false);
  const [tab, setTab] = useState<"top" | "info" | null>(null);
  const [log, setLog] = useState<Hit[]>([]);
  const fightKey = v?.fight?.id;
  useEffect(() => { setLog([]); }, [fightKey]);
  // everything of a boss fight: the talents' counter, the crit banner, the weapons shelf, «ударить сейчас» for dollars
  const [talentDmg, setTalentDmg] = useState<number | null>(null);
  const [talentPop, setTalentPop] = useState(0);
  const [talentsOpen, setTalentsOpen] = useState(false);
  const [critPop, setCritPop] = useState(0);
  useEffect(() => preloadCritBanner(), []);
  const [shopOpen, setShopOpen] = useState(false);
  const [rushAsk, setRushAsk] = useState<{ id: string; name: string; left: number } | null>(null);
  const [fleeAsk, setFleeAsk] = useState(false);
  // the win: shown first, then «Во двор»
  const [won, setWon] = useState<RaidHit | null>(null);
  const [pops, setPops] = useState<{ id: number; text: string; crit: boolean }[]>([]);
  const [shake, setShake] = useState(0);
  // the defender flinches for a moment after each hit (the arena's "hit" / "ouch", like a boss)
  const [hitFx, setHitFx] = useState(false);
  // the weapon flies at him like at a boss; he flinches when it lands
  const { play, layer } = useFx(useCallback(() => {
    setHitFx(true);
    window.setTimeout(() => setHitFx(false), 420);
  }, []));
  // battle music while my fight for this building is on
  const fighting = !!(v?.fight && v.fight.building === building);
  useEffect(() => {
    if (!fighting) return;
    setMusicTrack("battle");
    return () => setMusicTrack("calm");
  }, [fighting]);
  // the fight's time is over: the server counts it lost — the screen goes back to the building
  const endsAt = v?.fight?.endsAt ?? null;
  useEffect(() => {
    if (!endsAt) return;
    const t = window.setTimeout(() => { void load(); }, Math.max(0, endsAt - Date.now()) + 1500);
    return () => window.clearTimeout(t);
  }, [endsAt, load]);
  const y = raidYardById(yard);
  const b = y?.buildings.find((x) => x.id === building);
  if (!y || !b) return null;
  const main = b.kind === "main";
  const r = buildingReward(y.n, b);
  const take = buildingTake(y.n, b);
  const prog = v?.yards.find((x) => x.id === y.id)?.buildings.find((x) => x.id === b.id);
  const fight = v?.fight && v.fight.building === b.id ? v.fight : null;
  const elsewhere = v?.fight && v.fight.building !== b.id ? v.fight : null;

  const start = async (mode: RaidMode) => {
    haptic.tap();
    if (await act("raid_start", { building: b.id, mode })) await load();
  };
  const hit = async (weapon: string, rush = false, pack = 1) => {
    if (!hitGapOk()) return;
    if (!v || !fight) return;
    const w = itemById(weapon);
    if (!w?.weapon) return;
    // like a boss fight: the pack is cut to what I have, the flying weapon shows the damage with my talents, the tray
    // counts down at once, and the taps are not held up by the server (no busy lock)
    const have = v.weapons.find((x) => x.id === weapon)?.qty ?? 0;
    const n = w.weapon.kind === "consumable" ? Math.max(1, Math.min(pack, have)) : 1;
    const est = weaponStats(state, w.id).damage * n;
    haptic.hit();
    weaponSfx(w.id, Math.min(1, Math.log10(Math.max(10, w.weapon.damage) / 10) / Math.log10(50)));
    play(weapon, est, w.weapon.action, true);
    if (w.weapon.kind === "consumable") setV((cur) => (cur ? { ...cur, weapons: cur.weapons.map((x) => (x.id === weapon ? { ...x, qty: Math.max(0, x.qty - n) } : x)) } : cur));
    let r2: RaidHit;
    try {
      r2 = (await api.action<RaidHit>("raid_attack", { weapon, count: n, idem: crypto.randomUUID(), ...(rush ? { rush: true } : {}) })).result;
    } catch (e) {
      if ((e as { code?: string }).code === "too_fast") return;
      haptic.err();
      toast(e instanceof Error ? e.message : "Не получилось", "err");
      void load();
      return;
    }
    // «Инфо»: my hits in this fight, the newest on top
    setLog((l) => [{ seq: Date.now() + Math.random(), playerId: state?.player.id ?? 0, name: state?.player.name ?? "", weapon, damage: r2.damage, phrase: 0, at: Date.now(), crit: r2.crit, count: r2.count }, ...l].slice(0, 150));
    if (r2.crit) { setCritPop(Date.now()); haptic.heavy(); /* no crit sound: only the weapon's own */ }
    setShake((x) => x + 1);
    const id = Date.now() + Math.random();
    // the flying weapon shows the damage; a crit also flashes its real number
    if (r2.crit) {
      setPops((p) => [...p.slice(-4), { id, text: `−${r2.damage.toLocaleString("ru-RU")}`, crit: true }]);
      window.setTimeout(() => setPops((p) => p.filter((x) => x.id !== id)), 1100);
    }
    setTalentDmg(r2.talentDamage);
    if (r2.talentsGained > 0) {
      haptic.ok();
      sfx("coin");
      toast(<span className="gain-line"><span className="gain"><Icon name="talent" size={26} />+{r2.talentsGained}</span></span>, "ok");
      setTalentPop(Date.now());
    }
    if (r2.status === "won") {
      haptic.big();
      sfx("victory");
      // the fight stays on the screen under the win window; the yard is loaded when the window is closed
      setV((cur) => (cur ? { ...cur, fight: cur.fight ? { ...cur.fight, hp: 0 } : cur.fight, weapons: cur.weapons.map((x) => (x.id === weapon ? { ...x, qty: r2.left ?? x.qty, readyAt: r2.readyAt ?? x.readyAt } : x)) } : cur));
      setWon(r2);
      return;
    }
    setV((cur) => (cur ? { ...cur, fight: cur.fight ? { ...cur.fight, hp: Math.min(cur.fight.hp, r2.hp) } : cur.fight, weapons: cur.weapons.map((x) => (x.id === weapon ? { ...x, qty: r2.left ?? x.qty, readyAt: r2.readyAt ?? x.readyAt } : x)) } : cur));
  };
  const flee = async () => {
    if (!fleeAsk) {
      setFleeAsk(true);
      window.setTimeout(() => setFleeAsk(false), 3000);
      return;
    }
    setFleeAsk(false);
    if (await act("raid_flee", {})) await load();
  };
  const closeShop = () => {
    setShopOpen(false);
    void load();
  };
  const toYard = async () => {
    setWon(null);
    await load();
    router.push(`/clans/raids/${y.id}`);
  };

  // the fight takes the whole screen like a boss fight: the building's room, the HP on top, the weapons at the bottom
  if (fight && v) {
    return (
      <div className="fit-page fight-page rd-fight">
        <div className="fight-bg" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={shake} className={shake ? "rd-hitbg" : ""} src={`${A}/${arenaOf(b.kind)}.webp`} alt="" draggable={false} />
        </div>
        <div className="fight-head">
          <Link href={`/clans/raids/${y.id}`} className="back-btn" aria-label="Во двор">‹</Link>
          <div className="grow" style={{ minWidth: 0 }}>
            <b className="display boss-name ellipsis">{BUILDING_NAMES[b.kind]}</b>
          </div>
          <span className="chip red">побед бригады: {prog?.wins ?? 0}/{prog?.need ?? "?"}</span>
        </div>
        <div className="arena full">
          <div className="arena-top">
            <Bar value={fight.hp} max={fight.hpMax} tone="health" height={24} label={`${fight.hp.toLocaleString("ru-RU")} / ${fight.hpMax.toLocaleString("ru-RU")}`} />
            {/* the fight's time, like a boss fight: the bar shortens as the 8 hours pass; over — the fight is lost */}
            {fight.endsAt && <FightTime endsAt={fight.endsAt} />}
          </div>
          {/* the building's defenders (RAID_DEFENDERS, tools/boss/assemble-*.py), down to the hips, boxing */}
          <div className={`arena-photo rd-defender-fight ${hitFx ? "hit ouch" : ""}`}>
            <Defenders kind={b.kind} hpShare={fight.hp / Math.max(1, fight.hpMax)} outfit={y.art} />
          </div>
          {layer}
          <div className="rd-pops">{pops.map((p) => <b key={p.id} className={`rd-pop ${p.crit ? "crit" : ""}`}>{p.text}{p.crit ? " КРИТ" : ""}</b>)}</div>
        </div>
        <div className="fight-bottom">
          {critPop > 0 && <CritBurn key={critPop} className="crit-burn" onDone={() => setCritPop(0)} />}
          <div className="row fight-bar">
            <TalentProgress dmg={talentDmg ?? state?.player.talentDamage ?? 0} pop={talentPop} share={(1 - fight.hp / Math.max(1, fight.hpMax)) * 100} onOpen={() => setTalentsOpen(true)} />
            <button type="button" className="btn sm gold fbtn-arms" onClick={() => { haptic.tap(); setPanel(true); }} aria-label="Оружие" title="Оружие в бою">
              <ItemArt id="rug-pull-gun" size={22} />
            </button>
            <span className="grow" />
            <button type="button" className={`btn sm red fbtn-flee ${fleeAsk ? "ask" : ""}`} onClick={flee} disabled={busy === "raid_flee" || !!won} aria-label={fleeAsk ? "Точно уйти?" : "Уйти"} title="Уйти">
              {fleeAsk ? <b>?</b> : <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h13" /><path d="M13 6l6 6-6 6" /></svg>}
            </button>
          </div>
          <FightTray slots={slotsOf(state)} tray={v.weapons} disabled={!!won} onHit={(id, n) => void hit(id, false, n)}
            onCooldown={(name, left, id) => { haptic.tap(); setRushAsk({ id, name, left }); }}
            onBuy={() => setShopOpen(true)} />
        </div>
        <BoostIcons />
        <button type="button" className="fside l" onClick={() => { haptic.tap(); setTab("top"); }}><span>Топ</span></button>
        <button type="button" className="fside r" onClick={() => { haptic.tap(); setTab("info"); }}><span>Инфо</span></button>
        {panel && <WeaponPanel tray={v.weapons} onClose={() => setPanel(false)} />}
        {tab === "top" && <SidePanel side="l" title="Топ клана по урону" onClose={() => setTab(null)}><TopList rows={fight.top ?? []} me={state?.player.id} /></SidePanel>}
        {tab === "info" && <SidePanel side="r" title="Мои удары" onClose={() => setTab(null)}><HitLog hits={log} /></SidePanel>}
        {shopOpen && <WeaponShopWindow onClose={closeShop} />}
        {rushAsk && (
          <Modal title={`${rushAsk.name} перезаряжается`} onClose={() => setRushAsk(null)}>
            <div className="col center" style={{ gap: 12, alignItems: "center" }}>
              <ItemArt id={rushAsk.id} size={72} />
              <span className="small center rush-q">Ещё {clock(rushAsk.left)}. Ударить сейчас за <span className="nowrap-ic"><Icon name={rushPrice(rushAsk.id).currency} size={14} /><b>{rushPrice(rushAsk.id).amount}</b>?</span> После удара — снова перезарядка.</span>
              <div className="row" style={{ gap: 8, width: "100%" }}>
                <button className="btn red grow" onClick={() => setRushAsk(null)}>Отмена</button>
                <button className="btn gold grow" disabled={(state?.wallet[rushPrice(rushAsk.id).currency] ?? 0) < rushPrice(rushAsk.id).amount}
                  onClick={() => { const id = rushAsk.id; setRushAsk(null); void hit(id, true); }}>
                  Ударить за <Icon name={rushPrice(rushAsk.id).currency} size={16} />{rushPrice(rushAsk.id).amount}
                </button>
              </div>
              {(state?.wallet[rushPrice(rushAsk.id).currency] ?? 0) < rushPrice(rushAsk.id).amount && <span className="tiny" style={{ color: "#ff8a9e" }}>Не хватает жетонов</span>}
            </div>
          </Modal>
        )}
        {talentsOpen && <TalentWindow onClose={() => setTalentsOpen(false)} />}
        {/* the win: the same card as after a boss — the beaten defender with the stamp, the rewards, «Забрать» → the yard */}
        {won && (
          <Modal onClose={() => void toYard()}>
            <div className="result-win">
              <div className="result-photo">
                <BossPhoto boss={defenderDef(b.kind, y.art)} round defeated />
              </div>
              <div className="display result-name">{won.yardTaken ? "Двор захвачен!" : won.buildingTaken ? `${BUILDING_NAMES[b.kind]} ${takenWord(b.kind)}!` : defendersOf(b.kind).map((d) => d.name).join(" и ")}</div>
              <div className="muted small">
                {won.yardTaken ? `Клан взял весь двор «${y.name}»` : won.buildingTaken ? "Здание теперь ваше" : <>Побед клана: <b style={{ color: "var(--ink)" }}>{(prog?.wins ?? 0) + 1}/{prog?.need ?? "?"}</b></>}
              </div>
              <div className="result-gains">
                <GainLine r={won.reward} size={30} />
                {won.takeGot && <GainLine r={won.takeGot} size={30} />}
                {won.yardGot && <GainLine r={won.yardGot} size={30} />}
              </div>
              {!!won.clanXp && <div className="rd-clan-xp"><Icon name="clan-xp" size={22} />Опыт клана <b className="num">+{won.clanXp.toLocaleString("ru-RU")}</b></div>}
              {!!won.influence && <div className="rd-clan-xp"><Icon name="influence" size={22} />Влияние <b className="num">+{won.influence.toLocaleString("ru-RU")}</b></div>}
              <button className="btn green big result-take" onClick={() => void toYard()}>Забрать</button>
            </div>
          </Modal>
        )}
      </div>
    );
  }

  return (
    <div className="fit-page rd-page rd-attack">
      <div className="rd-scene">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={shake} className={`rd-room ${shake ? "hit" : ""}`} src={`${A}/attack-room.webp`} alt="" draggable={false} />
        {/* he waits behind the window */}
        <div className="rd-defender"><div className="rd-defender-in"><Defenders kind={b.kind} outfit={y.art} /></div></div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="rd-map-bg rd-wall" src={`${A}/attack-wall.webp`} alt="" draggable={false} />
        <div className="rd-board">
          <b className="rd-board-t">{BUILDING_NAMES[b.kind]}</b>
          <span className="rd-board-w">Побед бригады: <b className="num">{prog?.wins ?? 0}/{prog?.need ?? y.wins}</b>{prog?.taken ? " — наше" : prog?.holder ? ` — держит «${prog.holder.name}»` : ""}</span>
          {/* all the rewards on the board: a win's (each fight) and the capture's (the clan's, when the building is taken) */}
          <span className="rd-board-r">
            <i className="rd-board-l">За победу</i>
            <span><Icon name="xp" size={22} /><b className="num">+{r.xp.toLocaleString("ru-RU")}</b></span>
            <span><Icon name="PAP" size={22} /><b className="num">+{r.pap.toLocaleString("ru-RU")}</b></span>
          </span>
          <span className="rd-board-r">
            <i className="rd-board-l">За захват</i>
            <span><Icon name="clan-xp" size={20} /><b className="num">+{take.clanXp.toLocaleString("ru-RU")}</b></span>
            <span><Icon name="influence" size={20} /><b className="num">+{take.influence.toLocaleString("ru-RU")}</b></span>
            <span><ItemArt id={flagId(y.n)} size={20} /><b className="num">+{take.flags}</b></span>
          </span>
        </div>
      </div>
      <div className="title-row rd-title">
        <Link href={`/clans/raids/${y.id}`} className="back-btn" aria-label="Во двор">‹</Link>
        <b>Лагерь №{y.n} · {BUILDING_NAMES[b.kind]}</b>
      </div>
      <div className="rd-attack-foot">
        {!v ? null : !v.clanId ? <span className="rd-attack-note">Лагеря — только для бригады</span>
          : elsewhere ? <span className="rd-attack-note">Ты уже в бою за другое здание</span>
          : prog?.taken ? <span className="rd-attack-note">Здание уже за бригадой</span>
          : prog?.shielded ? <span className="rd-attack-note">Здание под защитой — атаковать пока нельзя</span>
          : prog?.holder ? (
            // held by another clan: the building alone, or the building with its holders (more HP, more reward)
            <div className="row rd-attack-modes">
              <button type="button" className="btn gold grow" disabled={busy === "raid_start"} onClick={() => void start("active")}>{RAID_MODE_NAME.active}</button>
              <button type="button" className="btn gold grow" disabled={busy === "raid_start"} onClick={() => void start("cut")}>{RAID_MODE_NAME.cut}</button>
            </div>
          )
          : <button type="button" className="btn gold block rd-attack-go" disabled={busy === "raid_start"} onClick={() => void start("active")}>Атаковать</button>}
      </div>
    </div>
  );
}

type ClaimDone = { claim: number; building: string; yard: string; whole: boolean; clanXp: number; influence: number; flag: string; armbands: number; players: number };
/** «Подмяли здание!»: what the medal gave (the clan's experience, the influence, the armbands to each winner) */
function MedalWindow({ c, onClose }: { c: ClaimDone; onClose: () => void }) {
  const found = RAID_YARDS.flatMap((y) => y.buildings.map((b) => ({ y, b }))).find((x) => x.b.id === c.building);
  if (!found) return null;
  const { y, b } = found;
  return (
    <Modal title={c.whole ? "Лагерь наш!" : "Подмяли здание!"} onClose={onClose}>
      <div className="col center rd-medal">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="rd-medal-pic" src={`${A}/${y.art ? `${y.art}/` : ""}b-${b.pic ?? b.kind}.webp?v=${ART_V}`} alt="" draggable={false} />
        <b className="rd-medal-name">{c.whole ? y.name : BUILDING_NAMES[b.kind]}</b>
        <span className="rd-medal-r">
          <span><Icon name="clan-xp" size={22} /><b className="num">+{c.clanXp.toLocaleString("ru-RU")}</b></span>
          <span><Icon name="influence" size={22} /><b className="num">+{c.influence.toLocaleString("ru-RU")}</b></span>
          <span><ItemArt id={c.flag} size={22} /><b className="num">+{c.armbands}</b></span>
        </span>
        <span className="tiny muted">повязки — каждому из {c.players} бойцов</span>
        <button type="button" className="btn gold" onClick={onClose}>Продолжить</button>
      </div>
    </Modal>
  );
}

/** the barricade of the clan's building: its defense (to its camp's campDefMax: each CAMP_BREAK of it is one more win for the attackers), the protection's time
 *  left, and the five ways to fortify it */
function FortWindow({ v, buildingId, onDone, onClose }: { v: RaidsView; buildingId: string; onDone: (v: RaidsView) => void; onClose: () => void }) {
  const { act, busy, state } = useGame();
  const now = useNow();
  const found = RAID_YARDS.flatMap((y) => y.buildings.map((b) => ({ y, b }))).find((x) => x.b.id === buildingId);
  const bv = v.yards.flatMap((y) => y.buildings).find((x) => x.id === buildingId);
  if (!found || !bv) return null;
  const { y, b } = found;
  const defMax = campDefMax(y.n);
  const full = bv.defense >= defMax;
  const fort = async (kind: string) => {
    const r = await act<RaidsView & { defense: number; clanXp: number }>("raid_fort", { building: buildingId, kind });
    if (r) { haptic.ok(); onDone(r); }
  };
  return (
    <Modal title={BUILDING_NAMES[b.kind]} onClose={onClose}>
      <div className="col center rd-fort">
        <div className="rd-fort-bar"><Bar value={bv.defense} max={defMax} /><b className="num">{bv.defense.toLocaleString("ru-RU")}/{defMax.toLocaleString("ru-RU")}</b></div>
        {bv.protectUntil > now && <span className="small">Временная защита закончится через <b className="num">{clock(bv.protectUntil - now)}</b></span>}
        {full && <span className="small"><b>Укреплено полностью</b></span>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="rd-medal-pic" src={`${A}/${y.art ? `${y.art}/` : ""}b-${b.pic ?? b.kind}.webp?v=${ART_V}`} alt="" draggable={false} />
        <div className="rd-fort-row">
          {FORTS.map((f) => {
            const n = f.id === "rebar" ? v.rebar : null;
            return (
              <button key={f.id} type="button" className={`rd-fort-b f-${f.id}`} disabled={full || busy === "raid_fort" || (n !== null && n < 1) || (!!f.rub && (state?.wallet.RUB ?? 0) < f.rub)} onClick={() => void fort(f.id)}>
                <b className="rd-fort-n">{f.name}</b>
                <span className="tiny num">+{f.def}</span>
                {f.rub ? <span className="tiny num rd-fort-p"><Icon name="RUB" size={12} />{f.rub}</span> : f.perDay ? <span className="tiny">{f.perDay} в день</span> : <span className="tiny num">×{n}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
