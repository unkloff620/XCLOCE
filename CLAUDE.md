# XCLOCE project instructions

## Working style

Implement requested changes directly in the project.
Inspect existing code before editing.
Keep working systems intact and avoid placeholders where a real asset can be created.

## Image generation

This project exposes the MCP server `game-images`.

Tools:
- `generate_game_image` for backgrounds, banners, locations and general art.
- `generate_boss_art` for vertical boss artwork.
- `generate_transparent_item` for weapons, equipment and loot on transparent backgrounds.

When a requested feature needs art, use these tools instead of emoji or placeholder images.

Before generating:
1. Inspect the current screen and visual direction.
2. Write a detailed prompt matching the XCLOCE crypto-meme / degen / cyberpunk style.
3. Prefer original meme-inspired designs.

After generating:
1. Confirm the asset exists under `public/assets/`.
2. Integrate it into the relevant screen.
3. Check mobile and desktop behavior.
4. Reuse suitable existing assets instead of generating duplicates.
5. Run the relevant checks after code changes.

Asset folders:
- bosses: `public/assets/bosses/`
- items: `public/assets/items/`
- general art: `public/assets/generated/`

Use lowercase kebab-case filenames.

## Image generation cost (OpenAI is billed per picture)

- Icons and items (shown at 16–64 px): quality `low` or `medium`, never `high`. Big backgrounds and bosses: `medium` for drafts, `high` only for the approved final.
- Show a cheap draft first; regenerate in high quality only what the user approved.
- Keep reference images small (≤1024 px on the long side): they are billed as input too.

## Secrets

The MCP server reads `OPENAI_API_KEY` and optional `OPENAI_IMAGE_MODEL` from root `.env.local`.
Never commit, print, expose, or place secret values in browser code.

## Update notes for players

Do NOT add entries to `src/content/updates.ts` («Что нового») on your own: the owner says when a note goes out and
what it says (2026-11-25). When asked, add it at the top (mostly pictures in `public/assets/updates/<date>-*.webp` with a short line each).

## Boss rooms

Every boss that has his own fight room (`BOSS_ARENAS` in `src/content/bosses.ts`, `public/assets/arena/<id>.webp`) also gives
that room to the players' homes right away: add a `ROOM_DEFS` entry in `src/content/home.ts` with
`drop: { boss: "<id>", chance: ROOM_DROP_CHANCE }`, the picture as `tools/scene/source/room-<room id>.png`
(run `python3 tools/scene/build-scene.py`), and its `ROOM_BG` / `ROOM_BACKDROP` / `ROOM_LIGHTS` lines in `src/content/home-scene.ts`.

## Boss rewards by fight mode

«Пацанский» — tattoos (a tattoo set, `src/content/tattoos.ts`, art by `tools/rig/build-tattoos.py`), «Блатной» — things (clothes, `wear` in `src/content/bosses.ts`,
and the boss's own chair: a «Кресло» piece in the style of his room, `drop: { boss }` in `src/content/home.ts` — one of his things since 2026-11-27, dropping with
them by the same chance and pity, then bought in the room editor) and his room (the stool mark «шанс» on the door's reward), «Авторитетный» — tattoos.
Every boss gets his own tattoo sets, things and chair.

## Tattoo sets

A new set's ink is made ONLY by `python3 tools/rig/tattoo-ink.py --sparse <set>` (and `--sparse --back <set>`) from the image edits in `tools/rig/source/tattoo/_edits/`, then `ONLY=<set> python3 tools/rig/build-tattoos.py`.
The FRONT is made like the back (the user 2026-11-29): an edit of `_base/in-head.png` (the game's own render of the whole hero WITH his head) with the mask `_base/skin-mask-head.png` (body skin only — no head, no shorts), saved as `_edits/<set>-front.png`; the edit keeps the figure (overlap ≈0.99), so nothing is stretched and the front is as sharp as the back. The old headless `_base/in.png` + `<set>-hq.png` edits drifted (figure 106–108 %) and smeared — don't make new ones.
The back: an edit of `_back/in.png` with `_back/skin-mask.png`, the front edit as the second image, saved as `_edits/<set>-back.png`.
Before release, look at the set on the hero next to the edit: the colours must match and no bare stripes may show.
Every set has 21 pieces, one per place of the artist's tattoo rig `tools/rig/source/tattoo/_zones/<place>.png` (neck, traps, chest, belly, shoulders, biceps, forearms, left hand, thighs, knees, shins, feet — no face, no right hand); `build-tattoos.py` cuts every set's `full-ink.png` by them, so the `-head`/`-hand` edits are no longer needed.

## Hero clothes from templates

A new piece of clothing keeps the shape of an existing one and only gets a new texture/design: take the template's own layer
(`tools/rig/source/wear/<template>.png` — trousers: `pants-vadim` (the artist's own shape — new trousers follow it), `pants-komandate`, `pants-black`; shoes: `sneakers-chunky`; tee: `tee-white`, …),
recolour/redraw it by an image edit of that layer alone, keep its alpha (outline) exactly, and reuse its `WEAR_FIT` box. No new cut-outs from the hero.
The artist's silhouettes on the hero's canvas (2000×2800, a bit wider than the body) are in `tools/rig/source/wear/_shape/` — `top-long.png` (long-sleeve top, round neck; `top-turtleneck.png` the old one), `pants.png`, `shoes.png` (shoes are still made from the `sneakers-chunky` template, not this silhouette): for a NEW shape, draw the design onto the silhouette (image edit of it, ≤1024 px, quality low/medium) and cut the result by the silhouette's alpha grown by 6–8 px. Tops are mostly worn OPEN so the tattoos show: ask for the open gap to be flat magenta #FF00FF and key it out.
