-- Audit fixes: exact money type, constraints, indexes, new tables.
-- Idempotent: safe to run on a database that was created by `drizzle-kit push`
-- from the current schema, and on an old database created from the previous schema.

-- ---------- D-02: money as NUMERIC(18,2) instead of REAL ----------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('users','balance'), ('users','stars_balance'), ('users','total_deposited'), ('users','referral_balance'),
      ('bets','amount'), ('bets','payout'),
      ('withdrawals','amount'),
      ('settings','poker_bot1_budget_used'), ('settings','poker_bot2_budget_used'), ('settings','poker_bot3_budget_used'),
      ('settings','egypt_max_profit'), ('settings','minedrop_max_profit'), ('settings','max_absolute_win'),
      ('promo_codes','bonus_amount'),
      ('user_slot_sessions','session_profit'), ('user_slot_sessions','total_wagered'), ('user_slot_sessions','total_won'),
      ('raffles','min_deposit'),
      ('tournaments','entry_fee'), ('tournaments','prize_pool'),
      ('tournament_entries','score'), ('tournament_entries','wagered'), ('tournament_entries','prize'),
      ('balance_history','amount'), ('balance_history','balance_after'),
      ('poker_tables','small_blind'), ('poker_tables','big_blind'), ('poker_tables','min_buy_in'), ('poker_tables','max_buy_in'),
      ('poker_seats','chip_stack'),
      ('poker_hands','small_blind'), ('poker_hands','big_blind'), ('poker_hands','pot'), ('poker_hands','rake'), ('poker_hands','current_bet'),
      ('player_hands','bet_amount'), ('player_hands','total_bet_in_hand'), ('player_hands','win_amount')
    ) AS t(tbl, col)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = r.col AND data_type IN ('real', 'double precision')
    ) THEN
      EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE numeric(18,2) USING round(%I::numeric, 2)', r.tbl, r.col, r.col);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'referral_count' AND data_type = 'real') THEN
    ALTER TABLE users ALTER COLUMN referral_count TYPE integer USING round(referral_count)::integer;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'bets' AND column_name = 'multiplier' AND data_type = 'real') THEN
    ALTER TABLE bets ALTER COLUMN multiplier TYPE double precision;
  END IF;
END $$;

-- ---------- New columns ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_earned numeric(18,2) DEFAULT 0;
ALTER TABLE bets ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'usd';
ALTER TABLE balance_history ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'usd';

-- ---------- New tables ----------
CREATE TABLE IF NOT EXISTS game_rounds (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  game_type text NOT NULL,
  currency text NOT NULL DEFAULT 'usd',
  bet_amount numeric(18,2) NOT NULL,
  state text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  payout numeric(18,2) DEFAULT 0,
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deposits (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  network text NOT NULL,
  amount numeric(18,2) NOT NULL,
  tx_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamp DEFAULT now(),
  processed_at timestamp,
  processed_by text
);

CREATE TABLE IF NOT EXISTS stars_payments (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  amount numeric(18,2) NOT NULL,
  charge_id text NOT NULL,
  created_at timestamp DEFAULT now()
);

-- ---------- D-04: remove duplicates that would block unique constraints ----------
DELETE FROM promo_code_usage a USING promo_code_usage b
  WHERE a.user_id = b.user_id AND a.promo_code_id = b.promo_code_id AND a.ctid > b.ctid;
DELETE FROM tournament_entries a USING tournament_entries b
  WHERE a.tournament_id = b.tournament_id AND a.user_id = b.user_id AND a.ctid > b.ctid;
DELETE FROM raffle_entries a USING raffle_entries b
  WHERE a.raffle_id = b.raffle_id AND a.user_id = b.user_id AND a.ctid > b.ctid;
DELETE FROM user_slot_sessions a USING user_slot_sessions b
  WHERE a.user_id = b.user_id AND a.game_type = b.game_type AND a.ctid > b.ctid;

-- ---------- D-04: unique constraints and indexes ----------
CREATE UNIQUE INDEX IF NOT EXISTS uq_promo_usage_user_code ON promo_code_usage (user_id, promo_code_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_entry_user ON tournament_entries (tournament_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_raffle_entry_user ON raffle_entries (raffle_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_slot_session_user_game ON user_slot_sessions (user_id, game_type);
CREATE UNIQUE INDEX IF NOT EXISTS uq_deposits_tx_hash ON deposits (tx_hash);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stars_payments_charge ON stars_payments (charge_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_seat ON poker_seats (table_id, seat_number) WHERE is_active = true;
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_player ON poker_seats (table_id, user_id) WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_bets_user_created ON bets (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bets_created ON bets (created_at);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals (user_id);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals (status);
CREATE INDEX IF NOT EXISTS idx_balance_history_user_created ON balance_history (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages (created_at);
CREATE INDEX IF NOT EXISTS idx_poker_seats_user ON poker_seats (user_id);
CREATE INDEX IF NOT EXISTS idx_game_rounds_user_game_status ON game_rounds (user_id, game_type, status);
CREATE INDEX IF NOT EXISTS idx_deposits_status ON deposits (status);

-- ---------- D-04: foreign keys ----------
-- NOT VALID: enforced for new rows without failing on historical orphans.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('bets_user_id_users_id_fk', 'bets', 'user_id', 'users', 'id'),
      ('withdrawals_user_id_users_id_fk', 'withdrawals', 'user_id', 'users', 'id'),
      ('balance_history_user_id_users_id_fk', 'balance_history', 'user_id', 'users', 'id'),
      ('promo_code_usage_user_id_users_id_fk', 'promo_code_usage', 'user_id', 'users', 'id'),
      ('promo_code_usage_promo_code_id_promo_codes_id_fk', 'promo_code_usage', 'promo_code_id', 'promo_codes', 'id'),
      ('user_slot_sessions_user_id_users_id_fk', 'user_slot_sessions', 'user_id', 'users', 'id'),
      ('raffle_entries_user_id_users_id_fk', 'raffle_entries', 'user_id', 'users', 'id'),
      ('tournament_entries_user_id_users_id_fk', 'tournament_entries', 'user_id', 'users', 'id'),
      ('game_rounds_user_id_users_id_fk', 'game_rounds', 'user_id', 'users', 'id'),
      ('deposits_user_id_users_id_fk', 'deposits', 'user_id', 'users', 'id'),
      ('stars_payments_user_id_users_id_fk', 'stars_payments', 'user_id', 'users', 'id')
    ) AS t(name, tbl, col, ref_tbl, ref_col)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.name) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I (%I) ON DELETE CASCADE NOT VALID',
        r.tbl, r.name, r.col, r.ref_tbl, r.ref_col
      );
    END IF;
  END LOOP;
END $$;
