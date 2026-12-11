-- NFT collections can follow market floor prices automatically (server/giftMarket.ts).
ALTER TABLE gift_collections ADD COLUMN IF NOT EXISTS price_auto boolean NOT NULL DEFAULT true;
ALTER TABLE gift_collections ADD COLUMN IF NOT EXISTS market_floor_usd double precision;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gift_market_auto boolean DEFAULT true;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gift_star_usd double precision DEFAULT 0.015;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gift_markup_percent double precision DEFAULT 0;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gift_market_synced_at timestamp;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gift_market_data_date text;
