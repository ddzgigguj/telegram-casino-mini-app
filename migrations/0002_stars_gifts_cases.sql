-- Stars become the main currency; Telegram NFT gifts, cases and the upgrader are added.
-- Runs once (tracked in app_migrations) inside one transaction.

-- ---------- 1. Return the stakes of unfinished USD rounds in Stars (1 USD = 50 Stars) ----------
INSERT INTO balance_history (user_id, currency, amount, balance_after, type, description)
SELECT r.user_id, 'stars', round(r.bet_amount * 50, 2), u.stars_balance + round(r.bet_amount * 50, 2), 'refund',
       'Unfinished ' || r.game_type || ' round returned (currency switch)'
FROM game_rounds r JOIN users u ON u.id = r.user_id
WHERE r.status = 'active' AND r.currency = 'usd' AND r.bet_amount > 0
  AND r.game_type NOT IN ('luxe_bonus', 'egypt_freespins', 'minedrop_freespins');

UPDATE users u SET stars_balance = u.stars_balance + s.total
FROM (
  SELECT user_id, round(sum(bet_amount) * 50, 2) AS total FROM game_rounds
  WHERE status = 'active' AND currency = 'usd' AND bet_amount > 0
    AND game_type NOT IN ('luxe_bonus', 'egypt_freespins', 'minedrop_freespins')
  GROUP BY user_id
) s WHERE u.id = s.user_id;

UPDATE game_rounds SET status = 'refunded', updated_at = now()
WHERE status = 'active' AND currency = 'usd'
  AND game_type NOT IN ('luxe_bonus', 'egypt_freespins', 'minedrop_freespins');

-- Free spins bought in USD keep working: their bet size is converted to Stars.
UPDATE game_rounds
SET currency = 'stars',
    bet_amount = round(bet_amount * 50, 2),
    state = jsonb_set(state::jsonb, '{betAmount}', to_jsonb(round(((state::jsonb ->> 'betAmount')::numeric) * 50, 2)))::text,
    updated_at = now()
WHERE status = 'active' AND currency = 'usd' AND (state::jsonb ? 'betAmount');

-- ---------- 2. Move USD balances to Stars ----------
INSERT INTO balance_history (user_id, currency, amount, balance_after, type, description)
SELECT id, 'stars', round(balance * 50, 2), stars_balance + round(balance * 50, 2), 'currency_convert',
       'Balance $' || balance || ' moved to Stars (1 USD = 50 Stars)'
FROM users WHERE balance > 0;

UPDATE users SET stars_balance = stars_balance + round(balance * 50, 2), balance = 0 WHERE balance > 0;

-- Referral balances and earnings are kept in Stars now
UPDATE users SET referral_balance = round(coalesce(referral_balance, 0) * 50, 2),
                 referral_earned = round(coalesce(referral_earned, 0) * 50, 2);

UPDATE users SET preferred_currency = 'stars';
ALTER TABLE users ALTER COLUMN balance SET DEFAULT 0;
ALTER TABLE users ALTER COLUMN preferred_currency SET DEFAULT 'stars';

-- ---------- 3. New tables ----------
CREATE TABLE IF NOT EXISTS gift_collections (
  id varchar PRIMARY KEY,
  name text NOT NULL,
  price_stars numeric(18,2) NOT NULL DEFAULT 0,
  image_url text,
  is_active boolean NOT NULL DEFAULT false,
  updated_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_gifts (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text REFERENCES users(id) ON DELETE SET NULL,
  collection_id text NOT NULL REFERENCES gift_collections(id),
  gift_name text,
  number integer,
  model text,
  backdrop text,
  symbol text,
  owned_gift_id text,
  transfer_star_count integer,
  sender_telegram_id text,
  source text NOT NULL,
  status text NOT NULL DEFAULT 'available',
  created_at timestamp DEFAULT now(),
  updated_at timestamp DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_gifts_owned_gift ON user_gifts (owned_gift_id);
CREATE INDEX IF NOT EXISTS idx_user_gifts_user_status ON user_gifts (user_id, status);
CREATE INDEX IF NOT EXISTS idx_user_gifts_collection_status ON user_gifts (collection_id, status);

CREATE TABLE IF NOT EXISTS cases (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  price_stars numeric(18,2) NOT NULL,
  image_url text,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS case_items (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id text NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  kind text NOT NULL,
  stars_amount numeric(18,2),
  collection_id text REFERENCES gift_collections(id),
  weight double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_case_items_case ON case_items (case_id);

-- Business account that receives and sends NFT gifts
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gifts_business_connection_id text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gifts_account_username text;
