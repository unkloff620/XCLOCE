"use client";
/*
 * The newcomer's first steps: not a slideshow — a short chain of real actions, each one a picture and a few words in a
 * small card at the bottom, with a pulsing ring and a bouncing arrow over the very thing to tap on the current screen.
 * A step is done when its action goes through (api.ts fires ACTION_EVENT), then the next one starts. At the end —
 * a gift (server: starter_gift, once; it also marks the "first-steps" help topic). Progress is kept on this device.
 */
import { uiZoom, zoomRect } from "./phone-mode.ts";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useGame } from "./store.tsx";
import { ACTION_EVENT, type GameState } from "./api.ts";
import { RewardChips } from "./ui.tsx";
import { sfx } from "./sound.ts";
import { haptic } from "./telegram.ts";
import { usedUrl } from "./preload.ts";
import { FIRST_STEPS_GIFT, FIRST_STEPS_OBSHAK } from "../content/home.ts";

const DONE_TOPIC = "first-steps";
/** «Пройти обучение заново»: Баба Зина from the start */
export const GUIDE_REPLAY = "xc-guide-replay";
const KEY = "xc-first-steps";
/** closed with × (or «Я уже всё знаю») before the gift: she waits behind a button on the home screen's left (the user 2026-12-02) */
const PAUSED = "xc-first-steps-paused";
export const GUIDE_RESUME = "xc-guide-resume";
export function firstStepsPaused(): boolean {
  try { return localStorage.getItem(PAUSED) === "1"; } catch { return false; }
}
function setPausedStore(on: boolean) {
  try { if (on) localStorage.setItem(PAUSED, "1"); else localStorage.removeItem(PAUSED); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event(GUIDE_RESUME + ":changed"));
}

/** where to point on a screen: the first rule whose path matches and whose element is on the page wins */
interface Aim { at: (path: string) => boolean; sel: string }
interface Step { id: string; title: string; say: string; pic: string; done: string[]; aims: Aim[]; talk?: boolean; /** what the step needs is given when it starts (server GUIDE_GIFTS) */ gift?: true }

/** the bottom-bar button to the screen — not while already on it (then the screen's own aims or nothing) */
const navTo = (label: string, path: string): Aim => ({ at: (p) => p !== path && !p.startsWith(path + "/"), sel: `.nav a[aria-label="${label}"]` });
/*
 * Баба Зина leads the newcomer: each step is her line in a bubble at the bottom. A «do» step waits for its action
 * (the ring and the arrow show where); a «talk» step is read and «Дальше» (its ring shows what she talks about).
 */
const STEPS: Step[] = [
  { id: "hi", talk: true, title: "Здорово, внучок!", say: "Я Баба Зина. В этом дворе я всё знаю: кто кому должен, где что лежит и почему Дацкоу сидит в холодильнике. Пройдём весь двор — я тебе на каждое дело и денег подкину.", pic: "", done: [], aims: [] },
  {
    id: "yard", title: "Подбери находку", say: "Начнём с простого. Во дворе вечно что-то валяется — иди во двор и подбери находку. Папиросы найдёшь — мне половину.", pic: "/assets/items/cigarette.webp", done: ["yard_pick"],
    aims: [{ at: (p) => p === "/yard", sel: ".yard-item" }, { at: (p) => p === "/yard", sel: ".yard-timer" }, navTo("Двор", "/yard")],
  },
  {
    id: "task", title: "Выполни задание", say: "Теперь работа. Зайди в подъезд — там задания для жильцов. Каждое тратит энергию, зато платит рублями и авторитетом.", pic: "/assets/yard/court-entrance.webp", done: ["task"],
    aims: [
      { at: (p) => p.startsWith("/locations/"), sel: ".lp-stop.now" },
      { at: (p) => p.startsWith("/locations/"), sel: ".lp-stop.open:not(.done)" },
      { at: (p) => p === "/locations", sel: ".lc.current" },
      { at: (p) => p === "/locations", sel: ".lc.ready > a, .lc:not(.locked)" },
      { at: (p) => p === "/yard", sel: ".yard-entrance" },
      navTo("Двор", "/yard"),
    ],
  },
  { id: "energy", talk: true, title: "Энергия", say: "Вот твоя энергия — она сверху. Кончилась — подожди, она сама копится. Или кофе выпей. Только не кружку за кружкой, как Петрович.", pic: "", done: [], aims: [{ at: () => true, sel: ".energy-chip" }] },
  {
    id: "master", gift: true, title: "Сходи к мастеру", say: "Мастера во дворе учат ремеслу. Держи папирос — купи у Сявы Гвоздя его детали и сделай шаг обучения. За науку он платит и детали подкидывает.", pic: "/assets/masters/m01.webp", done: ["master_step"],
    aims: [
      { at: (p) => p.startsWith("/masters/"), sel: ".ms-part:not(.have):not([disabled])" },
      { at: (p) => p.startsWith("/masters/"), sel: ".ms-do" },
      { at: (p) => p === "/masters", sel: ".ms-row" },
      { at: (p) => p === "/locations", sel: ".lp-tab2.at-m" },
      { at: (p) => p === "/yard", sel: ".yard-entrance" },
      navTo("Двор", "/yard"),
    ],
  },
  {
    id: "boss", title: "Ударь босса", say: "А теперь главное — боссы. Дацкоу опять в холодильнике заперся. Иди открой дверь и врежь ему — кулаком можно бесплатно.", pic: "/bosses/datsik/portrait.webp?v=2", done: ["attack"],
    aims: [
      { at: (p) => p.startsWith("/bosses/"), sel: ".fcell:not(.none):not(.cd)" },
      { at: (p) => p.startsWith("/bosses/"), sel: ".door-leaf:not([disabled])" },
      { at: (p) => p === "/bosses", sel: '.bcard[href="/bosses/datsik"]' },
      navTo("Забив", "/bosses"),
    ],
  },
  {
    id: "shop", gift: true, title: "Купи ножей", say: "Оружие покупают прямо в бою. Вот тебе рублей — нажми внизу на нож, которого нет, и купи себе ножей.", pic: "/assets/items/keyboard.webp", done: ["buy"],
    aims: [
      { at: () => true, sel: ".modal .btn.gold.block:not([disabled])" },
      { at: (p) => p.startsWith("/bosses/"), sel: ".fcell.none" },
      { at: (p) => p === "/bosses", sel: '.bcard[href="/bosses/datsik"]' },
      navTo("Забив", "/bosses"),
    ],
  },
  { id: "boss-talk", talk: true, title: "Оружие и пропуска", say: "Каждое оружие бьёт и уходит на перезарядку. Победишь босса — дадут пропуска к следующему. В «Пацанском» с боссов падают наколки, в «Блатном» — шмотки. А с Гаркуши и дальше — «Комбо»: угадай порядок ударов и получи награду.", pic: "", done: [], aims: [] },
  {
    id: "craft", gift: true, title: "Собери вещь", say: "Руки у тебя растут откуда надо? Держи деталей — собери в гараже «Палку с гвоздями». Вещи дают бонусы, если лежат в заныке.", pic: "/assets/items/craft-nail-bat.webp", done: ["craft_make"],
    aims: [
      { at: (p) => p === "/craft", sel: ".cf-ing-btn.go:not([disabled])" },
      { at: (p) => p === "/craft", sel: '.cf-card[data-id="craft-nail-bat"]' },
      navTo("Гараж", "/craft"),
    ],
  },
  {
    id: "look", title: "Приоденься", say: "Встречают по одёжке. Зайди домой, нажми на себя и переоденься — хоть причёску смени.", pic: "", done: ["look_set", "equip"],
    aims: [
      // in the wardrobe: «save» once something changed, else a hairstyle, else the «Внешность» tab
      { at: () => true, sel: ".sty-big.ok:not([disabled])" },
      { at: () => true, sel: ".sty-panel .hair-pick:not(.on)" },
      { at: () => true, sel: '.sty-side-tabs [aria-label="Изменить внешность"]:not(.on)' },
      { at: (p) => p === "/", sel: '[aria-label="Персонаж: гардероб"]' },
      navTo("Хата", "/"),
    ],
  },
  {
    id: "room", gift: true, title: "Обставь хату", say: "А сидишь ты на табуретке, как бедный родственник. Держи рублей — купи себе кресло в редакторе комнаты.", pic: "/assets/home/thumb/chair-1.webp", done: ["piece_buy", "room_buy"],
    aims: [{ at: () => true, sel: ".room-ed-info .btn.gold:not([disabled])" }, { at: (p) => p === "/", sel: '[aria-label="Персонаж: гардероб"]' }, navTo("Хата", "/")],
  },
  {
    id: "talent", gift: true, title: "Вложи талант", say: "Таланты даются за урон по боссам. Один я тебе дарю — вложи его в личном деле, в любое оружие.", pic: "", done: ["talent_up"],
    aims: [{ at: (p) => p.startsWith("/profile"), sel: ".tp-go:not([disabled])" }, { at: () => true, sel: ".hud-me" }],
  },
  {
    id: "zonk", title: "Брось кости", say: "Отдохни — сыграй в кости во дворе. Зонк — моя молодость! Первая игра за день бесплатная.", pic: "/assets/yard/game-zonk.webp", done: ["game_start", "zonk_move"],
    aims: [
      { at: (p) => p === "/yard", sel: ".zb-lvl:not([disabled])" },
      { at: (p) => p === "/yard", sel: '.game-tile[data-game="zonk"]' },
      { at: (p) => p === "/yard", sel: ".yard-table" },
      navTo("Двор", "/yard"),
    ],
  },
  {
    id: "bandit", title: "Крутани автомат", say: "Во дворе стоит «Бандитский фарт». Пару раз в день он крутится бесплатно — попробуй, вдруг повезёт.", pic: "", done: ["bandit_spin"],
    aims: [{ at: (p) => p === "/yard/bandit", sel: ".bd-spin:not([disabled])" }, { at: (p) => p === "/yard", sel: ".yard-bandit" }, navTo("Двор", "/yard")],
  },
  { id: "menu", talk: true, title: "Задания", say: "В меню дома — задания дня и «Делюги»: по заданию на каждый день месяца. Заходи каждый день, я проверю. У меня всё записано.", pic: "", done: [], aims: [{ at: (p) => p === "/", sel: '[aria-label="Меню"]' }] },
  { id: "clans", talk: true, title: "Кланы", say: "А с кланом боссов бить веселее, и дворы захватывать. Вступай — это как семья, только с бицухой.", pic: "", done: [], aims: [{ at: () => true, sel: '.nav a[aria-label="Банда"]' }] },
];

/** a newcomer who has not finished (or skipped) the first steps — players who saw the old tour are not newcomers */
export function firstStepsPending(state: GameState | null, started = false): boolean {
  // the level only decides who STARTS them: the steps themselves give authority (a newcomer is level 4–5 by the wardrobe),
  // and once begun she stays to the end and the gift (it vanished at level 4 and the «общак» was never given — the user 2026-12-02)
  return !!state && (state.player.level <= 3 || started) && !state.helpSeen.includes(DONE_TOPIC) && !state.helpSeen.includes("tutorial");
}

/** the steps were begun on this device (past the first one) */
export function firstStepsStarted(): boolean {
  return readStep() > 0;
}

function readStep(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v > 0 ? Math.min(v, STEPS.length) : 0;
  } catch {
    return 0;
  }
}
function writeStep(n: number) {
  try {
    localStorage.setItem(KEY, String(n));
  } catch {
    /* storage blocked: progress lasts this session */
  }
}

/** the element to point at now: re-checked often, screens and windows come and go */
function useAim(aims: Aim[] | null, path: string) {
  const [r, setR] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!aims) return setR(null);
    const find = () => {
      for (const a of aims) {
        if (!a.at(path)) continue;
        const all = Array.from(document.querySelectorAll(a.sel)).filter((e) => {
          const b = e.getBoundingClientRect();
          return b.width > 0 && b.height > 0;
        });
        // the one a finger can really reach first (not under the leaders strip or the step card)
        const reachable = (e: Element) => {
          const b = e.getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          return !!hit && (hit === e || e.contains(hit));
        };
        const el = all.find(reachable) ?? all[0];
        if (el) {
          const b = zoomRect(el.getBoundingClientRect());
          setR((old) => (old && Math.abs(old.left - b.left) < 1 && Math.abs(old.top - b.top) < 1 && Math.abs(old.width - b.width) < 1 ? old : b));
          return;
        }
      }
      setR(null);
    };
    find();
    const t = setInterval(find, 400);
    window.addEventListener("resize", find);
    return () => {
      clearInterval(t);
      window.removeEventListener("resize", find);
    };
  }, [aims, path]);
  return r;
}

export function FirstSteps() {
  const { state, act, busy } = useGame();
  const path = usePathname();
  const [mounted, setMounted] = useState(false);
  // -1: the welcome card; 0…n-1: the steps; n: the gift
  const [i, setI] = useState(-1);
  const [cheer, setCheer] = useState(false);
  // «Пройти обучение заново» (the profile settings) shows her again, for anyone
  const [replay, setReplay] = useState(false);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const pending = mounted && ((!paused && firstStepsPending(state, started || i >= 0)) || replay);
  // the gift was taken already (a replay): the end only says goodbye
  const gifted = !!state?.helpSeen.includes(DONE_TOPIC);
  useEffect(() => {
    setMounted(true);
    const k = readStep();
    if (k > 0) { setI(k); setStarted(true); }
    setPaused(firstStepsPaused());
    const again = () => { setI(-1); writeStep(0); setReplay(true); };
    // the button on the home screen: on from the step she was closed at
    const resume = () => { setPausedStore(false); setPaused(false); const n = readStep(); setI(n > 0 ? n : 0); setStarted(true); };
    window.addEventListener(GUIDE_REPLAY, again);
    window.addEventListener(GUIDE_RESUME, resume);
    return () => { window.removeEventListener(GUIDE_REPLAY, again); window.removeEventListener(GUIDE_RESUME, resume); };
  }, []);

  // a step's action went through: a short cheer, then the next step
  useEffect(() => {
    if (!pending || i < 0 || i >= STEPS.length) return;
    const on = (e: Event) => {
      const type = (e as CustomEvent<string>).detail;
      if (STEPS[i].talk || !STEPS[i].done.includes(type)) return;
      haptic.ok();
      sfx("levelup");
      setCheer(true);
      setTimeout(() => {
        setCheer(false);
        setI((k) => {
          writeStep(k + 1);
          return k + 1;
        });
      }, 1300);
    };
    window.addEventListener(ACTION_EVENT, on);
    return () => window.removeEventListener(ACTION_EVENT, on);
  }, [pending, i]);

  const step = i >= 0 && i < STEPS.length ? STEPS[i] : null;
  // a step that needs money or parts: Зина gives them when it starts (once; the server keeps track)
  const [given, setGiven] = useState<{ id: string; reward: unknown } | null>(null);
  useEffect(() => {
    if (!pending || !step?.gift) return;
    let alive = true;
    void act<{ reward: unknown }>("guide_step", { step: step.id }, undefined, true).then((r) => { if (alive && r?.reward) setGiven({ id: step.id, reward: r.reward }); });
    return () => { alive = false; };
  }, [pending, step?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const rect = useAim(pending && step && !cheer ? step.aims : null, path);
  // in a fight the bottom is all buttons (the weapons, «Уйти», the boosts): Зина talks from the top there
  // in the wardrobe the bottom is its panel and the hero's middle its tabs: she sits up over the HUD there
  const [onFight, setOnFight] = useState(false);
  const [onWardrobe, setOnWardrobe] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const check = () => { setOnFight(!!document.querySelector(".fight-bottom")); setOnWardrobe(!!document.querySelector(".sty-panel")); };
    check();
    const t = setInterval(check, 400);
    return () => clearInterval(t);
  }, [pending, path]);
  if (!pending) return null;

  // closed before the gift: not finished — the step is kept and a button on the home screen brings her back
  // (a replay, the gift taken long ago, just ends)
  const skip = () => {
    haptic.tap();
    if (replay || gifted) { setReplay(false); writeStep(0); return; }
    writeStep(Math.max(0, i));
    setPausedStore(true);
    setPaused(true);
  };
  const next = () => {
    haptic.tap();
    sfx("step");
    setI((k) => {
      writeStep(k + 1);
      return k + 1;
    });
  };
  const done = () => {
    haptic.tap();
    setReplay(false);
    writeStep(0);
  };
  const start = () => {
    haptic.tap();
    sfx("step");
    setI(0);
    writeStep(0);
  };
  const gift = async () => {
    const r = await act("starter_gift", {}, "Подарок получен!");
    if (r) { haptic.big(); writeStep(0); setReplay(false); setPausedStore(false); }
  };

  const dots = <div className="fs-dots" aria-hidden="true">{STEPS.map((s, k) => <i key={s.id} className={k < i ? "done" : k === i ? "on" : ""} />)}</div>;

  return createPortal(
    <>
      {/* the welcome: Баба Зина */}
      {i < 0 && (
        <div className="fs-back" role="dialog" aria-modal="true" aria-label="Обучение">
          <div className="fs-hello zn-hello">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="zn-big" src="/assets/guide/zina.webp?v=1" alt="Баба Зина" draggable={false} />
            <b className="display fs-hello-t">Баба Зина</b>
            {/* a replay (the gift was taken once already): she shows the yard again, nothing is promised — the gifts and the «общак» are once a player */}
            {gifted ? <p className="zn-hello-t">Опять ты? Ну пойдём, покажу ещё разок, что тут к чему. Подарочки я уже давала — второй раз не положено.</p> : (
              <>
                <p className="zn-hello-t">Ты новенький? Вижу, что новенький. Пойдём, покажу тебе весь двор — на каждое дело денег дам, а в конце подарочек и «Пацанский общак» на неделю.</p>
                <div className="fs-hello-gift">
                  <span className="tiny muted">в конце — подарок</span>
                  <RewardChips r={FIRST_STEPS_GIFT} size={16} />
                  <span className="tiny">+ Пацанский общак на {FIRST_STEPS_OBSHAK.days} дней</span>
                </div>
              </>
            )}
            <button className="btn gold big block" onClick={start}>Пойдём, Баба Зина!</button>
            <button className="fs-skip" onClick={skip}>Я уже всё знаю</button>
          </div>
        </div>
      )}

      {/* a step: the ring and the arrow over the thing to tap */}
      {step && rect && !cheer && (
        <div className="fs-aim" aria-hidden="true" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }}>
          <svg className="fs-arrow" viewBox="0 0 40 48" width="40" height="48">
            <path d="M20 46 L4 26 H13 V4 H27 V26 H36 Z" fill="#ffd25a" stroke="#2e1c00" strokeWidth="3" strokeLinejoin="round" />
          </svg>
        </div>
      )}
      {step && (
        <div className={`zn-card ${cheer ? "cheer" : ""} ${(rect && rect.bottom > (window.innerHeight / uiZoom()) * 0.55) || onFight || onWardrobe ? "top" : ""} ${onWardrobe ? "high" : ""}`} key={step.id}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="zn-face" src="/assets/guide/zina.webp?v=1" alt="" draggable={false} />
          <div className="zn-bubble">
            <b className="display zn-title">{cheer ? "Молодец, внучок!" : step.title}</b>
            <p className="zn-say">{cheer ? "Вот видишь — всё получается. Идём дальше." : step.say}</p>
            {!cheer && given?.id === step.id && <div className="zn-given"><RewardChips r={given.reward as Parameters<typeof RewardChips>[0]["r"]} size={14} /></div>}
            <div className="zn-foot">
              {dots}
              {step.talk && !cheer && <button className="btn gold sm" onClick={next}>Дальше ›</button>}
            </div>
          </div>
          {!cheer && <button className="fs-x" onClick={skip} aria-label="Закрыть обучение">×</button>}
        </div>
      )}

      {/* done: the gift */}
      {i >= STEPS.length && (
        <div className="fs-back" role="dialog" aria-modal="true" aria-label="Подарок">
          <div className="fs-hello fs-done">
            <div className="fs-boom" aria-hidden="true">{Array.from({ length: 12 }, (_, k) => <i key={k} style={{ ["--k" as string]: k }} />)}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="zn-big small" src="/assets/guide/zina.webp?v=1" alt="" draggable={false} />
            <b className="display fs-hello-t">Ты в теме!</b>
            {gifted ? <p className="zn-hello-t">Вот и весь двор. Дальше сам — ты уже в теме.</p>
              : <p className="zn-hello-t">Держи подарочек и «Пацанский общак» на неделю — иглой бей боссов каждый день. А ещё у меня для тебя задания на 3 дня — кнопка «Новичок» на главном экране. Сделаешь — озолочу!</p>}
            {gifted ? <button className="btn gold big block" onClick={done}>Играть</button> : (
              <>
                <RewardChips r={FIRST_STEPS_GIFT} size={18} />
                <button className="btn gold big block" disabled={busy === "starter_gift"} onClick={gift}>Забрать подарок</button>
              </>
            )}
          </div>
        </div>
      )}
    </>,
    document.body,
  );
}

/** the home screen's left: Баба Зина waits there while her steps were closed before the gift */
export function GuideResumeButton() {
  const { state } = useGame();
  const [on, setOn] = useState(false);
  useEffect(() => {
    const check = () => setOn(firstStepsPaused());
    check();
    window.addEventListener(GUIDE_RESUME + ":changed", check);
    return () => window.removeEventListener(GUIDE_RESUME + ":changed", check);
  }, []);
  if (!on || !firstStepsPending(state, true)) return null;
  return (
    <button type="button" className="menu-toggle event-toggle glow" onClick={() => { haptic.tap(); window.dispatchEvent(new Event(GUIDE_RESUME)); }} aria-label="Обучение: продолжить" title="Баба Зина: продолжить обучение и забрать подарок">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/assets/guide/zina-face.webp?v=1" alt="" draggable={false} />
      <span className="event-tag">ОБУЧЕНИЕ</span>
      <i className="side-dot" />
    </button>
  );
}
