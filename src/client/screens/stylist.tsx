"use client";
import { ROOM_SIDE, type RoomTab } from "./decorator.tsx";
import { Icon } from "../art/icons.tsx";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useGame } from "../store.tsx";
import { ItemArt } from "../art/items.tsx";
import { ITEMS, weaponById, type Slot } from "../../content/items.ts";
import { HAIR_COLORS, HAIR_STYLES, type Look } from "../../content/home.ts";
import { haptic } from "../telegram.ts";
import { sfx } from "../sound.ts";
import { HeadArt, type RigEdit } from "../art/rig.tsx";
import { ART_VER } from "../preload.ts";
import { TATTOO_SETS, setBonusText, setBonusList, partBonus, TATTOO_ZONE_NAME, tattooSource, oneTattooPerZone, tattooZone } from "../../content/tattoos.ts";
import { BOSSES, bossById, unlockBossOf } from "../../content/bosses.ts";
import { OFFERS } from "../../content/shop.ts";
import { money } from "../format.ts";

/*
 * The hero editor right on the home screen: the room and every button go grey, only the hero keeps his colours,
 * and his parts get gold outlines. You tap a part of the hero himself and its menu opens below (the chosen part
 * glows brighter). Two modes:
 *   «Вещи» — the head → hats, the neck → chains, the torso → tops, the legs → bottoms, the feet → shoes, the hand →
 *            things held in it;
 *   «Тело» — every place on its own: the head (hair), the eyes (effects from bosses, later), the mouth (later), the
 *            torso, each shoulder, each forearm, the hand, each leg — the tattoos of that place (they will drop from
 *            bosses). The skin tone and the eye colour are set in the profile («Внешность»).
 * Everything is a preview until «Сохранить»: then the changed slots are put on / taken off and the look is saved.
 */

export interface StyleDraft {
  look: Look;
  worn: Record<string, string>;
  /** «Наколки»: the clothes hidden for a look at the ink (only the preview — nothing is taken off) */
  bare?: boolean;
}
/** the slots hidden by «Без одежды» in the tattoo tab: what covers the skin */
export const BARE_HIDES: string[] = ["HEAD", "ACCESSORY", "SHIRT", "PANTS", "SHOES"];

const CLOTHES: Slot[] = ["HEAD", "FACE", "MOUTH", "TEETH", "ACCESSORY", "SHIRT", "PANTS", "SHOES", "HAND", "SPECIAL"];
/** the slots that share one place on the hero (the mouth: a cigarette and the teeth; the shoulder: the top and the raven) — a small switch over their things */
const SHARED: Partial<Record<Slot, Slot[]>> = { MOUTH: ["MOUTH", "TEETH"], TEETH: ["MOUTH", "TEETH"], SHIRT: ["SHIRT", "SPECIAL"], SPECIAL: ["SHIRT", "SPECIAL"] };
const SHORT_PART: Record<string, string> = { HEAD: "Голова", FACE: "Лицо", MOUTH: "Рот", TEETH: "Зубы", ACCESSORY: "Шея", SHIRT: "Верх", PANTS: "Низ", SHOES: "Обувь", HAND: "Кисть", SPECIAL: "Плечо" };
// «левое / правое» — as seen on the screen

/** the picture on each room button in the hero editor */
const ROOM_THUMB: Record<string, string> = { chair: "chair-1" };

export function Stylist({ draft, setDraft, onClose, focus, setFocus, onRoom }: {
  draft: StyleDraft; setDraft: (d: StyleDraft) => void; onClose: () => void; focus: RigEdit; setFocus: (f: RigEdit) => void;
  /** the room things (the chair): a tap opens the room editor on that one */
  onRoom?: (tab: RoomTab) => void;
}) {
  const { state, act, busy } = useGame();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // «Наколки»: the tattoos tab (the hero is picked by body parts there too; no part — every tattoo)
  const [inkSet, setInkSet] = useState<string | null>(null);
  // a thing not owned yet, tapped once: tried on (not saved) — the second tap buys it
  const [trying, setTrying] = useState<string | null>(null);
  if (!state) return null;
  const mode = focus.mode;
  // the tab follows the focus (kept in home.tsx): the editor opened again, or back from the room editor, is on the same tab
  const inkTab = mode === "ink";
  const part = focus.part;
  const setMode = (m: "items" | "body") => {
    haptic.tap();
    setFocus({ mode: m, part: m === "items" ? "SHIRT" : "HEAD" });
  };
  const openInk = () => {
    haptic.tap();
    setFocus({ mode: "ink", part: null, back: focus.back });
  };
  // the rotate button: the hero turns his back (the back's tattoo places) and back again; the clothes or the chair turn him round too
  const turn = () => {
    haptic.tap();
    if (focus.back) return setFocus({ ...focus, part: null, back: false });
    setInkSet(null);
    setFocus({ mode: "ink", part: null, back: true });
  };
  const owned = new Set(state.inventory.map((i) => i.id));
  // the event's sets (boss "heist", «Взлом») stay out of sight until the event starts or a piece is owned
  // the wheel's sets (boss "fortune") — once the wheel is in the yard for the player
  const SETS = TATTOO_SETS.filter((s) => (s.boss !== "heist" || !!state.heist) && (s.boss !== "fortune" || !!state.fortune?.on) && s.boss !== "zarub" || s.pieces.some((p) => owned.has(p.id)));
  const slot = mode === "items" && part && (CLOTHES as string[]).includes(part) ? (part as Slot) : null;
  const items = slot ? ITEMS.filter((i) => i.slot === slot && owned.has(i.id)) : [];
  // the rest of the slot's things: sold in the shop (a boss's thing — once it dropped) with a price, the others locked
  const info = (d: (typeof ITEMS)[number]) => {
    const offer = OFFERS.find((o) => o.section === "clothing" && o.give.item === d.id && !o.give.energy);
    const boss = unlockBossOf(d.id);
    const open = !!offer && (!boss || !!state.unlocks?.includes(d.id));
    const from = (d.sources ?? []).filter((x) => x !== "Магазин");
    const bossName = boss?.name ?? /^Победа:\s*([^(]+)/.exec(from.find((x) => x.startsWith("Победа")) ?? "")?.[1]?.trim();
    const why = bossName ? `с босса ${bossName}` : from.some((x) => x.includes("Ящик")) ? "из Ящика ништяков" : from[0]?.toLowerCase() ?? "скоро";
    return { d, offer: open ? offer! : null, why };
  };
  const others = slot ? ITEMS.filter((i) => i.slot === slot && !owned.has(i.id) && !i.weapon).map(info).sort((a, b) => Number(!!b.offer) - Number(!!a.offer)) : [];
  // the set of the thing worn in the chosen slot (a boss's things): the panel over the list shows the rest of it
  const setBoss = slot && draft.worn[slot] ? BOSSES.find((b) => b.wear?.items.includes(draft.worn[slot]!)) ?? null : null;
  const setItems = setBoss ? setBoss.wear!.items.map((id) => ITEMS.find((i) => i.id === id)).filter((i): i is (typeof ITEMS)[number] => !!i?.slot && (CLOTHES as string[]).includes(i.slot)) : [];
  const now = state.look.equipped;
  const lookChanged = JSON.stringify(draft.look) !== JSON.stringify(state.look.body);
  // a thing only tried on (not bought) is not saved: that slot keeps what is worn now
  const slotsChanged = CLOTHES.filter((s) => (draft.worn[s] ?? null) !== (now[s] ?? null) && (!draft.worn[s] || owned.has(draft.worn[s]!)));
  const changed = lookChanged || slotsChanged.length > 0;

  const wear = (id: string | null, to: Slot | null = slot) => {
    const slot = to;
    if (!slot) return;
    haptic.tap();
    if (!id || owned.has(id)) setTrying(null);
    const worn = { ...draft.worn };
    if (id) worn[slot] = id;
    else delete worn[slot];
    setDraft({ ...draft, worn });
    // a thing put on: the rustle of clothes (the button's «тык» is left out — data-nosfx on the items)
    if (id && id !== draft.worn[slot]) sfx("wear");
  };
  const patch = (p: Partial<Look>) => {
    haptic.tap();
    setDraft({ ...draft, look: { ...draft.look, ...p } });
  };
  const tryOrBuy = async (id: string, offerId: string) => {
    if (trying !== id) {
      wear(id, ITEMS.find((i) => i.id === id)?.slot ?? slot);
      setTrying(id);
      return;
    }
    const name = ITEMS.find((i) => i.id === id)?.name ?? id;
    const r = await act("buy", { offerId, idem: crypto.randomUUID() }, `Куплено: ${name}`);
    if (r !== null) {
      haptic.ok();
      setTrying(null);
    }
  };
  const save = async () => {
    // a second tap while saving does nothing (the state flag comes a render late)
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    let ok = true;
    for (const s of slotsChanged) {
      const id = draft.worn[s];
      // one sound for the whole save (each put-on thing played its own, on top of each other)
      const r = await act(id ? "equip" : "unequip", id ? { itemId: id } : { slot: s }, undefined, true);
      if (r === null) ok = false;
    }
    if (lookChanged) {
      const r = await act("look_set", { ...draft.look }, undefined, true);
      if (r === null) ok = false;
    }
    setSaving(false);
    savingRef.current = false;
    if (ok) {
      haptic.ok();
      sfx(slotsChanged.some((x) => draft.worn[x]) ? "wear" : "tap");
      onClose();
    }
  };

  // tattoos: one per place on the body — inking one replaces whatever was in that place (another set's piece)
  const inked = new Set(draft.look.tattoos ?? []);
  const setInk = (next: string[]) => patch({ tattoos: oneTattooPerZone(next) });
  const toggleInk = (id: string) => {
    if (!owned.has(id)) return;
    if (inked.has(id)) setInk([...inked].filter((t) => t !== id));
    else {
      setInk([...[...inked].filter((t) => tattooZone(t) !== tattooZone(id)), id]);
      sfx("ink");
    }
  };
  const piece = (s: (typeof TATTOO_SETS)[number], p: (typeof TATTOO_SETS)[number]["pieces"][number]) => {
    const have = owned.has(p.id);
    return (
      <button key={p.id} data-nosfx className={`sty-item rar-epic ink-item ${inked.has(p.id) ? "on" : ""} ${have ? "" : "locked"}`} onClick={() => toggleInk(p.id)} disabled={!have}
        title={have ? (inked.has(p.id) ? "Свести" : "Набить") : `Выпадает ${tattooSource(s, (b) => bossById(b)?.name)}`}>
        <ItemArt id={p.id} size={46} />
        <span className="sty-item-name">{have ? p.name : "???"}</span>
        {!have && <img className="ink-chain" src="/assets/ui/chain-lock.webp" alt="" draggable={false} />}
        {inked.has(p.id) && <i className="ink-on" aria-hidden="true">✓</i>}
      </button>
    );
  };
  // «Наколки»: a place picked on the body — every set's piece for that place; otherwise the sets like an inventory
  // (a set opens to its pieces: dropped ones in colour, the rest grey)
  const zone = inkTab && part && TATTOO_ZONE_NAME[part] ? part : null;
  const openSet = SETS.find((s) => s.id === inkSet) ?? null;
  const zoneView = zone ? (() => {
    const list = SETS.map((s) => ({ s, p: s.pieces.find((x) => tattooZone(x.id) === zone) })).filter((x) => x.p);
    const mineN = list.filter((x) => owned.has(x.p!.id)).length;
    return (
      <div className="ink-open">
        <div className="ink-open-head">
          <button type="button" className="btn gold sm" onClick={() => { haptic.tap(); setFocus({ ...focus, part: null }); }}>‹</button>
          <span className="grow ink-open-t">
            <b>Место: {TATTOO_ZONE_NAME[zone]} <span className="num">{mineN}/{list.length}</span></b>
            <small>Сюда можно набить одну наколку — из любого сета. Новая заменит старую.</small>
          </span>
          {[...inked].some((t) => tattooZone(t) === zone) && (
            <button type="button" className="btn red sm" onClick={() => setInk([...inked].filter((t) => tattooZone(t) !== zone))}>Свести</button>
          )}
        </div>
        <div className="ink-grid">{list.map(({ s, p }) => piece(s, p!))}</div>
      </div>
    );
  })() : null;
  const inkView = zoneView ?? (openSet ? (() => {
    const mine = openSet.pieces.filter((p) => owned.has(p.id));
    const all = mine.length > 0 && mine.every((p) => inked.has(p.id));
    return (
      <div className="ink-open">
        <div className="ink-open-head">
          <button type="button" className="btn gold sm" onClick={() => { haptic.tap(); setInkSet(null); }}>‹</button>
          <span className="grow ink-open-t">
            <b>«{openSet.name}» <span className="num">{mine.length}/{openSet.pieces.length}</span></b>
            <small>Падает {tattooSource(openSet, (b) => bossById(b)?.name)} · весь сет: {setBonusText(openSet, (id) => weaponById(id)?.name)} · сейчас: {setBonusList(openSet).map((b) => `+${partBonus(b.damage, mine.length, openSet.pieces.length)}`).join(", ")}</small>
          </span>
          {all ? (
            <button type="button" className="btn red sm" onClick={() => setInk([...inked].filter((t) => !openSet.pieces.some((p) => p.id === t)))}>Свести все</button>
          ) : (
            <button type="button" className="btn gold sm" disabled={!mine.length} data-nosfx onClick={() => { setInk([...inked, ...mine.map((p) => p.id)]); sfx("ink"); }}>Набить все</button>
          )}
        </div>
        <div className="ink-grid">{openSet.pieces.map((p) => piece(openSet, p))}</div>
      </div>
    );
  })() : (
    <div className="ink-sets">
      <span className="ink-hint tiny">Нажми на место на теле — покажу, что туда можно набить. Или открой сет.</span>
      {SETS.map((s) => {
        const got = s.pieces.filter((p) => owned.has(p.id)).length;
        return (
          <button type="button" key={s.id} className={`ink-set ${got === s.pieces.length ? "done" : ""} ${got ? "" : "locked"}`} onClick={() => { haptic.tap(); setInkSet(s.id); setFocus({ ...focus, part: null }); }}
            title={`«${s.name}» · ${tattooSource(s, (b) => bossById(b)?.name)}`}>
            {/* the set's main picture fills the tile; its name on top (two lines at most), the count bottom right */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="ink-set-pic" src={`/assets/hero/tattoo/set-${s.id}.webp?v=${ART_VER.tattoo}`} alt="" draggable={false} />
            <span className="ink-set-name">{s.name}</span>
            <span className="ink-set-n num">{got}/{s.pieces.length}</span>
            {!got && <img className="ink-chain" src="/assets/ui/chain-lock.webp" alt="" draggable={false} />}
          </button>
        );
      })}
    </div>
  ));
  let body: ReactNode;
  if (inkTab) {
    body = inkView;
  } else if (mode === "body") {
    // «Внешность»: the hairstyle (a picture of the head with it) and the hair colour
    body = (
      <>
        <div className="sty-row">
          <span className="tiny muted">Причёска</span>
          <div className="hair-picks">
            {HAIR_STYLES.map((h) => (
              <button key={h.id} type="button" className={`hair-pick ${draft.look.hair === h.id ? "on" : ""}`} onClick={() => patch({ hair: h.id })} aria-label={h.name} title={h.name}>
                <HeadArt look={{ ...draft.look, hair: h.id, tattoos: [] }} size={48} />
              </button>
            ))}
          </div>
        </div>
        {draft.look.hair !== "bald" && (
          <div className="sty-row">
            <span className="tiny muted">Волосы</span>
            <div className="sty-opts">
              {HAIR_COLORS.map((c, i) => (
                <button key={c} className={`swatch ${draft.look.hairColor === i ? "on" : ""}`} style={{ background: c }} onClick={() => patch({ hairColor: i })} aria-label={`цвет волос ${i + 1}`} />
              ))}
            </div>
          </div>
        )}
      </>
    );
  } else if (!part) {
    body = <div className="sty-hint">Нажми на персонажа — выбери, что изменить</div>;
  } else if (slot) {
    // the thing tried on (not owned): its name and «Купить» (or where it comes from)
    const tryDef = trying && !owned.has(trying) ? ITEMS.find((i) => i.id === trying) : undefined;
    const tried = tryDef?.slot && draft.worn[tryDef.slot] === trying ? info(tryDef) : null;
    const shared = SHARED[slot];
    body = (
      <>
      {setBoss && setItems.length > 1 && (
        // the rest of the worn thing's set: slides out over the list
        <div className="sty-set" key={setBoss.id}>
          <b className="sty-set-name">{setBoss.name} <span className="num">{setItems.filter((i) => owned.has(i.id)).length}/{setItems.length}</span></b>
          <div className="sty-set-row">
            {setItems.map((d) => {
              const on = draft.worn[d.slot!] === d.id;
              const have = owned.has(d.id);
              const x = have ? null : info(d);
              return (
                <button key={d.id} type="button" data-nosfx className={`sty-set-item rar-${d.rarity} ${on ? "on" : ""} ${have ? "" : "locked"}`} title={have ? d.name : `${d.name}: ${x!.offer ? "примерить" : x!.why}`}
                  onClick={() => { if (have) wear(on ? null : d.id, d.slot!); else if (x!.offer) void tryOrBuy(d.id, x!.offer.id); else { wear(d.id, d.slot!); setTrying(d.id); } }}>
                  <ItemArt id={d.id} size={34} />
                  {!have && <img className="ink-chain" src="/assets/ui/chain-lock.webp" alt="" draggable={false} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {shared && (
        <div className="sty-shared">
          {shared.map((x) => (
            <button key={x} type="button" className={`btn sm ${x === slot ? "gold" : ""}`} onClick={() => { haptic.tap(); setFocus({ ...focus, mode: "items", part: x }); }}>{SHORT_PART[x]}</button>
          ))}
        </div>
      )}
      {tried && (
        <div className="sty-trybar">
          <ItemArt id={tried.d.id} size={30} />
          <span className="grow sty-trybar-name"><b>{tried.d.name}</b><span className="tiny">примерка</span></span>
          {tried.offer ? (
            <button type="button" className="btn sm gold" disabled={busy === "buy"} onClick={() => void tryOrBuy(tried.d.id, tried.offer!.id)}>
              Купить <Icon name={tried.offer.price.currency} size={14} />{money(tried.offer.price.currency, tried.offer.price.amount)}
            </button>
          ) : <span className="sty-why">🔒 {tried.why}</span>}
        </div>
      )}
      <div className="sty-strip sty-grid">
        <button className={`sty-item none ${!draft.worn[slot] ? "on" : ""}`} onClick={() => wear(null)}>
          <span className="sty-plus" aria-hidden="true">∅</span>
          <span className="sty-item-name">{slot === "HAND" ? "Обычная" : "Ничего"}</span>
        </button>
        {items.map((i) => (
          <button key={i.id} data-nosfx className={`sty-item rar-${i.rarity} ${draft.worn[slot] === i.id ? "on" : ""}`} onClick={() => wear(i.id)}>
            <ItemArt id={i.id} size={46} />
            <span className="sty-item-name">{i.name}</span>
          </button>
        ))}
        {others.map(({ d, offer, why }) => offer ? (
          <button key={d.id} className={`sty-item rar-${d.rarity} sty-buy ${draft.worn[slot] === d.id ? "on" : ""}`} disabled={busy === "buy"}
            onClick={() => void tryOrBuy(d.id, offer.id)} title={trying === d.id ? "Нажми ещё раз — купить" : "Примерить"}>
            <ItemArt id={d.id} size={40} />
            <span className="sty-item-name">{d.name}</span>
            <span className={`sty-price num ${trying === d.id ? "go" : ""}`}>{trying === d.id ? "Купить" : <><Icon name={offer.price.currency} size={11} />{money(offer.price.currency, offer.price.amount)}</>}</span>
          </button>
        ) : (
          // not on sale yet: it can still be tried on (it shows where it comes from)
          <button key={d.id} data-nosfx className={`sty-item rar-${d.rarity} sty-locked ${draft.worn[slot] === d.id ? "on" : ""}`} title={`${d.name}: ${why}`}
            onClick={() => { wear(d.id); setTrying(d.id); }}>
            <ItemArt id={d.id} size={40} />
            <span className="sty-item-name">{d.name}</span>
            <span className="sty-why">🔒 {why}</span>
          </button>
        ))}
        {items.length === 0 && others.length === 0 && (slot === "MOUTH" || slot === "TEETH") && (
          <span className="sty-item shop"><span className="sty-plus" aria-hidden="true">⏳</span><span className="sty-item-name">Выпадает из Ящика ништяков</span></span>
        )}
        {items.length === 0 && others.length === 0 && slot !== "MOUTH" && slot !== "TEETH" && (
          <Link href="/shop?tab=clothing" className="sty-item shop" onClick={onClose}>
            <span className="sty-plus" aria-hidden="true">🛒</span>
            <span className="sty-item-name">{slot === "HAND" ? "Выпадают с боссов" : "В магазин"}</span>
          </Link>
        )}
      </div>
      </>
    );
  }

  return createPortal(
    // the panel goes to <body>: the fixed .fit-page is its own stacking layer and would stay under the nav
    <div className="sty-panel">
      {/* eslint-disable @next/next/no-img-element */}
      {/* the three editors: a column on the right of the hero */}
      {onRoom && (
        // the room things on the left: the room itself is not tapped any more (the hero is edited over it)
        <div className="sty-room-tabs">
          {ROOM_SIDE.map((s) => (
            <button key={s.id} type="button" onClick={() => { haptic.tap(); setFocus({ ...focus, back: false }); onRoom(s.id); }} aria-label={s.name} title={s.name}>
              <img src={`/assets/home/thumb/${ROOM_THUMB[s.id]}.webp`} alt="" draggable={false} />
            </button>
          ))}
        </div>
      )}
      <div className="sty-side-tabs" role="tablist">
        <button type="button" className={mode === "body" && !inkTab ? "on" : ""} onClick={() => setMode("body")} aria-label="Изменить внешность" title="Изменить внешность"><img src="/assets/ui/tab-look.webp" alt="" draggable={false} /></button>
        <button type="button" className={inkTab ? "on" : ""} onClick={openInk} aria-label="Набить наколки" title="Набить наколки"><img src="/assets/ui/drop-tattoo.webp?v=2" alt="" draggable={false} /></button>
        <button type="button" className={mode === "items" && !inkTab ? "on" : ""} onClick={() => setMode("items")} aria-label="Сменить одежду" title="Сменить одежду"><img src="/assets/ui/slot-shirt.webp" alt="" draggable={false} /></button>
        {/* «Побриться»: the beard (a level a day unshaven) goes; greyed while there is nothing to shave */}
        <button type="button" className={`sty-shave ${(state?.look.body.beard ?? 0) > 0 ? "" : "idle"}`} disabled={!!busy || (state?.look.body.beard ?? 0) < 1}
          onClick={async () => { const r = await act<{ days: number }>("shave", {}, (x) => `Побрился — небрит был ${x.days} дн.`); if (r) { haptic.ok(); sfx("tap"); } }}
          aria-label="Побриться" title={(state?.look.body.beard ?? 0) > 0 ? "Побриться" : "Пока нечего брить — щетина растёт сутки"}><img src="/assets/ui/razor.webp" alt="" draggable={false} /></button>
        <button type="button" className={focus.back ? "on" : ""} onClick={turn} aria-pressed={!!focus.back} aria-label="Повернуть" title="Повернуть"><img src="/assets/ui/rotate.webp" alt="" draggable={false} /></button>
      </div>
      {/* cancel and save: over the panel, on the sides of the hero's feet */}
      <button type="button" className="sty-big x" onClick={onClose} aria-label="Отмена" title="Отмена"><img src="/assets/ui/btn-cancel.webp" alt="" draggable={false} /></button>
      {/* «Наколки»: the clothes off for a look (a preview only, nothing is taken off) */}
      {inkTab && !focus.back && (
        <button type="button" className={`sty-bare ${draft.bare ? "on" : ""}`} onClick={() => { haptic.tap(); setDraft({ ...draft, bare: !draft.bare }); }}
          aria-pressed={!!draft.bare} aria-label={draft.bare ? "Показать одежду" : "Скрыть одежду"} title={draft.bare ? "Показать одежду" : "Скрыть одежду"}>
          <img src="/assets/ui/slot-shirt.webp" alt="" draggable={false} />
          <small>{draft.bare ? "Одеться" : "Раздеться"}</small>
        </button>
      )}
      {/* «Вещи»: the lines on the hero off for a clean look at the things (like «Раздеться» for the tattoos) */}
      {mode === "items" && !inkTab && !focus.back && (
        <button type="button" className={`sty-bare ${focus.plain ? "on" : ""}`} onClick={() => { haptic.tap(); setFocus({ ...focus, plain: !focus.plain }); }}
          aria-pressed={!!focus.plain} aria-label={focus.plain ? "Вернуть обводку" : "Убрать обводку"} title={focus.plain ? "Вернуть обводку" : "Убрать обводку"}>
          <small>{focus.plain ? "Вернуть обводку" : "Убрать обводку"}</small>
        </button>
      )}
      <button type="button" className="sty-big ok" disabled={!changed || saving || !!busy} onClick={save} aria-label={changed ? "Сохранить" : "Без изменений"} title={changed ? "Сохранить" : "Без изменений"}><img src="/assets/ui/btn-ok.webp" alt="" draggable={false} /></button>
      {/* eslint-enable @next/next/no-img-element */}
      <div className="sty-body">
        {body}
      </div>
    </div>,
    document.body,
  );
}
