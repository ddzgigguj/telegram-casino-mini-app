-- Regular (non-NFT) Telegram gifts as prizes (server/regularGifts.ts).
ALTER TABLE gift_collections ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'nft';
ALTER TABLE gift_collections ADD COLUMN IF NOT EXISTS tg_gift_id text;
