/**
 * XCLOCE 2.0 schema. Migration ids are prefixed "v2-" so they never collide with the old game's ids,
 * and v2-000 drops every table of the old game: the new game starts from a clean database.
 */
import { ACHIEVEMENTS, SOLO_BOSS_ACHIEVEMENTS } from "../content/achievements.ts";
import { LOCATIONS, locRep } from "../content/locations.ts";
import { TALENT_THRESHOLDS } from "../content/talents.ts";

const OLD_TABLES = [
  "actions", "balances", "battles", "boss_damage", "boss_defeats", "boss_instances", "boss_progress", "clan_members", "clan_requests",
  "clans", "daily_rewards", "damage_events", "feed", "global_hits", "global_state", "inventory", "location_clears", "location_progress",
  "market_clock", "player_bosses", "player_fights", "player_stats", "players", "positions", "quest_claims", "quest_metrics",
  "token_prices", "tokens", "yard_pickups",
];

/**
 * All talents back and counted anew on the curve (content/talents.ts TALENT_THRESHOLDS) from the damage of all time:
 * the talents' part of the energy limit and the biceps goes (the path before 2026-11-20: «Лимит энергии» +1 a level,
 * «Бицуха» +10 a level up to 100), every level is dropped, the bat (a talent's weapon) too.
 */
const TALENT_RESET_SQL = (reason: string) => `WITH ex AS (
  SELECT player_id,
    COALESCE(SUM(CASE WHEN weapon_id = '_energy' THEN LEAST(level, CASE branch WHEN 's3' THEN 20 ELSE 15 END) ELSE 0 END), 0)::int AS energy,
    COALESCE(SUM(CASE WHEN weapon_id = '_biceps' THEN LEAST(level, 100) * 10 ELSE 0 END), 0)::int AS biceps
  FROM player_talents GROUP BY player_id
)
UPDATE players p SET talent_energy = GREATEST(0, p.talent_energy - ex.energy), talent_biceps = GREATEST(0, p.talent_biceps - ex.biceps) FROM ex WHERE ex.player_id = p.id;
DELETE FROM player_talents;
DELETE FROM inventory WHERE item_id = 'bat';
WITH thr(v) AS (VALUES ${TALENT_THRESHOLDS.map((v) => `(${v}::bigint)`).join(",")}),
due AS (SELECT s.player_id, (SELECT COUNT(*) FROM thr WHERE v <= s.total_damage)::int AS n FROM player_stats s)
UPDATE players p SET talents = COALESCE(d.n, 0) FROM due d WHERE d.player_id = p.id;
INSERT INTO ledger (player_id, kind, key, delta, reason) SELECT id, 'talent', 'talent', talents, '${reason}' FROM players WHERE talents > 0;`;

export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: "v2-000-drop-old",
    sql: OLD_TABLES.map((t) => `DROP TABLE IF EXISTS ${t} CASCADE;`).join("\n"),
  },
  {
    id: "v2-001-core",
    sql: `
CREATE TABLE players (
  id SERIAL PRIMARY KEY,
  telegram_id BIGINT UNIQUE,
  guest_id UUID UNIQUE,
  username TEXT,
  display_name TEXT NOT NULL,
  photo_url TEXT,
  xp BIGINT NOT NULL DEFAULT 0,
  energy INT NOT NULL DEFAULT 50 CHECK (energy >= 0),
  energy_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  clan_id INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_day DATE,
  active_days INT NOT NULL DEFAULT 0
);
CREATE TABLE wallets (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  amount NUMERIC(30, 8) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  PRIMARY KEY (player_id, currency)
);
CREATE TABLE inventory (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  qty INT NOT NULL CHECK (qty >= 0),
  source TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, item_id)
);
CREATE TABLE cooldowns (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  ready_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (player_id, item_id)
);
CREATE TABLE appearance (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  equipped JSONB NOT NULL DEFAULT '{}'::jsonb,
  room TEXT NOT NULL DEFAULT 'basic'
);
CREATE TABLE player_stats (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  total_damage BIGINT NOT NULL DEFAULT 0,
  weapons JSONB NOT NULL DEFAULT '{}'::jsonb,
  task_steps INT NOT NULL DEFAULT 0,
  tasks_done INT NOT NULL DEFAULT 0,
  locations_done INT NOT NULL DEFAULT 0,
  yard_found INT NOT NULL DEFAULT 0,
  rewards_got INT NOT NULL DEFAULT 0,
  fights_won INT NOT NULL DEFAULT 0,
  fights_lost INT NOT NULL DEFAULT 0
);
CREATE TABLE config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE ledger (
  id BIGSERIAL PRIMARY KEY,
  player_id INT NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  delta NUMERIC(30, 8) NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_player ON ledger (player_id, id);
CREATE TABLE idempotency (
  player_id INT NOT NULL,
  key TEXT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, key)
);
CREATE TABLE events (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    id: "v2-002-bosses",
    sql: `
CREATE TABLE bosses (
  id TEXT PRIMARY KEY,
  damage_total BIGINT NOT NULL DEFAULT 0,
  last_seq BIGINT NOT NULL DEFAULT 0,
  wins INT NOT NULL DEFAULT 0
);
CREATE TABLE boss_hits (
  id BIGSERIAL PRIMARY KEY,
  boss_id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  player_id INT NOT NULL,
  fight_id INT NOT NULL,
  weapon TEXT NOT NULL,
  damage INT NOT NULL,
  phrase INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (boss_id, seq)
);
CREATE INDEX boss_hits_fight ON boss_hits (fight_id);
CREATE TABLE fights (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  boss_id TEXT NOT NULL,
  hp_max INT NOT NULL,
  start_total BIGINT NOT NULL,
  start_seq BIGINT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at TIMESTAMPTZ NOT NULL,
  day DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  end_total BIGINT,
  end_seq BIGINT,
  ended_at TIMESTAMPTZ,
  killer_id INT,
  my_damage BIGINT NOT NULL DEFAULT 0,
  my_hits INT NOT NULL DEFAULT 0,
  reward JSONB,
  seen BOOLEAN NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX fights_one_active ON fights (player_id) WHERE status = 'active';
CREATE INDEX fights_boss_active ON fights (boss_id) WHERE status = 'active';
CREATE INDEX fights_player_day ON fights (player_id, boss_id, day);
CREATE TABLE boss_damage (
  boss_id TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  damage BIGINT NOT NULL DEFAULT 0,
  hits INT NOT NULL DEFAULT 0,
  wins INT NOT NULL DEFAULT 0,
  PRIMARY KEY (boss_id, player_id)
);
CREATE INDEX boss_damage_top ON boss_damage (boss_id, damage DESC);
`,
  },
  {
    id: "v2-003-world",
    sql: `
CREATE TABLE task_progress (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  steps INT NOT NULL DEFAULT 0,
  done_at TIMESTAMPTZ,
  PRIMARY KEY (player_id, task_id)
);
CREATE TABLE location_claims (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX location_claims_player ON location_claims (player_id, location_id);
CREATE TABLE yard (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  anchor_at TIMESTAMPTZ
);
CREATE TABLE yard_items (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  slot INT NOT NULL,
  drop_id TEXT NOT NULL,
  spawned_at TIMESTAMPTZ NOT NULL,
  UNIQUE (player_id, slot)
);
CREATE TABLE clans (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  tag TEXT NOT NULL UNIQUE,
  emblem TEXT NOT NULL,
  color TEXT NOT NULL,
  leader_id INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE clan_members (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  clan_id INT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX clan_members_clan ON clan_members (clan_id);
`,
  },
  {
    id: "v2-004-daily",
    sql: `
CREATE TABLE daily_login (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  last_day TEXT NOT NULL,
  streak INT NOT NULL DEFAULT 0,
  total INT NOT NULL DEFAULT 0
);
`,
  },
  {
    id: "v2-005-nick-slots",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS name_custom BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE players ADD COLUMN IF NOT EXISTS name_changed_at TIMESTAMPTZ;
CREATE TABLE slot_spins (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL,
  reels TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX slot_spins_player ON slot_spins (player_id, created_at DESC);
`,
  },
  {
    id: "v2-006-home",
    sql: `
ALTER TABLE appearance ADD COLUMN IF NOT EXISTS rooms JSONB NOT NULL DEFAULT '["basic"]';
ALTER TABLE appearance ADD COLUMN IF NOT EXISTS body JSONB NOT NULL DEFAULT '{}';
ALTER TABLE players ADD COLUMN IF NOT EXISTS help_seen JSONB NOT NULL DEFAULT '[]';
ALTER TABLE boss_hits ADD COLUMN IF NOT EXISTS crit BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE player_equipment (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  equipment_id TEXT NOT NULL,
  level INT NOT NULL,
  PRIMARY KEY (player_id, equipment_id)
);
`,
  },
  {
    // the fist becomes the free permanent weapon; the mouse turns into a 30-damage consumable (players keep theirs)
    id: "v2-007-fist",
    sql: `
INSERT INTO inventory (player_id, item_id, qty, source) SELECT id, 'fist', 1, 'migration' FROM players
ON CONFLICT (player_id, item_id) DO NOTHING;
`,
  },
  {
    // talents: earned by damage dealt within one boss fight, spent on the computer parts (player_equipment pc-*)
    id: "v2-008-talents",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS talents INT NOT NULL DEFAULT 0;
`,
  },
  {
    // desks: everyone gets «Стол 001» and it stands in the room
    id: "v2-009-desk",
    sql: `
INSERT INTO inventory (player_id, item_id, qty, source) SELECT id, 'desk-001', 1, 'migration' FROM players
ON CONFLICT (player_id, item_id) DO NOTHING;
UPDATE appearance SET equipped = jsonb_set(equipped, '{DESK}', '"desk-001"') WHERE NOT (equipped ? 'DESK');
`,
  },
  {
    // desks are room upgrades now (equipment "desk", levels 0..3), not items: a bought desk becomes the level
    id: "v2-010-desk-level",
    sql: `
INSERT INTO player_equipment (player_id, equipment_id, level)
SELECT player_id, 'desk', MAX(CASE item_id WHEN 'desk-002' THEN 1 WHEN 'desk-003' THEN 2 WHEN 'desk-004' THEN 3 ELSE 0 END)
FROM inventory WHERE item_id IN ('desk-002', 'desk-003', 'desk-004') AND qty > 0 GROUP BY player_id
ON CONFLICT (player_id, equipment_id) DO UPDATE SET level = GREATEST(player_equipment.level, EXCLUDED.level);
DELETE FROM inventory WHERE item_id LIKE 'desk-%';
UPDATE appearance SET equipped = equipped - 'DESK';
`,
  },
  {
    // the stage of a room thing that stands in the room, chosen among the owned ones (chair: stool / office / gaming / throne)
    id: "v2-011-decor",
    sql: `
ALTER TABLE appearance ADD COLUMN IF NOT EXISTS decor JSONB NOT NULL DEFAULT '{}'::jsonb;
`,
  },
  {
    // daily quests (three a day + a chest) and Telegram bot reminders
    id: "v2-012-quests-notify",
    sql: `
CREATE TABLE IF NOT EXISTS daily_quests (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  claimed JSONB NOT NULL DEFAULT '[]'::jsonb,
  chest JSONB,
  PRIMARY KEY (player_id, day)
);
CREATE TABLE IF NOT EXISTS notifications (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (player_id, kind)
);
CREATE INDEX IF NOT EXISTS notifications_due ON notifications (due_at) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS notify_runs (id INT PRIMARY KEY, at TIMESTAMPTZ NOT NULL);
INSERT INTO notify_runs (id, at) VALUES (1, '2000-01-01') ON CONFLICT DO NOTHING;
ALTER TABLE players ADD COLUMN IF NOT EXISTS notify_on BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE players ADD COLUMN IF NOT EXISTS pm_blocked BOOLEAN NOT NULL DEFAULT false;
`,
  },
  {
    // weekly rating (damage per Moscow week), its results and prizes; achievements; the best login streak
    id: "v2-013-rating-achievements",
    sql: `
CREATE TABLE IF NOT EXISTS weekly_stats (
  week TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  damage BIGINT NOT NULL DEFAULT 0,
  hits INT NOT NULL DEFAULT 0,
  PRIMARY KEY (week, player_id)
);
CREATE INDEX IF NOT EXISTS weekly_stats_rank ON weekly_stats (week, damage DESC);
CREATE TABLE IF NOT EXISTS week_results (
  week TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  place INT NOT NULL,
  damage BIGINT NOT NULL,
  PRIMARY KEY (week, player_id)
);
CREATE TABLE IF NOT EXISTS weeks_settled (week TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS prizes (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  reward JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS prizes_open ON prizes (player_id) WHERE claimed_at IS NULL;
CREATE TABLE IF NOT EXISTS achievements (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, id)
);
ALTER TABLE daily_login ADD COLUMN IF NOT EXISTS best_streak INT NOT NULL DEFAULT 0;
UPDATE daily_login SET best_streak = GREATEST(best_streak, streak);
-- this week's damage so far counts; the week before is closed without prizes (the rating did not exist yet)
INSERT INTO weekly_stats (week, player_id, damage, hits)
SELECT to_char(date_trunc('week', (created_at AT TIME ZONE 'UTC') + interval '3 hours'), 'YYYY-MM-DD'), player_id, SUM(damage), COUNT(*)
FROM boss_hits
WHERE date_trunc('week', (created_at AT TIME ZONE 'UTC') + interval '3 hours') = date_trunc('week', (now() AT TIME ZONE 'UTC') + interval '3 hours')
GROUP BY 1, 2
ON CONFLICT (week, player_id) DO NOTHING;
INSERT INTO weeks_settled (week) VALUES (to_char(date_trunc('week', (now() AT TIME ZONE 'UTC') + interval '3 hours') - interval '7 days', 'YYYY-MM-DD'))
ON CONFLICT DO NOTHING;
`,
  },
  {
    // clan settings: a description the leader writes
    id: "v2-014-clan-description",
    sql: `
ALTER TABLE clans ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
`,
  },
  {
    // the level curve got longer (levels above 100): players who were here before do not get the newcomer tour again
    id: "v2-015-levels-tour",
    sql: `
UPDATE players SET help_seen = help_seen || '["tutorial"]'::jsonb WHERE NOT (help_seen ? 'tutorial');
`,
  },
  {
    // Вадим and Боцман now stand between Князь and Утилизатор. Whoever already had Утилизатор open
    // (3 keys of Князь) keeps it: they get the keys of the two new bosses.
    id: "v2-016-vadim-botsman",
    sql: `
INSERT INTO inventory (player_id, item_id, qty, source)
SELECT k.player_id, n.item_id, 3, 'migration:new-bosses'
FROM inventory k CROSS JOIN (VALUES ('key-vadim'), ('key-botsman')) AS n(item_id)
WHERE k.item_id = 'key-knyaz' AND k.qty >= 3
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = GREATEST(inventory.qty, 3);
`,
  },
  {
    // Гаркуша and Mugo now stand between Командате (bebyakyan) and Бабафей. Whoever already had Бабафей open
    // (3 keys of Командате) keeps everything after it: they get the keys of the two new bosses.
    id: "v2-017-garkusha-mugo",
    sql: `
INSERT INTO inventory (player_id, item_id, qty, source)
SELECT k.player_id, n.item_id, 3, 'migration:new-bosses'
FROM inventory k CROSS JOIN (VALUES ('key-garkusha'), ('key-mugo')) AS n(item_id)
WHERE k.item_id = 'key-bebyakyan' AND k.qty >= 3
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = GREATEST(inventory.qty, 3);
`,
  },
  {
    // clothes falling from a boss: wins in a row without clothes (the 10th one gives a piece for sure)
    id: "v2-018-boss-pity",
    sql: `
CREATE TABLE IF NOT EXISTS boss_pity (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  boss_id TEXT NOT NULL,
  misses INT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, boss_id)
);
`,
  },
  {
    // «Соло»: a personal fight where only my own hits take the boss's HP (others' damage does not count)
    id: "v2-019-solo-fights",
    sql: `
ALTER TABLE fights ADD COLUMN IF NOT EXISTS solo BOOLEAN NOT NULL DEFAULT false;
`,
  },
  {
    // things a boss drop opens in the shop (they are bought there afterwards)
    id: "v2-020-unlocks",
    sql: `
CREATE TABLE IF NOT EXISTS player_unlocks (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  boss_id TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, item_id)
);
`,
  },
  {
    // Таланты: the counter is the damage of all time (it no longer burns with the fight) and talents are spent on
    // weapon branches instead of computer parts. Computer parts are refunded (level n cost n talents), and everyone
    // gets the talents the new curve gives for their damage so far minus what they already earned.
    id: "v2-021-weapon-talents",
    sql: `
CREATE TABLE IF NOT EXISTS player_talents (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  weapon_id TEXT NOT NULL,
  branch TEXT NOT NULL,
  level INT NOT NULL DEFAULT 0 CHECK (level >= 0),
  PRIMARY KEY (player_id, weapon_id, branch)
);
WITH refund AS (
  SELECT player_id, SUM(level * (level + 1) / 2)::int AS n FROM player_equipment
  WHERE equipment_id IN ('pc-gpu', 'pc-cooler', 'pc-psu') AND level > 0 GROUP BY player_id
), ins AS (
  INSERT INTO ledger (player_id, kind, key, delta, reason) SELECT player_id, 'talent', 'talent', n, 'refund:pc' FROM refund
)
UPDATE players p SET talents = p.talents + r.n FROM refund r WHERE r.player_id = p.id;
DELETE FROM player_equipment WHERE equipment_id IN ('pc-gpu', 'pc-cooler', 'pc-psu');
WITH thr(v) AS (VALUES (100),(401),(905),(1613),(2519),(3626),(4909),(6403),(8074),(9878),(11893),(14047),(16267),(18923),(21512),(24338),(27833),(31194),(35158),(38929),(43668),(48163),(53591),(58901),(65158),(70027),(76085),(82394),(88859),(96784),(101946),(108629),(113829),(120336),(125743),(131291),(137774),(143456),(150605),(155661),(163137),(169501),(177399),(183326),(188521),(201611),(211856),(221677),(230105),(242527),(250538),(267851),(278602),(289322),(300806),(321807),(337203),(342633),(363893),(379168),(384124),(402344),(415882),(425893),(444256),(458485),(465897),(479603),(489867),(504457),(509142),(524451),(525346),(531825),(547737),(551129),(564198),(578874),(594733),(604543),(630407),(641516),(661536),(680438),(710031),(728365),(756467),(775739),(802998),(824003),(845103),(867526),(883933),(902517),(920587),(934589),(949849),(965897),(982441),(1000000)),
due AS (
  SELECT s.player_id,
    (SELECT COUNT(*) FROM thr WHERE v <= s.total_damage)::int
      + GREATEST(0, FLOOR(SQRT(s.total_damage / 100.0))::int - 100)
      - COALESCE((SELECT SUM(delta) FROM ledger l WHERE l.player_id = s.player_id AND l.kind = 'talent' AND l.reason NOT LIKE 'refund:%'), 0)::int AS n
  FROM player_stats s
), ins AS (
  INSERT INTO ledger (player_id, kind, key, delta, reason) SELECT player_id, 'talent', 'talent', n, 'catch-up:damage' FROM due WHERE n > 0
)
UPDATE players p SET talents = p.talents + d.n FROM due d WHERE d.player_id = p.id AND d.n > 0;
`,
  },
  {
    // Админка: журнал действий игроков (каждое действие, кроме ударов — они уже в boss_hits), журнал правок админов,
    // бан игрока.
    id: "v2-022-admin",
    sql: `
CREATE TABLE IF NOT EXISTS action_log (
  id BIGSERIAL PRIMARY KEY,
  player_id INT NOT NULL,
  type TEXT NOT NULL,
  ok BOOLEAN NOT NULL DEFAULT true,
  info TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS action_log_player ON action_log (player_id, id DESC);
CREATE INDEX IF NOT EXISTS action_log_at ON action_log (at);
CREATE TABLE IF NOT EXISTS admin_log (
  id BIGSERIAL PRIMARY KEY,
  admin_tg BIGINT NOT NULL,
  player_id INT,
  op TEXT NOT NULL,
  info JSONB NOT NULL DEFAULT '{}'::jsonb,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_log_player ON admin_log (player_id, id DESC);
ALTER TABLE players ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;
ALTER TABLE players ADD COLUMN IF NOT EXISTS ban_reason TEXT;
`,
  },
  {
    // Вход в админку в браузере с подтверждением в приложении Telegram: браузер создаёт код, мини-приложение его
    // подтверждает (initData), браузер забирает сессию по секрету, который знает только он.
    id: "v2-023-admin-login-codes",
    sql: `
CREATE TABLE IF NOT EXISTS admin_login_codes (
  code TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  ip TEXT,
  ua TEXT,
  tg BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at TIMESTAMPTZ,
  used_at TIMESTAMPTZ
);
`,
  },
  {
    // Дерево талантов оружия (4 улучшения на оружие вместо двух веток «урон %/крит»): всё, что было потрачено на старые
    // ветки, возвращается (уровень i стоил ceil(i/3) таланта). Мышь и красная свеча стали бесплатными постоянными
    // оружиями с перезарядкой 5 ч: у всех ровно по одной, лишние выкупаются по старой цене магазина (60 и 100 RUB),
    // свеча больше не лежит во дворе.
    id: "v2-024-talent-tree-free-weapons",
    sql: `
WITH refund AS (
  SELECT player_id, SUM((SELECT SUM(CEIL(i / 3.0))::int FROM generate_series(1, LEAST(level, 10)) AS i))::int AS n
  FROM player_talents WHERE level > 0 GROUP BY player_id
), ins AS (
  INSERT INTO ledger (player_id, kind, key, delta, reason) SELECT player_id, 'talent', 'talent', n, 'refund:talents-v2' FROM refund WHERE n > 0
)
UPDATE players p SET talents = p.talents + r.n FROM refund r WHERE r.player_id = p.id AND r.n > 0;
DELETE FROM player_talents;
WITH extra AS (
  SELECT player_id, SUM(CASE item_id WHEN 'mouse' THEN 60 ELSE 100 END * (qty - 1))::int AS rub
  FROM inventory WHERE item_id IN ('mouse', 'red-candle') AND qty > 1 GROUP BY player_id
), led AS (
  INSERT INTO ledger (player_id, kind, key, delta, reason) SELECT player_id, 'currency', 'RUB', rub, 'refund:free-weapons' FROM extra
)
INSERT INTO wallets (player_id, currency, amount) SELECT player_id, 'RUB', rub FROM extra
ON CONFLICT (player_id, currency) DO UPDATE SET amount = wallets.amount + EXCLUDED.amount;
INSERT INTO inventory (player_id, item_id, qty, source)
SELECT p.id, w.item_id, 1, 'migration:free-weapons' FROM players p CROSS JOIN (VALUES ('mouse'), ('red-candle')) AS w(item_id)
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = 1;
DELETE FROM yard_items WHERE drop_id = 'red-candle';
`,
  },
  {
    // Пропуски тратятся на вход в бой со следующим боссом (проигранный или брошенный бой их возвращает): сколько взято
    id: "v2-025-fight-keys-spent",
    sql: `
ALTER TABLE fights ADD COLUMN IF NOT EXISTS keys_spent INT NOT NULL DEFAULT 0;
`,
  },
  {
    // Удар пачкой (×10, ×100, ×1000 расходного оружия) — одна строка в ленте боя с числом использованного оружия
    id: "v2-026-batch-hits",
    sql: `
ALTER TABLE boss_hits ADD COLUMN IF NOT EXISTS count INT NOT NULL DEFAULT 1;
`,
  },
  {
    // Мини-игры во дворе (блэкджек, зонк): партия и её состояние; бесплатные партии считаются по дню (МСК).
    // Заявки в клан: игрок подаёт одну заявку, лидер принимает или отклоняет.
    id: "v2-027-games-clan-requests",
    sql: `
CREATE TABLE IF NOT EXISTS games (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  paid BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active',
  state JSONB NOT NULL,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS games_player ON games (player_id, kind, day);
CREATE TABLE IF NOT EXISTS clan_requests (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  clan_id INT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clan_requests_clan ON clan_requests (clan_id);
`,
  },
  {
    // Апгрейдер: улучшенные вещи — каждая отдельной единицей со своей ценой продажи
    id: "v2-028-upgraded-items",
    sql: `
CREATE TABLE IF NOT EXISTS upgraded_items (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  value INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS upgraded_items_player ON upgraded_items (player_id);
`,
  },
  {
    // Нычки собираются повторно: сколько раз игрок собрал каждый набор
    id: "v2-029-stash-sets",
    sql: `
CREATE TABLE IF NOT EXISTS stash_sets (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  set_n INT NOT NULL,
  count INT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, set_n)
);
`,
  },
  {
    // Неоновая хата: падает с Кедра, даёт +5 к лимиту энергии — бонус лимита хранится у игрока
    id: "v2-030-energy-bonus",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS energy_bonus INT NOT NULL DEFAULT 0;
`,
  },
  {
    // Стол, мониторы и кресло покупаются по отдельности, в любом порядке: маска купленных вещей (вещь k — бит k-1).
    // Купленный раньше уровень N превращается в вещи 1..N; показ мониторов в decor — тоже маска.
    id: "v2-031-room-pieces",
    sql: `
ALTER TABLE player_equipment ADD COLUMN IF NOT EXISTS pieces INT NOT NULL DEFAULT 0;
UPDATE player_equipment SET pieces = (1 << LEAST(level, 3)) - 1
  WHERE equipment_id IN ('desk', 'monitor2', 'chair') AND pieces = 0 AND level > 0;
UPDATE appearance SET decor = jsonb_set(decor, '{monitor2}', to_jsonb((1 << LEAST(GREATEST((decor->>'monitor2')::int, 0), 3)) - 1))
  WHERE decor ? 'monitor2';
`,
  },
  {
    // старый ламповый монитор — бесплатная вещь в списке мониторов (бит 8): там, где правого монитора нет, он стоял и раньше
    id: "v2-032-crt-bit",
    sql: `
UPDATE appearance SET decor = jsonb_set(decor, '{monitor2}', to_jsonb(((decor->>'monitor2')::int) | 8))
  WHERE decor ? 'monitor2' AND (((decor->>'monitor2')::int) & 1) = 0;
`,
  },
  {
    // Game events: a time window set in the admin panel; while it is on, its effects change the game's numbers
    // (src/content/events.ts, applied in src/server/config.ts) and players see its banner.
    id: "v2-033-game-events",
    sql: `
CREATE TABLE IF NOT EXISTS game_events (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  effects JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_events_window ON game_events (starts_at, ends_at);
`,
  },
  {
    // Комнаты с босса получили гарантию, как вещи: 10 побед без комнаты — она выпадает. Кто уже набрал 10+ побед
    // над боссом и комнату не получил (и не купил), получает её сейчас.
    id: "v2-034-room-pity",
    sql: `
INSERT INTO player_unlocks (player_id, item_id, boss_id, at)
SELECT d.player_id, r.unlock, d.boss_id, now()
FROM boss_damage d
JOIN (VALUES ('kedr', 'room:neon', 'neon'), ('bebyakyan', 'room:boxing', 'boxing')) AS r(boss, unlock, room) ON r.boss = d.boss_id
WHERE d.wins >= 10
  AND NOT EXISTS (SELECT 1 FROM appearance a WHERE a.player_id = d.player_id AND a.rooms ? r.room)
ON CONFLICT DO NOTHING;
`,
  },
  {
    // Очки достижений (солнце): +1 за бронзу … +5 за бриллиант. За уже собранные достижения — сразу.
    id: "v2-035-ach-points",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS ach_points INT NOT NULL DEFAULT 0;
UPDATE players p SET ach_points = s.pts FROM (
  SELECT a.player_id, SUM(t.tier)::int AS pts FROM achievements a
  JOIN (VALUES ${ACHIEVEMENTS.map((a) => `('${a.id}', ${a.tier})`).join(", ")}) AS t(id, tier) ON t.id = a.id
  GROUP BY a.player_id
) s WHERE s.player_id = p.id;
`,
  },
  {
    // «Нервные пальцы» (кисть, что барабанит) — награда за первую победу над Кедром, её выкупают в магазине.
    // Тем, кто Кедра уже побеждал, она открывается сейчас.
    id: "v2-036-hand-drum",
    sql: `
INSERT INTO player_unlocks (player_id, item_id, boss_id, at)
SELECT d.player_id, 'hand-drum', d.boss_id, now() FROM boss_damage d
WHERE d.boss_id = 'kedr' AND d.wins >= 1
ON CONFLICT DO NOTHING;
`,
  },
  {
    // Урон стал глобальным: удар по любому боссу снимает HP во всех боях всех игроков. Один общий счётчик (строка
    // bosses '_all'); идущие бои переводятся на него, сохраняя уже снятое HP.
    id: "v2-037-global-damage",
    sql: `
ALTER TABLE fights ADD COLUMN IF NOT EXISTS global BOOLEAN NOT NULL DEFAULT false;
INSERT INTO bosses (id, damage_total, last_seq)
SELECT '_all', COALESCE(SUM(damage_total), 0), COALESCE(MAX(last_seq), 0) FROM bosses WHERE id <> '_all'
ON CONFLICT (id) DO NOTHING;
UPDATE fights f SET start_total = g.damage_total - (b.damage_total - f.start_total), start_seq = g.last_seq, global = true
FROM bosses b, bosses g
WHERE f.status = 'active' AND b.id = f.boss_id AND g.id = '_all';
`,
  },
  {
    // Обмен нычками: игрок просит до 6 нычек, другие отправляют их из профиля (до 6 в сутки от одного игрока).
    id: "v2-038-stash-swap",
    sql: `
CREATE TABLE IF NOT EXISTS stash_wishes (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  items JSONB NOT NULL DEFAULT '[]',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS stash_gifts (
  id BIGSERIAL PRIMARY KEY,
  from_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  day DATE NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stash_gifts_from_day ON stash_gifts (from_id, day);
CREATE INDEX IF NOT EXISTS stash_gifts_to ON stash_gifts (to_id, id);
`,
  },
  {
    // Присланные нычки ждут в «Сообщениях», пока игрок их не примет. Уже присланные считаются принятыми.
    id: "v2-039-stash-inbox",
    sql: `
ALTER TABLE stash_gifts ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
UPDATE stash_gifts SET accepted_at = at WHERE accepted_at IS NULL;
CREATE INDEX IF NOT EXISTS stash_gifts_inbox ON stash_gifts (to_id) WHERE accepted_at IS NULL;
`,
  },
  {
    // Апгрейдер: 3 бесплатных прокрута в день, дальше 500 ₽ за прокрут. Счётчик прокрутов за день.
    id: "v2-040-upgrade-spins",
    sql: `
CREATE TABLE IF NOT EXISTS upgrade_spins (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  n INT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, day)
);
`,
  },
  {
    // Покер во дворе: опыт покера у игрока (раздачи лежат в games с kind='poker').
    id: "v2-041-poker",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS poker_xp INT NOT NULL DEFAULT 0;
`,
  },
  {
    // Блэкджек — общий стол до 6 игроков: стол и раздача (state), кто где сидит, приглашения из клана.
    id: "v2-042-bj-tables",
    sql: `
CREATE TABLE IF NOT EXISTS bj_tables (
  id SERIAL PRIMARY KEY,
  host_id INT NOT NULL,
  state JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bj_seats (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  table_id INT NOT NULL REFERENCES bj_tables(id) ON DELETE CASCADE,
  seat INT NOT NULL,
  UNIQUE (table_id, seat)
);
CREATE TABLE IF NOT EXISTS bj_invites (
  id SERIAL PRIMARY KEY,
  table_id INT NOT NULL REFERENCES bj_tables(id) ON DELETE CASCADE,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  from_id INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (table_id, player_id)
);
CREATE INDEX IF NOT EXISTS bj_invites_player ON bj_invites (player_id);
`,
  },
  {
    // «Бабочка» (hand-butterfly) taken out of the game: off the hand and out of the inventories
    id: "v2-043-no-butterfly",
    sql: `
UPDATE appearance SET equipped = equipped - 'HAND' WHERE equipped->>'HAND' = 'hand-butterfly';
DELETE FROM inventory WHERE item_id = 'hand-butterfly';
`,
  },
  {
    // Зонк по уровням сложности: опыт зонка у игрока (100 опыта = уровень); рекорд дня ищется по партиям дня.
    id: "v2-044-zonk-levels",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS zonk_xp INT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS games_kind_day ON games (kind, day, status);
`,
  },
  {
    // Дацкоу's pass now comes from any own hit in a won fight. Newcomers who already beat him with less than 1% of his HP
    // and so got no pass (Кедр stayed shut) get up to 3 passes — one per such claimed win — unless they reached Кедр.
    id: "v2-045-datsik-keys",
    sql: `
INSERT INTO inventory (player_id, item_id, qty, source)
SELECT f.player_id, 'key-datsik', LEAST(3, COUNT(*))::int, 'migration:datsik-keys'
FROM fights f
WHERE f.boss_id = 'datsik' AND f.status = 'won' AND f.my_damage > 0 AND f.reward IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM fights k WHERE k.player_id = f.player_id AND k.boss_id = 'kedr')
GROUP BY f.player_id
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = GREATEST(inventory.qty, excluded.qty);
`,
  },
  {
    // Around the mini-games: weekly mini-game ratings (poker xp, zonk xp, blackjack winnings), the daily zonk record prize
    // (one row per settled Moscow day), the squashed cockroaches of the zonk room.
    id: "v2-046-minigame-extras",
    sql: `
CREATE TABLE IF NOT EXISTS game_weekly (
  week TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  poker NUMERIC(20, 2) NOT NULL DEFAULT 0,
  zonk NUMERIC(20, 2) NOT NULL DEFAULT 0,
  bj NUMERIC(20, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (week, player_id)
);
CREATE TABLE IF NOT EXISTS game_weeks_settled (week TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS zonk_days (day TEXT PRIMARY KEY, player_id INT, points INT, at TIMESTAMPTZ NOT NULL);
ALTER TABLE players ADD COLUMN IF NOT EXISTS roach_day TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS roach_n INT NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS roach_at TIMESTAMPTZ;
`,
  },
  {
    // «Дела»: the best hit of a player per boss is looked up by player
    id: "v2-047-hits-by-player",
    sql: `
CREATE INDEX IF NOT EXISTS boss_hits_player ON boss_hits (player_id, boss_id, damage DESC);
`,
  },
  {
    // The clan boss of the week: one copy per clan and week, and every member's damage to it.
    id: "v2-048-clan-boss",
    sql: `
CREATE TABLE IF NOT EXISTS clan_boss (
  clan_id INT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  week TEXT NOT NULL,
  boss_id TEXT NOT NULL,
  hp_max BIGINT NOT NULL,
  damage BIGINT NOT NULL DEFAULT 0,
  killed_at TIMESTAMPTZ,
  killer_id INT,
  PRIMARY KEY (clan_id, week)
);
CREATE TABLE IF NOT EXISTS clan_boss_hits (
  clan_id INT NOT NULL,
  week TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  damage BIGINT NOT NULL DEFAULT 0,
  hits INT NOT NULL DEFAULT 0,
  PRIMARY KEY (clan_id, week, player_id)
);
`,
  },
  {
    // Zonk duels 1 on 1 (systems/duels.ts).
    id: "v2-049-duels",
    sql: `
CREATE TABLE IF NOT EXISTS duels (
  id SERIAL PRIMARY KEY,
  from_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  stake NUMERIC(20, 2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  from_points INT,
  to_points INT,
  winner_id INT,
  created_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS duels_from ON duels (from_id, status);
CREATE INDEX IF NOT EXISTS duels_to ON duels (to_id, status);
`,
  },
  {
    // нычки for spent energy: the energy spent in tasks since the last find (systems/locations.ts, a sure find at STASH_PITY)
    id: "v2-050-stash-meter",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS stash_energy INT NOT NULL DEFAULT 0;`,
  },
  {
    // авторитет локации (systems/locations.ts): a third of every task step's authority, per player and location.
    // Filled back from the ledger: every step paid rubles with the reason task:<id>.
    id: "v2-051-location-rep",
    sql: `
CREATE TABLE IF NOT EXISTS location_rep (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  rep BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, location_id)
);
CREATE INDEX IF NOT EXISTS location_rep_top ON location_rep (location_id, rep DESC);
INSERT INTO location_rep (player_id, location_id, rep)
SELECT l.player_id, m.loc, SUM(m.rep)
FROM ledger l JOIN (VALUES ${LOCATIONS.flatMap((loc) => loc.tasks.map((t) => `('task:${t.id}', '${loc.id}', ${locRep(t.stepReward.xp ?? 0)})`)).join(", ")}) AS m(reason, loc, rep)
  ON l.reason = m.reason
WHERE l.kind = 'currency' AND l.key = 'RUB' AND l.delta > 0
GROUP BY l.player_id, m.loc
ON CONFLICT (player_id, location_id) DO NOTHING;
`,
  },
  {
    // the daily blackjack top (systems/minigame-extras.ts dayTop): the winnings of a Moscow day per player
    id: "v2-052-game-daily",
    sql: `
CREATE TABLE IF NOT EXISTS game_daily (
  day TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  bj NUMERIC(20, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (day, player_id)
);
CREATE INDEX IF NOT EXISTS game_daily_bj ON game_daily (day, bj DESC);
CREATE INDEX IF NOT EXISTS games_poker_day ON games (day) WHERE kind = 'poker';
`,
  },
  {
    // players to players from a profile (systems/social.ts): biceps, fist fights, spits and the messages they leave
    id: "v2-053-social",
    sql: `
CREATE TABLE IF NOT EXISTS player_biceps (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  n INT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS social_log (
  id BIGSERIAL PRIMARY KEY,
  from_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  won BOOLEAN
);
CREATE INDEX IF NOT EXISTS social_log_from ON social_log (from_id, kind, at);
CREATE TABLE IF NOT EXISTS notes (
  id BIGSERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  from_id INT REFERENCES players(id) ON DELETE SET NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL,
  read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS notes_player ON notes (player_id, id DESC);
`,
  },
  {
    // fight modes and boss medals (content/medals.ts): «Пацанский» ×1, «Блатной» ×3, «Авторитетный» ×6
    id: "v2-054-fight-modes",
    sql: `
ALTER TABLE fights ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'pacan';
CREATE TABLE IF NOT EXISTS boss_medals (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  boss_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  n INT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, boss_id, tier)
);
`,
  },
  {
    // USD, SOL and BTC become whole numbers: SOL ×100 and BTC ×10 000 (same worth in rubles), USD rounded down
    id: "v2-055-whole-currencies",
    sql: `
UPDATE wallets SET amount = FLOOR(amount * 100) WHERE currency = 'SOL';
UPDATE wallets SET amount = FLOOR(amount * 10000) WHERE currency = 'BTC';
UPDATE wallets SET amount = FLOOR(amount) WHERE currency = 'USD';
UPDATE prizes SET reward = jsonb_set(reward, '{currencies}', (
  SELECT jsonb_object_agg(k, CASE k
    WHEN 'SOL' THEN to_jsonb(GREATEST(1, ROUND((v #>> '{}')::numeric * 100)))
    WHEN 'BTC' THEN to_jsonb(GREATEST(1, ROUND((v #>> '{}')::numeric * 10000)))
    WHEN 'USD' THEN to_jsonb(GREATEST(1, ROUND((v #>> '{}')::numeric)))
    ELSE v END)
  FROM jsonb_each(reward -> 'currencies') AS e(k, v)))
WHERE claimed_at IS NULL AND jsonb_typeof(reward -> 'currencies') = 'object' AND reward -> 'currencies' <> '{}'::jsonb;
UPDATE fights SET reward = jsonb_set(reward, '{currencies}', (
  SELECT jsonb_object_agg(k, CASE k
    WHEN 'SOL' THEN to_jsonb(ROUND((v #>> '{}')::numeric * 100))
    WHEN 'BTC' THEN to_jsonb(ROUND((v #>> '{}')::numeric * 10000))
    ELSE v END)
  FROM jsonb_each(reward -> 'currencies') AS e(k, v)))
WHERE reward IS NOT NULL AND jsonb_typeof(reward -> 'currencies') = 'object' AND reward -> 'currencies' <> '{}'::jsonb;
DELETE FROM config WHERE key = 'exchange.rub';
DELETE FROM config WHERE key = 'daily' AND (value::text LIKE '%"SOL"%' OR value::text LIKE '%"BTC"%' OR value::text ~ '"USD": *[0-9]+\\.');
UPDATE config SET value = value - 'rpg-1' - 'energy-500' - 'gold-chain' WHERE key = 'prices' AND jsonb_typeof(value) = 'object';
`,
  },
  {
    // SOL and BTC leave the rewards and prices (they are for big rewards later, at real-like rates): balances and open prizes go to USD at the worth they had
    id: "v2-056-sol-btc-to-usd",
    sql: `
INSERT INTO wallets (player_id, currency, amount)
SELECT player_id, 'USD', FLOOR(SUM(CASE currency WHEN 'SOL' THEN amount * 150 WHEN 'BTC' THEN amount * 600 ELSE 0 END) / 85)
FROM wallets WHERE currency IN ('SOL', 'BTC') AND amount > 0 GROUP BY player_id
HAVING FLOOR(SUM(CASE currency WHEN 'SOL' THEN amount * 150 WHEN 'BTC' THEN amount * 600 ELSE 0 END) / 85) > 0
ON CONFLICT (player_id, currency) DO UPDATE SET amount = wallets.amount + EXCLUDED.amount;
UPDATE wallets SET amount = 0 WHERE currency IN ('SOL', 'BTC');
UPDATE prizes SET reward = jsonb_set(reward, '{currencies}',
  ((reward -> 'currencies') - 'SOL' - 'BTC') || jsonb_build_object('USD',
    COALESCE((reward -> 'currencies' ->> 'USD')::numeric, 0)
    + GREATEST(1, ROUND((COALESCE((reward -> 'currencies' ->> 'SOL')::numeric, 0) * 150 + COALESCE((reward -> 'currencies' ->> 'BTC')::numeric, 0) * 600) / 85))))
WHERE claimed_at IS NULL AND jsonb_typeof(reward -> 'currencies') = 'object' AND ((reward -> 'currencies') ? 'SOL' OR (reward -> 'currencies') ? 'BTC');
DELETE FROM config WHERE key = 'exchange.rub';
`,
  },
  {
    // Мугонатор and Командате swap places (… Кедр → Мугонатор → Гаркуша → Командате → Бабафей). Nobody loses a boss
    // they had open: Гаркуша was opened by Командате's keys, Бабафей by Мугонатор's — the new keys are given for them.
    id: "v2-057-mugo-bebyakyan-swap",
    sql: `
WITH old AS (
  SELECT player_id,
    MAX(CASE WHEN item_id = 'key-bebyakyan' THEN qty ELSE 0 END) AS b,
    MAX(CASE WHEN item_id = 'key-mugo' THEN qty ELSE 0 END) AS m
  FROM inventory WHERE item_id IN ('key-bebyakyan', 'key-mugo') GROUP BY player_id
)
INSERT INTO inventory (player_id, item_id, qty, source)
SELECT player_id, 'key-mugo', 3, 'migration:boss-swap' FROM old WHERE b >= 3
UNION ALL
SELECT player_id, 'key-bebyakyan', 3, 'migration:boss-swap' FROM old WHERE m >= 1
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = GREATEST(inventory.qty, 3);
`,
  },
  {
    // talents become one path (content/talents.ts TALENT_PATH): the old weapon trees are given back in full, to be
    // spent again along the path; the path's biceps and energy limit live on the players row
    id: "v2-058-talent-path",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS talent_energy INT NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS talent_biceps INT NOT NULL DEFAULT 0;
WITH spent AS (
  SELECT player_id, SUM(LEAST(level, CASE branch WHEN 'n1' THEN 10 WHEN 'n2' THEN 10 ELSE 20 END) * CASE WHEN branch IN ('n3', 'n4') THEN 2 ELSE 1 END)::int AS n
  FROM player_talents WHERE branch IN ('n1', 'n2', 'n3', 'n4') GROUP BY player_id
), back AS (
  UPDATE players p SET talents = p.talents + s.n FROM spent s WHERE p.id = s.player_id AND s.n > 0 RETURNING p.id, s.n
)
INSERT INTO ledger (player_id, kind, key, delta, reason) SELECT id, 'talent', 'talent', n, 'refund:talent-path' FROM back;
DELETE FROM player_talents;
`,
  },
  {
    // locations: «Ночные движухи» pay ночной авторитет (its own table), «Бизнес» has two lines built up for rubles
    id: "v2-059-night-business",
    sql: `
CREATE TABLE IF NOT EXISTS location_night_rep (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  rep BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, location_id)
);
CREATE INDEX IF NOT EXISTS location_night_rep_top ON location_night_rep (location_id, rep DESC);
CREATE TABLE IF NOT EXISTS location_business (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL,
  lv_rep INT NOT NULL DEFAULT 0,
  lv_rub INT NOT NULL DEFAULT 0,
  since TIMESTAMPTZ,
  PRIMARY KEY (player_id, location_id)
);
`,
  },
  {
    // weekly mini-game boards: zonk by the best score of one game, poker by the best hand (pokerRank), not by xp
    // (counted from now on)
    id: "v2-060-game-best",
    sql: `
ALTER TABLE game_weekly ADD COLUMN IF NOT EXISTS zonk_best INT NOT NULL DEFAULT 0;
ALTER TABLE game_weekly ADD COLUMN IF NOT EXISTS poker_best INT NOT NULL DEFAULT 0;
`,
  },
  {
    // the 777 machine's own level: xp for every spin (content/slots.ts SLOT_XP), a reward for every new level
    id: "v2-061-slot-xp",
    sql: `
ALTER TABLE players ADD COLUMN IF NOT EXISTS slot_xp INT NOT NULL DEFAULT 0;
`,
  },
  {
    // the second set of achievements: counters for what the game kept nowhere (systems/counters.ts), filled from what is
    // known (the action log keeps the last weeks: exchanges and shop spending; clans led now; upgraded things owned);
    // «Ящик ништяков»: the boxes opened for the achievement points (every 5 points one box; the points are not spent)
    id: "v2-062-counters-ach-box",
    sql: `
CREATE TABLE IF NOT EXISTS player_counters (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  n BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, key)
);
ALTER TABLE players ADD COLUMN IF NOT EXISTS ach_boxes_opened INT NOT NULL DEFAULT 0;
INSERT INTO player_counters (player_id, key, n)
SELECT player_id, 'exchanges', COUNT(*) FROM action_log WHERE type = 'exchange' AND ok AND player_id IN (SELECT id FROM players) GROUP BY player_id
ON CONFLICT (player_id, key) DO NOTHING;
INSERT INTO player_counters (player_id, key, n)
SELECT player_id, 'spent' || substring(info from ' (RUB|USD)$'), COALESCE(SUM(NULLIF(regexp_replace(substring(info from 'за ([^a-zA-Zа-яА-Я«»]+) (?:RUB|USD)$'), '[^0-9]', '', 'g'), '')::bigint), 0)
FROM action_log WHERE type = 'buy' AND ok AND player_id IN (SELECT id FROM players) AND info ~ 'за [^a-zA-Zа-яА-Я«»]+ (RUB|USD)$'
GROUP BY player_id, substring(info from ' (RUB|USD)$')
ON CONFLICT (player_id, key) DO NOTHING;
INSERT INTO player_counters (player_id, key, n) SELECT DISTINCT leader_id, 'clanCreated', 1 FROM clans WHERE leader_id IN (SELECT id FROM players) ON CONFLICT (player_id, key) DO NOTHING;
INSERT INTO player_counters (player_id, key, n) SELECT player_id, 'upgWins', COUNT(*) FROM upgraded_items GROUP BY player_id ON CONFLICT (player_id, key) DO NOTHING;
`,
  },
  {
    // achievement points: +1 for every 5 boss blasts of a kind (for the blasts already got), and the solo kills give
    // their own points now (Дацкоу 1 … Солнце 100): the difference for the solo badges already collected
    id: "v2-063-ach-points-2",
    sql: `
UPDATE players p SET ach_points = ach_points + s.pts
FROM (SELECT player_id, SUM(n / 5)::int AS pts FROM boss_medals GROUP BY player_id) s
WHERE s.player_id = p.id AND s.pts > 0;
UPDATE players p SET ach_points = ach_points + s.pts
FROM (
  SELECT a.player_id, SUM(v.pts - v.tier)::int AS pts FROM achievements a
  JOIN (VALUES ${SOLO_BOSS_ACHIEVEMENTS.map((a) => `('${a.id}', ${a.points ?? a.tier}, ${a.tier})`).join(", ")}) AS v(id, pts, tier) ON v.id = a.id
  GROUP BY a.player_id
) s
WHERE s.player_id = p.id AND s.pts > 0;
`,
  },
  {
    // achievements, third edition (content/achievements.ts): new lists, the only reward is achievement points — every
    // player starts the achievements over (what is reached is collected again, for the new points); the boxes too.
    // The boss blasts keep their point per 5 blasts (not an achievement): given again here.
    id: "v2-064-ach-reset",
    sql: `
DELETE FROM achievements;
UPDATE players SET ach_points = 0, ach_boxes_opened = 0;
UPDATE players p SET ach_points = s.pts
FROM (SELECT player_id, SUM(n / 5)::int AS pts FROM boss_medals GROUP BY player_id) s
WHERE s.player_id = p.id AND s.pts > 0;
`,
  },
  {
    // «Автопрокачка» of the talents: the next talent goes into the next stop by itself (screens/talents.tsx)
    id: "v2-065-talent-auto",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS talent_auto boolean NOT NULL DEFAULT false;`,
  },
  {
    // a full player reset (admin): the moment it was done — what is counted from the shared logs (the ledger for the
    // «collected» achievements, raids and spits, zonk duels) starts from here
    id: "v2-066-progress-reset",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS progress_reset_at TIMESTAMPTZ;`,
  },
  {
    // the tattoo set «Вечная мерзлота» is redrawn as 21 pieces: the old pieces are taken away and come off the body
    id: "v2-067-tattoos-21",
    sql: `DELETE FROM inventory WHERE item_id LIKE 'tat-ice-%';
UPDATE appearance SET body = body - 'tattoos' WHERE body ? 'tattoos';`,
  },
  {
    // laser eyes have their own slot «Лицо» now: worn ones move there from the accessory slot
    id: "v2-068-face-slot",
    sql: `UPDATE appearance SET equipped = (equipped - 'ACCESSORY') || '{"FACE":"laser-eyes"}'::jsonb WHERE equipped->>'ACCESSORY' = 'laser-eyes';`,
  },
  {
    // «Урон II» and «Сила крита II» cost 1 talent a level now (they were 2): the extra talent of every level taken is given back
    id: "v2-069-talents-cost-1",
    sql: `UPDATE players p SET talents = p.talents + s.n
FROM (SELECT player_id, SUM(level)::int AS n FROM player_talents WHERE branch IN ('n3', 'n4') AND level > 0 GROUP BY player_id) s
WHERE p.id = s.player_id;`,
  },
  {
    // biceps only in «Основа» now (+10 a level): «Бицуха II/III» are gone — their talents come back; the biceps on the players row is counted anew
    id: "v2-070-talents-800",
    sql: `UPDATE players p SET talents = p.talents + s.n
FROM (SELECT player_id, SUM(LEAST(level, CASE branch WHEN 's2' THEN 30 ELSE 40 END))::int AS n FROM player_talents WHERE weapon_id = '_biceps' AND branch IN ('s2', 's3') AND level > 0 GROUP BY player_id) s
WHERE p.id = s.player_id;
DELETE FROM player_talents WHERE weapon_id = '_biceps' AND branch IN ('s2', 's3');
UPDATE players p SET talent_biceps = 10 * COALESCE((SELECT LEAST(level, 100) FROM player_talents t WHERE t.player_id = p.id AND t.weapon_id = '_biceps' AND t.branch = 's1'), 0);`,
  },
  {
    // «Крафт»: the stash of 12 cells, one thing in a cell (content/craft.ts)
    id: "v2-071-craft-boxes",
    sql: `CREATE TABLE IF NOT EXISTS player_craft_box (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  slot INT NOT NULL,
  item_id TEXT NOT NULL,
  PRIMARY KEY (player_id, slot)
);`,
  },
  {
    // the stash cells are numbered down the columns now and open with the talents: whatever was put in goes back to the store
    id: "v2-072-craft-boxes-reorder",
    sql: `INSERT INTO inventory (player_id, item_id, qty, source, updated_at)
SELECT player_id, item_id, COUNT(*)::int, 'craft-reset', now() FROM player_craft_box GROUP BY player_id, item_id
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = inventory.qty + EXCLUDED.qty, updated_at = EXCLUDED.updated_at;
DELETE FROM player_craft_box;`,
  },
  {
    // the stash cells are bought for roubles (once the talents allow): how many each player has opened
    id: "v2-073-craft-boxes-bought",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS craft_boxes INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Крафт»: parts can be sent to each other several at once
    id: "v2-074-gift-qty",
    sql: `ALTER TABLE stash_gifts ADD COLUMN IF NOT EXISTS qty INT NOT NULL DEFAULT 1;`,
  },
  {
    // the dealer at the exchange machine: the day of the last talk, and the better rate it gave (until when)
    id: "v2-075-dealer-talk",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS dealer_talk_day TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS dealer_bonus_until TIMESTAMPTZ;`,
  },
  {
    // the case: boxes opened in a row without a case thing (at CASE_THING_PITY the next one gives one for sure)
    id: "v2-076-case-thing-miss",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS case_thing_miss INT NOT NULL DEFAULT 0;`,
  },
  {
    // the beard: it grows a level a day since the last shave (3 at most); how many shaves, the longest unshaven run
    id: "v2-077-beard",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS shaved_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE players ADD COLUMN IF NOT EXISTS shaves INT NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS beard_best INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Тося»: the pies a player took from his tray on a visit (a bit per pie on the tray)
    id: "v2-078-tosya",
    sql: `CREATE TABLE IF NOT EXISTS tosya_pies (player_id INT NOT NULL, visit TEXT NOT NULL, taken INT NOT NULL DEFAULT 0, PRIMARY KEY (player_id, visit));`,
  },
  {
    // «Новичок»: the tasks of the newcomer's chain (and "chest") he claimed
    id: "v2-079-newbie",
    sql: `CREATE TABLE IF NOT EXISTS newbie_claims (player_id INT NOT NULL, task_id TEXT NOT NULL, at TIMESTAMPTZ NOT NULL, PRIMARY KEY (player_id, task_id));`,
  },
  {
    // the exchanger: every day from 11:00 till 3:00 at night (Moscow) — the admin's request (later edited in the admin panel)
    id: "v2-080-exchange-overnight",
    sql: `INSERT INTO config (key, value) VALUES ('exchange.schedule', '{"mode":"cycle","every":1,"offset":0,"from":11,"to":27}')
ON CONFLICT (key) DO UPDATE SET value = excluded.value;`,
  },
  {
    // the clan chat (systems/clan-chat.ts) and the last message each member has seen
    id: "v2-081-clan-chat",
    sql: `CREATE TABLE IF NOT EXISTS clan_chat (
  id SERIAL PRIMARY KEY,
  clan_id INT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
  player_id INT,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clan_chat_clan ON clan_chat (clan_id, id);
ALTER TABLE clan_members ADD COLUMN IF NOT EXISTS chat_seen INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Взлом» (content/heist.ts): the player's boxes in their cells — how many padlocks are off, the one being picked
    id: "v2-082-heist",
    sql: `CREATE TABLE IF NOT EXISTS heist_boxes (
  player_id INT NOT NULL,
  slot INT NOT NULL,
  kind TEXT NOT NULL,
  locks_done INT NOT NULL DEFAULT 0,
  pick_ends TIMESTAMPTZ,
  boss_id TEXT,
  got_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, slot)
);`,
  },
  {
    // «Взлом»: how many padlocks of the box were opened for dollars — each cuts the loot (rushedShare)
    id: "v2-083-heist-rushed",
    sql: `ALTER TABLE heist_boxes ADD COLUMN IF NOT EXISTS rushed INT NOT NULL DEFAULT 0;`,
  },
  {
    // automation (systems/autos.ts): «Автовзлом» of a box; the day's toggles — one zone spends the energy, a mode per boss fights by itself
    id: "v2-084-autos",
    sql: `ALTER TABLE heist_boxes ADD COLUMN IF NOT EXISTS auto BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS autos (
  player_id INT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT '',
  day DATE NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, kind, target)
);
CREATE INDEX IF NOT EXISTS autos_day ON autos (day);`,
  },
  {
    // «Крафт»: saved layouts of the stash cells to switch between (systems/craft.ts craftPreset*)
    id: "v2-085-craft-presets",
    sql: `CREATE TABLE IF NOT EXISTS craft_presets (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL,
  name TEXT NOT NULL,
  boxes JSONB NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS craft_presets_player ON craft_presets (player_id, id);`,
  },
  {
    // «Колесо удачи» (systems/fortune.ts): the shared jackpot and its last winner; each player's wheel experience and the cups waiting
    id: "v2-086-fortune",
    sql: `CREATE TABLE IF NOT EXISTS fortune_global (
  id TEXT PRIMARY KEY,
  jackpot BIGINT NOT NULL DEFAULT 0,
  spins BIGINT NOT NULL DEFAULT 0,
  winner_id INT,
  winner_amount BIGINT,
  won_at TIMESTAMPTZ
);
INSERT INTO fortune_global (id, jackpot) VALUES ('_all', 10000) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS fortune_players (
  player_id INT PRIMARY KEY,
  xp INT NOT NULL DEFAULT 0,
  spins INT NOT NULL DEFAULT 0,
  cups INT NOT NULL DEFAULT 0
);`,
  },
  {
    // «Колесо удачи»: the cups game in progress (the nine prizes shown, until one is lifted); the jackpot starts from 5000
    id: "v2-087-fortune-cups",
    sql: `ALTER TABLE fortune_players ADD COLUMN IF NOT EXISTS cups_layout JSONB;
UPDATE fortune_global SET jackpot = 5000 + 150 * spins WHERE id='_all' AND winner_id IS NULL;`,
  },
  {
    // «Колесо удачи» goes over to dollars: the ticket 10 $, every spin +10 $ to the jackpot (from 300 $). The jackpot so far
    // and the last win, counted in roubles at 15 ₽ a dollar (150 ₽ a ticket then, 10 $ now)
    id: "v2-088-fortune-usd",
    sql: `UPDATE fortune_global SET jackpot = GREATEST(300, ROUND(jackpot / 15.0)), winner_amount = ROUND(winner_amount / 15.0) WHERE id='_all';`,
  },
  {
    // «Колесо удачи» achievements: the cups games played and the jackpots won, per player
    id: "v2-089-fortune-counts",
    sql: `ALTER TABLE fortune_players ADD COLUMN IF NOT EXISTS cups_played INT NOT NULL DEFAULT 0;
ALTER TABLE fortune_players ADD COLUMN IF NOT EXISTS jackpots INT NOT NULL DEFAULT 0;
UPDATE fortune_players f SET jackpots = 1 FROM fortune_global g WHERE g.id='_all' AND g.winner_id = f.player_id;`,
  },
  {
    // «Ходки» (systems/raids.ts): a player's fight with a building; the clan's wins over each building and the yards it took;
    // the clan's own experience from the yards
    id: "v2-090-raids",
    sql: `CREATE TABLE IF NOT EXISTS raid_fights (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL,
  clan_id INT NOT NULL,
  yard_id TEXT NOT NULL,
  building_id TEXT NOT NULL,
  hp_max INT NOT NULL,
  damage BIGINT NOT NULL DEFAULT 0,
  hits INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS raid_fights_active ON raid_fights (player_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS raid_fights_clan_yard ON raid_fights (clan_id, yard_id) WHERE status = 'won';
CREATE TABLE IF NOT EXISTS raid_progress (
  clan_id INT NOT NULL,
  building_id TEXT NOT NULL,
  wins INT NOT NULL DEFAULT 0,
  taken_at TIMESTAMPTZ,
  PRIMARY KEY (clan_id, building_id)
);
CREATE TABLE IF NOT EXISTS raid_yards (
  clan_id INT NOT NULL,
  yard_id TEXT NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (clan_id, yard_id)
);
ALTER TABLE clans ADD COLUMN IF NOT EXISTS raid_xp BIGINT NOT NULL DEFAULT 0;`,
  },
  {
    // «Колесо удачи» goes out to every player (the news about it is out): the admin's switch turned on once; it can still
    // be turned off in the admin page
    id: "v2-091-fortune-open",
    sql: `INSERT INTO config (key, value) VALUES ('fortune', '{"on": true}') ON CONFLICT (key) DO UPDATE SET value = '{"on": true}', updated_at = now();`,
  },
  {
    // the wins over each boss: one counter for everything (boss_damage.wins — the boss page, the medal, the case, the
    // achievements); it had fallen behind the won and claimed fights for some players — raised to that count
    id: "v2-092-boss-wins-sync",
    sql: `INSERT INTO boss_damage (boss_id, player_id, wins)
SELECT boss_id, player_id, COUNT(*)::int FROM fights WHERE status = 'won' AND reward IS NOT NULL GROUP BY boss_id, player_id
ON CONFLICT (boss_id, player_id) DO UPDATE SET wins = GREATEST(boss_damage.wins, EXCLUDED.wins);`,
  },
  {
    // «Захват»: the clan's authority now counts in its level and comes for every taken building too — the clans' own
    // authority recounted from what they have already taken (a building 25 000 × yard, the main one twice; a yard 100 000 × yard)
    id: "v2-093-raid-clan-xp",
    sql: `UPDATE clans c SET raid_xp = COALESCE((
  SELECT SUM(CASE WHEN p.building_id LIKE '%-main' THEN 50000 ELSE 25000 END * y.n)
  FROM raid_progress p JOIN (VALUES ('garages',1),('promzona',2),('rynok',3),('panelki',4),('center',5)) AS y(id, n) ON p.building_id LIKE y.id || '-%'
  WHERE p.clan_id = c.id AND p.taken_at IS NOT NULL), 0) + COALESCE((
  SELECT SUM(100000 * y.n) FROM raid_yards r JOIN (VALUES ('garages',1),('promzona',2),('rynok',3),('panelki',4),('center',5)) AS y(id, n) ON r.yard_id = y.id
  WHERE r.clan_id = c.id), 0);`,
  },
  {
    // «Захват» v2: the clan's level only from its experience (taken buildings, yards); a yard can be taken again 2 hours
    // after the last capture (its count of captures); the experience recounted by the new rules for what is taken now,
    // and the yards already taken start their next capture from the bottom
    id: "v2-094-raid-repeat",
    sql: `ALTER TABLE raid_yards ADD COLUMN IF NOT EXISTS times INT NOT NULL DEFAULT 1;
UPDATE clans c SET raid_xp = COALESCE((
  SELECT SUM(b.xp) FROM raid_progress p JOIN (VALUES ('garages-1',1100),('garages-2',1650),('garages-3',1650),('garages-4',2200),('garages-5',2200),('garages-6',2200),('garages-main',3300),('promzona-1',1540),('promzona-2',2310),('promzona-3',2310),('promzona-4',3080),('promzona-5',3080),('promzona-6',3080),('promzona-main',4620),('rynok-1',1980),('rynok-2',2970),('rynok-3',2970),('rynok-4',3960),('rynok-5',3960),('rynok-6',3960),('rynok-main',5940),('panelki-1',2420),('panelki-2',3630),('panelki-3',3630),('panelki-4',4840),('panelki-5',4840),('panelki-6',4840),('panelki-main',7260),('center-1',2860),('center-2',4290),('center-3',4290),('center-4',5720),('center-5',5720),('center-6',5720),('center-main',8580)) AS b(id, xp) ON b.id = p.building_id
  WHERE p.clan_id = c.id AND p.taken_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM raid_yards r WHERE r.clan_id = c.id AND p.building_id LIKE r.yard_id || '-%')), 0) + COALESCE((
  SELECT SUM(y.xp) FROM raid_yards r JOIN (VALUES ('garages',19300),('promzona',27020),('rynok',34740),('panelki',42460),('center',50180)) AS y(id, xp) ON y.id = r.yard_id WHERE r.clan_id = c.id), 0);
DELETE FROM raid_progress p USING raid_yards r WHERE r.clan_id = p.clan_id AND p.building_id LIKE r.yard_id || '-%';`,
  },
  {
    // «Календарь»: a task a day for the month — progress of the days, the closed days (done or bought out),
    // the rewards taken and the chest
    id: "v2-095-monthly",
    sql: `CREATE TABLE IF NOT EXISTS monthly_tasks (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  closed JSONB NOT NULL DEFAULT '{}'::jsonb,
  claimed JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (player_id, month)
);`,
  },
  {
    // «Захват» opens for all the players (the admin can close it again: Админка → Живое → Захват)
    id: "v2-096-raids-open",
    sql: `INSERT INTO config (key, value) VALUES ('raids', '{"on": true}') ON CONFLICT (key) DO UPDATE SET value = excluded.value;`,
  },
  {
    // «Захват»: a raid fight has the time of a boss fight (8 h + the clock bonuses); it is lost when the time is over.
    // The fights already on get their 8 hours from now
    id: "v2-097-raid-fight-time",
    sql: `ALTER TABLE raid_fights ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ;
UPDATE raid_fights SET ends_at = now() + interval '8 hours' WHERE ends_at IS NULL AND status = 'active';`,
  },
  {
    // «Захват»: the clans' influence in the yards (it only grows; the most influential clan stands on the yard's card)
    // and the clan's events (who took what, who threatens our yards) for the «События» tab
    id: "v2-098-raid-influence",
    sql: `CREATE TABLE IF NOT EXISTS raid_influence (
  clan_id INT NOT NULL,
  yard_id TEXT NOT NULL,
  influence BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (clan_id, yard_id)
);
CREATE INDEX IF NOT EXISTS raid_influence_yard ON raid_influence (yard_id, influence DESC);
CREATE TABLE IF NOT EXISTS clan_events (
  id SERIAL PRIMARY KEY,
  clan_id INT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  kind TEXT NOT NULL,
  player_id INT,
  other_clan INT,
  yard_id TEXT,
  building_id TEXT,
  amount BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS clan_events_clan ON clan_events (clan_id, at DESC);`,
  },
  {
    // the yards' flags have a cap (content/items.ts maxStack): what was held above it before the cap — burnt
    id: "v2-099-flag-cap",
    sql: `UPDATE inventory SET qty = LEAST(qty, CASE item_id WHEN 'raid-flag-1' THEN 80 WHEN 'raid-flag-2' THEN 180 WHEN 'raid-flag-3' THEN 300 WHEN 'raid-flag-4' THEN 400 ELSE 560 END)
WHERE item_id IN ('raid-flag-1','raid-flag-2','raid-flag-3','raid-flag-4','raid-flag-5');`,
  },
  {
    // «Сходняк»: the tasks a player took this week (their points go to the clan), the bought slots, the 1st place's boost
    id: "v2-100-shodnyak",
    sql: `CREATE TABLE IF NOT EXISTS shod_tasks (
  week TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  clan_id INT NOT NULL,
  points INT NOT NULL,
  goal BIGINT NOT NULL,
  progress BIGINT NOT NULL DEFAULT 0,
  taken_at TIMESTAMPTZ NOT NULL,
  done_at TIMESTAMPTZ,
  PRIMARY KEY (week, player_id, task_id)
);
CREATE INDEX IF NOT EXISTS shod_tasks_clan ON shod_tasks (week, clan_id) WHERE done_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS shod_slots (
  week TEXT NOT NULL,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  bought INT NOT NULL DEFAULT 0,
  PRIMARY KEY (week, player_id)
);
CREATE TABLE IF NOT EXISTS shod_boost (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  weapon TEXT,
  until TIMESTAMPTZ,
  week TEXT NOT NULL
);`,
  },
  {
    // покер: «Сбросить лимит» — сколько раз за московский день куплены новые раздачи
    id: "v2-101-poker-reset",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS poker_reset_day TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS poker_resets INT NOT NULL DEFAULT 0;`,
  },
  {
    // prizes not in the game yet (the poker's royal flush — «Ворон»): who earned them, given when they come
    id: "v2-102-promises",
    sql: `CREATE TABLE IF NOT EXISTS promises (
  id SERIAL PRIMARY KEY,
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  what TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  given_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS promises_what ON promises (what) WHERE given_at IS NULL;`,
  },
  {
    // the fight's six weapon cells (each a weapon and how many of it a tap uses), the clan boost switched on/off
    id: "v2-103-fight-slots",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS fight_slots JSONB;
ALTER TABLE shod_boost ADD COLUMN IF NOT EXISTS on_ BOOLEAN NOT NULL DEFAULT true;`,
  },
  {
    // the bosses' new HP (content/bosses.ts, the user's table): an old admin override of the HP would hide it
    id: "v2-104-boss-hp-reset",
    sql: `DELETE FROM config WHERE key = 'boss.hp';`,
  },
  {
    // the dollars, Solana and Bitcoin are gone from the game (it is not out yet): their balances go with them
    id: "v2-105-drop-usd-sol-btc",
    sql: `DELETE FROM wallets WHERE currency IN ('USD', 'SOL', 'BTC');
DELETE FROM config WHERE key = 'exchange.rub';`,
  },
  {
    // «Ящик ништяков» now costs 50 achievement points a box (was 5): the boxes already opened count ten times less,
    // the shop's weapon prices from the admin panel are dropped (the new ones are in content/shop.ts)
    id: "v2-106-achbox-50",
    sql: `UPDATE players SET ach_boxes_opened = FLOOR(ach_boxes_opened / 10);
UPDATE config SET value = value - 'keyboard-1' - 'gpu-1' - 'rpg-1' WHERE key = 'prices' AND jsonb_typeof(value) = 'object';`,
  },
  {
    // «Бизнес» rebuilt (content/business.ts): two or three businesses a location, six steps of cells each. The old two
    // lines (lv_rep / lv_rub) are gone with their levels (the game is not out yet); location_business keeps the clock.
    id: "v2-107-business-lines",
    sql: `CREATE TABLE IF NOT EXISTS business_lines (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  biz_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  cells INT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, biz_id)
);
DELETE FROM location_business;`,
  },
  {
    // the talents' new curve (content/talents.ts, the user's table 2026-11-20): every talent spent comes back, the
    // talents' part of the energy limit and the biceps goes, and everyone has the talents the new curve gives for
    // the damage of all time
    id: "v2-108-talent-curve",
    sql: TALENT_RESET_SQL("talent-curve-v3"),
  },
  {
    // the talent path rebuilt (content/talents.ts, the user's blocks 2026-11-20): every talent spent comes back again
    id: "v2-109-talent-path-v3",
    sql: TALENT_RESET_SQL("talent-path-v3"),
  },
  {
    // the weapon hits: one a player per 250 ms, checked on the player's row (app/api/action/route.ts)
    id: "v2-110-last-hit-at",
    sql: `ALTER TABLE players ADD COLUMN IF NOT EXISTS last_hit_at TIMESTAMPTZ;`,
  },
  {
    // achievements, fourth edition (the user 2026-11-21): the old list is gone — what was collected and its points start over
    id: "v2-111-achievements-v4",
    sql: `DELETE FROM achievements;
UPDATE players SET ach_points = 0, ach_boxes_opened = 0;`,
  },
  {
    // «за сутки» in the profile: what a player gained, by the hour (core.ts gain)
    id: "v2-112-player-gains",
    sql: `CREATE TABLE IF NOT EXISTS player_gains (
  player_id INT NOT NULL,
  hour TIMESTAMPTZ NOT NULL,
  key TEXT NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, hour, key)
);`,
  },
  {
    // «Боевые характеристики»: a weapon's hit, noted once an hour, for its growth over the last day (systems/state.ts)
    id: "v2-113-weapon-dmg",
    sql: `CREATE TABLE IF NOT EXISTS player_weapon_dmg (
  player_id INT NOT NULL,
  hour TIMESTAMPTZ NOT NULL,
  weapon_id TEXT NOT NULL,
  dmg BIGINT NOT NULL,
  PRIMARY KEY (player_id, hour, weapon_id)
);`,
  },
  {
    // «Комбо» (content/combo.ts): the combo mode of a fight, and a player's progress in a day's sequence
    id: "v2-114-combo",
    sql: `ALTER TABLE fights ADD COLUMN IF NOT EXISTS combo TEXT;
CREATE TABLE IF NOT EXISTS combo_progress (
  player_id INT NOT NULL,
  day TEXT NOT NULL,
  boss_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  progress INT NOT NULL DEFAULT 0,
  done_at TIMESTAMPTZ,
  reward JSONB,
  claimed_at TIMESTAMPTZ,
  PRIMARY KEY (player_id, day, boss_id, mode)
);`,
  },
  {
    // «Комбо» done again in a new fight: how many times today
    id: "v2-115-combo-runs",
    sql: `ALTER TABLE combo_progress ADD COLUMN IF NOT EXISTS runs INT NOT NULL DEFAULT 0;
UPDATE combo_progress SET runs = 1 WHERE done_at IS NOT NULL AND runs = 0;`,
  },
  {
    // «Автобой» with the bosses is gone (the user 2026-11-21)
    id: "v2-116-no-boss-auto",
    sql: `DELETE FROM autos WHERE kind='boss';`,
  },
  {
    // the energy drinks (the user 2026-11-22): only the blue one, at most 20 in the bag; the pack and «До краёв» are gone
    id: "v2-117-one-energy-drink",
    sql: `UPDATE inventory SET qty = LEAST(qty, 20) WHERE item_id='energy-drink';
DELETE FROM inventory WHERE item_id IN ('energy-pack', 'energy-full');`,
  },
  {
    // a boss's things drop straight into the inventory now (the user 2026-11-22): the ones opened before are given
    id: "v2-118-boss-things-given",
    sql: `INSERT INTO inventory (player_id, item_id, qty, source, updated_at) SELECT player_id, item_id, 1, 'unlock', now() FROM player_unlocks WHERE item_id IN ('tee-white', 'jeans', 'sneakers', 'tee-actclose', 'shorts-actclose', 'badge-actclose', 'hand-drum', 'tee-sailor', 'cap-captain', 'mask-diver', 'teeth-necklace', 'anchor-mugo', 'jacket-puffer', 'pants-black', 'sneakers-chunky', 'bottle-komandate', 'jacket-komandate', 'pants-komandate', 'sneakers-komandate', 'sweater-vostok', 'pants-vostok', 'headphones-vostok', 'sneakers-black', 'jacket-vadim', 'pants-vadim', 'shoes-vadim', 'tie-vadim', 'coat-botsman', 'gloves-botsman', 'pants-botsman', 'boots-botsman', 'vials-utilizator', 'mask-gas-utilizator', 'apron-utilizator') ON CONFLICT (player_id, item_id) DO NOTHING;
DELETE FROM player_unlocks WHERE item_id IN ('tee-white', 'jeans', 'sneakers', 'tee-actclose', 'shorts-actclose', 'badge-actclose', 'hand-drum', 'tee-sailor', 'cap-captain', 'mask-diver', 'teeth-necklace', 'anchor-mugo', 'jacket-puffer', 'pants-black', 'sneakers-chunky', 'bottle-komandate', 'jacket-komandate', 'pants-komandate', 'sneakers-komandate', 'sweater-vostok', 'pants-vostok', 'headphones-vostok', 'sneakers-black', 'jacket-vadim', 'pants-vadim', 'shoes-vadim', 'tie-vadim', 'coat-botsman', 'gloves-botsman', 'pants-botsman', 'boots-botsman', 'vials-utilizator', 'mask-gas-utilizator', 'apron-utilizator');`,
  },
  {
    // the yard: no more stickers, caps, spinners, flyers, wallets on the ground; the admin's old weights dropped (the user 2026-11-22)
    id: "v2-119-yard-papirosy",
    sql: `DELETE FROM yard_items WHERE drop_id IN ('sticker-hodl', 'bottle-cap', 'spinner', 'flyer-passive', 'lost-wallet');
DELETE FROM config WHERE key='yard.weights';`,
  },
  {
    // «Зарубы» (content/zarub.ts): the races, their seats (players and bots) and each player's зарубный опыт
    id: "v2-120-zarub",
    sql: `CREATE TABLE IF NOT EXISTS zarub_races (
  id SERIAL PRIMARY KEY,
  mode TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  tasks JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS zarub_races_open ON zarub_races (mode, created_at);
CREATE TABLE IF NOT EXISTS zarub_seats (
  id SERIAL PRIMARY KEY,
  race_id INT NOT NULL REFERENCES zarub_races(id) ON DELETE CASCADE,
  player_id INT REFERENCES players(id) ON DELETE CASCADE,
  bot_name TEXT,
  bot_finish TIMESTAMPTZ,
  progress JSONB NOT NULL DEFAULT '[]',
  joined_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  place INT,
  reward JSONB,
  seen BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS zarub_seats_race ON zarub_seats (race_id);
CREATE INDEX IF NOT EXISTS zarub_seats_player ON zarub_seats (player_id, joined_at);
CREATE TABLE IF NOT EXISTS zarub_stats (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  xp BIGINT NOT NULL DEFAULT 0
);`,
  },
  {
    // the chairs and the rooms give no bonuses any more (the user 2026-11-22): the rooms' extra energy limit goes
    id: "v2-121-no-room-bonus",
    sql: `UPDATE players SET energy_bonus=0 WHERE energy_bonus <> 0;`,
  },
  {
    // «Комбо»: the longest part of today's sequence guessed — after a miss it stays shown grey (the user 2026-11-22)
    id: "v2-122-combo-best",
    sql: `ALTER TABLE combo_progress ADD COLUMN IF NOT EXISTS best INT NOT NULL DEFAULT 0;
UPDATE combo_progress SET best = progress WHERE best < progress;`,
  },
  {
    // the CLOSE statue is gone from the game (the user 2026-11-22): out of the inventories and the rooms
    id: "v2-123-no-statue",
    sql: `DELETE FROM inventory WHERE item_id='statue-close';
UPDATE appearance SET decor = decor - 'statue-close' WHERE decor ? 'statue-close';`,
  },
  {
    // «Мастера» (content/masters.ts): the parts bought (a bit each), the path's steps, the paths walked, «Мастерство»
    id: "v2-124-masters",
    sql: `CREATE TABLE IF NOT EXISTS master_progress (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  master_id TEXT NOT NULL,
  bought INT NOT NULL DEFAULT 0,
  steps INT NOT NULL DEFAULT 0,
  runs INT NOT NULL DEFAULT 0,
  mastery BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, master_id)
);
CREATE INDEX IF NOT EXISTS master_progress_best ON master_progress (master_id, mastery DESC);`,
  },
  {
    // «Общак» (content/obshak.ts): the level, till when, the Moscow day last collected and what is left of its damage
    id: "v2-125-obshak",
    sql: `CREATE TABLE IF NOT EXISTS obshak (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  level TEXT NOT NULL,
  until TIMESTAMPTZ NOT NULL,
  day TEXT,
  pool BIGINT NOT NULL DEFAULT 0
);`,
  },
  {
    // «Лагеря» (content/raids.ts): who holds each building, its barricades, the rewards waiting for the leader, the
    // clan's camp and rebar; the fights' mode. The old per-clan captures are dropped (the game is not out yet)
    id: "v2-126-camps",
    sql: `CREATE TABLE IF NOT EXISTS raid_holds (
  building_id TEXT PRIMARY KEY,
  yard_id TEXT NOT NULL,
  clan_id INT NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL,
  defense INT NOT NULL DEFAULT 0,
  protect_until TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS raid_holds_clan ON raid_holds (clan_id);
CREATE TABLE IF NOT EXISTS raid_claims (
  id SERIAL PRIMARY KEY,
  clan_id INT NOT NULL,
  yard_id TEXT NOT NULL,
  building_id TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  whole BOOLEAN NOT NULL DEFAULT false,
  clan_xp INT NOT NULL,
  influence INT NOT NULL,
  flag TEXT NOT NULL,
  flags INT NOT NULL,
  players INT[] NOT NULL,
  claimed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS raid_claims_clan ON raid_claims (clan_id) WHERE claimed_at IS NULL;
CREATE TABLE IF NOT EXISTS raid_fort (
  player_id INT NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INT NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, day, kind)
);
ALTER TABLE raid_fights ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'active';
ALTER TABLE raid_progress ADD COLUMN IF NOT EXISTS wins_cut INT NOT NULL DEFAULT 0;
ALTER TABLE raid_progress ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE clans ADD COLUMN IF NOT EXISTS raid_camp TEXT;
ALTER TABLE clans ADD COLUMN IF NOT EXISTS rebar INT NOT NULL DEFAULT 0;
DELETE FROM raid_progress;
DELETE FROM raid_yards;`,
  },
  {
    // the talent counter apart from the all-time damage: without «Общак» it drops back to the last talent after a fight
    id: "v2-127-talent-damage",
    sql: `ALTER TABLE player_stats ADD COLUMN IF NOT EXISTS talent_damage BIGINT NOT NULL DEFAULT 0;
UPDATE player_stats SET talent_damage = total_damage;`,
  },
  {
    // the artist's tattoo rig (content/tattoos.ts ZONES): no face, no right hand, no elbows — their pieces become the traps
    // and the thighs, so every owned piece and every finished set stays (face → trap-l, hand-r → trap-r, elbow → thigh)
    id: "v2-128-tattoo-rig",
    sql: `UPDATE inventory SET item_id = regexp_replace(regexp_replace(regexp_replace(regexp_replace(item_id,
  '-face$', '-trap-l'), '-hand-r$', '-trap-r'), '-elbow-l$', '-thigh-l'), '-elbow-r$', '-thigh-r')
WHERE item_id LIKE 'tat-%' AND (item_id LIKE '%-face' OR item_id LIKE '%-hand-r' OR item_id LIKE '%-elbow-l' OR item_id LIKE '%-elbow-r');
UPDATE appearance SET body = jsonb_set(body, '{tattoos}', (
  SELECT COALESCE(jsonb_agg(regexp_replace(regexp_replace(regexp_replace(regexp_replace(t,
    '-face$', '-trap-l'), '-hand-r$', '-trap-r'), '-elbow-l$', '-thigh-l'), '-elbow-r$', '-thigh-r')), '[]'::jsonb)
  FROM jsonb_array_elements_text(body->'tattoos') AS t))
WHERE jsonb_typeof(body->'tattoos') = 'array';`,
  },
  {
    // «Донат»: every Telegram Stars payment, once (the charge id); the currency is credited in the same transaction
    id: "v2-129-donate",
    sql: `CREATE TABLE IF NOT EXISTS donate_payments (
  charge_id TEXT PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id),
  pack TEXT NOT NULL,
  stars INTEGER NOT NULL,
  currency TEXT NOT NULL,
  amount BIGINT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS donate_payments_player ON donate_payments (player_id, at);`,
  },
  {
    // «Баул»: what lies in the bag now (rolled for its level; the preview shows it, «Забрать» takes it)
    id: "v2-130-baul",
    sql: `CREATE TABLE IF NOT EXISTS baul_packs (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  level INT NOT NULL,
  pack JSONB NOT NULL
);`,
  },
  {
    // «Баул»: the new contents (the user's level-30 maxima) — the bags rolled before are rolled anew
    id: "v2-131-baul-repack",
    sql: `DELETE FROM baul_packs;`,
  },
  {
    // «Баул»: the papirosy, the guns and the tickets back in it — rolled anew once more
    id: "v2-132-baul-repack",
    sql: `DELETE FROM baul_packs;`,
  },
  {
    // «Баул»: the tickets of the wheel at most 5
    id: "v2-133-baul-repack",
    sql: `DELETE FROM baul_packs;`,
  },
  {
    // «Баул»: the нычки each drawn from the whole list
    id: "v2-134-baul-repack",
    sql: `DELETE FROM baul_packs;`,
  },
  {
    // «Баул»: no free bags for the levels any more (the user 2026-11-25): every bag costs 20 слитков
    id: "v2-135-baul-no-free",
    sql: `DELETE FROM player_counters WHERE key = 'baul_free';`,
  },
  {
    // «Баул»: the guns by the user's ranges at 30
    id: "v2-136-baul-repack",
    sql: `DELETE FROM baul_packs;`,
  },
  {
    // the load (the user 2026-11-25): the stale-duel check reads only the open and running duels
    id: "v2-137-duels-live-index",
    sql: `CREATE INDEX IF NOT EXISTS duels_live ON duels (status, created_at, accepted_at) WHERE status IN ('open', 'playing');`,
  },
  {
    // the load: the authority top and a player's place in it, the online count
    id: "v2-138-players-xp-index",
    sql: `CREATE INDEX IF NOT EXISTS players_xp ON players (xp DESC, id) WHERE banned_at IS NULL;
CREATE INDEX IF NOT EXISTS players_seen ON players (last_seen_at) WHERE banned_at IS NULL;`,
  },
  {
    // the load: the player's state reads today's hits and the fights he has not looked at yet on every poll
    id: "v2-139-state-indexes",
    sql: `CREATE INDEX IF NOT EXISTS boss_hits_player_time ON boss_hits (player_id, created_at);
CREATE INDEX IF NOT EXISTS fights_unseen ON fights (player_id, id) WHERE seen = false;`,
  },
  {
    // Фокус → «Псих» among the mentors (the user 2026-11-25): Солнце opens with Утилизатор's passes now — the passes of
    // Фокус the players kept for Солнце become Утилизатор's
    // (taken back by v2-141 the same day: the user keeps Фокус's passes where they are — he comes back later)
    id: "v2-140-fokus-mentor-keys",
    sql: `SELECT 1;`,
  },
  {
    // the user 2026-11-25: «Фокуса мы потом добавим, его пропуски никуда не деваем» — v2-140 (already run on the live
    // base: every player's Фокус passes were moved to Утилизатор's and zeroed) is undone: each player gets back the
    // Фокус passes he had then (his ledger of them up to that moment) and as many Утилизатор's are taken off (not below 0)
    id: "v2-141-fokus-keys-back",
    sql: `CREATE TEMP TABLE fokus_back AS
  SELECT l.player_id, GREATEST(0, SUM(l.delta))::int AS n FROM ledger l
  WHERE l.kind = 'item' AND l.key = 'key-fokus'
    AND l.created_at < COALESCE((SELECT value::timestamptz FROM schema_meta WHERE key = 'migration:v2-140-fokus-mentor-keys'), '-infinity'::timestamptz)
    AND EXISTS (SELECT 1 FROM inventory i WHERE i.player_id = l.player_id AND i.item_id = 'key-fokus')
  GROUP BY l.player_id;
DELETE FROM fokus_back WHERE n <= 0;
UPDATE inventory i SET qty = i.qty + b.n, updated_at = now() FROM fokus_back b WHERE i.player_id = b.player_id AND i.item_id = 'key-fokus';
UPDATE inventory i SET qty = GREATEST(0, i.qty - b.n), updated_at = now() FROM fokus_back b WHERE i.player_id = b.player_id AND i.item_id = 'key-utilizator';
DROP TABLE fokus_back;`,
  },
  {
    // friends (the user 2026-11-25): requests from one player to another, and the friends both ways (systems/friends.ts)
    id: "v2-142-friends",
    sql: `CREATE TABLE IF NOT EXISTS friend_requests (
  from_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS friend_requests_to ON friend_requests (to_id, created_at);
CREATE TABLE IF NOT EXISTS friends (
  player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  friend_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  since TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, friend_id)
);`,
  },
  {
    // «Бандитский фарт» (the user 2026-11-26, systems/bandit.ts): a player's free spins and the kopecks of his wins
    id: "v2-143-bandit",
    sql: `CREATE TABLE IF NOT EXISTS bandit_state (
  player_id INT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  free INT NOT NULL DEFAULT 0,
  free_bet INT NOT NULL DEFAULT 0,
  carry DOUBLE PRECISION NOT NULL DEFAULT 0,
  spins INT NOT NULL DEFAULT 0,
  won BIGINT NOT NULL DEFAULT 0
);`,
  },
  {
    // «Бандитский фарт»: the machine's experience (1 per rouble bet)
    id: "v2-144-bandit-xp",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS xp BIGINT NOT NULL DEFAULT 0;`,
  },
  {
    // «Бандитский фарт»: the matchboxes won (spent on the chest for a tattoo)
    id: "v2-145-bandit-boxes",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS boxes BIGINT NOT NULL DEFAULT 0;`,
  },
  {
    // «Бандитский фарт»: the bonus game «Русская рулетка» (3+ revolvers) — the pulls left, the chamber with the round,
    // the pulls made, the bet it was won with
    id: "v2-146-bandit-roulette",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS roul_left INT NOT NULL DEFAULT 0;
ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS roul_round INT NOT NULL DEFAULT 0;
ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS roul_pulls INT NOT NULL DEFAULT 0;
ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS roul_bet INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Бандитский фарт»: the blue matchboxes — the roulette's win (the spins give the red ones)
    id: "v2-147-bandit-blue",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS blue BIGINT NOT NULL DEFAULT 0;`,
  },
  {
    // «Бандитский фарт»: the player's last bet (it stays until he changes it)
    id: "v2-148-bandit-bet",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS bet INT NOT NULL DEFAULT 1;`,
  },
  {
    // «Бандитский фарт»: the free attempts — one every 2 hours, 12 at most (content/bandit.ts banditGifts): how many were
    // kept and when (everybody starts full)
    id: "v2-149-bandit-gifts",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS gifts INT NOT NULL DEFAULT 12;
ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS gifts_at TIMESTAMPTZ NOT NULL DEFAULT now();`,
  },
  {
    // «Ворон» came into the game (the user 2026-11-27): who got the royal flush before and was promised him gets him now
    id: "v2-150-raven-promised",
    sql: `INSERT INTO inventory (player_id, item_id, qty, source)
SELECT DISTINCT p.player_id, 'raven', 1, 'promise:raven' FROM promises p WHERE p.what = 'raven'
ON CONFLICT (player_id, item_id) DO UPDATE SET qty = GREATEST(inventory.qty, 1);`,
  },
  {
    // «Русская рулетка»: the clicks' blue boxes wait in the pot until he stops or all the pulls click — the shot burns
    // them (the user 2026-11-27)
    id: "v2-151-roulette-pot",
    sql: `ALTER TABLE bandit_state ADD COLUMN IF NOT EXISTS roul_pot INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Взлом»: the padlocks paid in gold bars (all of them — the richer loot)
    id: "v2-152-heist-gold",
    sql: `ALTER TABLE heist_boxes ADD COLUMN IF NOT EXISTS gold_paid INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Поддержка»: the players' complaints, ideas and bugs, and the admin's answers (systems/support.ts)
    id: "v2-153-support",
    sql: `CREATE TABLE IF NOT EXISTS support_tickets (
      id SERIAL PRIMARY KEY,
      player_id INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      reply TEXT,
      replied_at TIMESTAMPTZ,
      reply_by TEXT,
      reply_seen BOOLEAN NOT NULL DEFAULT false
    );
    CREATE INDEX IF NOT EXISTS support_tickets_player ON support_tickets (player_id, id DESC);
    CREATE INDEX IF NOT EXISTS support_tickets_open ON support_tickets (id DESC) WHERE reply IS NULL;`,
  },
  {
    // «Лагеря»: when the leader picked the camp — the camp is taken when the clan takes its main building after that
    // (the main buildings are nobody's: every clan can go all the way up), and the old holds of the main ones go
    id: "v2-154-camp-at",
    sql: `ALTER TABLE clans ADD COLUMN IF NOT EXISTS raid_camp_at TIMESTAMPTZ;
    UPDATE clans SET raid_camp_at = now() WHERE raid_camp IS NOT NULL AND raid_camp_at IS NULL;
    ALTER TABLE raid_progress ADD COLUMN IF NOT EXISTS breaks INT NOT NULL DEFAULT 0;`,
  },
  {
    // «Лагеря»: no protection after a capture any more (the user 2026-11-29)
    id: "v2-155-camp-no-protect",
    sql: `UPDATE raid_holds SET protect_until = NULL WHERE protect_until IS NOT NULL;`,
  },
  {
    // «Лагеря»: the wins spent breaking a barricade (v2-154 had run in production before this line was added to it)
    id: "v2-156-raid-breaks",
    sql: `ALTER TABLE raid_progress ADD COLUMN IF NOT EXISTS breaks INT NOT NULL DEFAULT 0;
    UPDATE clans SET raid_camp_at = now() WHERE raid_camp IS NOT NULL AND raid_camp_at IS NULL;`,
  },
  {
    // «Колесо удачи»: the jackpot starts from 2 500 (was 300) — the one now below it is raised to it
    id: "v2-157-jackpot-2500",
    sql: `UPDATE fortune_global SET jackpot = GREATEST(jackpot, 2500) WHERE id='_all';`,
  },
  {
    // a fight's health past 2 147 483 647 (Солнце in «Авторитетный» — 6 000 000 000) did not fit the INT column:
    // «Что-то пошло не так» on the door
    id: "v2-158-fight-hp-bigint",
    sql: `ALTER TABLE fights ALTER COLUMN hp_max TYPE BIGINT;
    ALTER TABLE raid_fights ALTER COLUMN hp_max TYPE BIGINT;`,
  },
  {
    // one hit (a pack of 5 000) past 2 147 483 647 did not fit (bosses of 200 000 000 000 coming, the user 2026-11-29)
    id: "v2-159-hit-damage-bigint",
    sql: `ALTER TABLE boss_hits ALTER COLUMN damage TYPE BIGINT;`,
  },
  {
    // the admin's «Слежка»: the last 24 hours of the ledger by time
    id: "v2-160-ledger-at",
    sql: `CREATE INDEX IF NOT EXISTS ledger_at ON ledger (created_at);`,
  },
  {
    // «Колесо удачи»: the jackpot's row back after a wipe emptied the table (the spins could not add to it)
    id: "v2-161-fortune-row",
    sql: `INSERT INTO fortune_global (id, jackpot) VALUES ('_all', 2500) ON CONFLICT DO NOTHING;`,
  },
];
