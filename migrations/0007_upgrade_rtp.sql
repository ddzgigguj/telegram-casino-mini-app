-- Upgrade return-to-player and max chance set in the admin (shown to players as is).
ALTER TABLE settings ADD COLUMN IF NOT EXISTS upgrade_rtp_percent double precision DEFAULT 96;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS upgrade_max_chance_percent double precision DEFAULT 90;
