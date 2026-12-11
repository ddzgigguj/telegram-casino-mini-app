-- Poker cannot be played without tables: create a default set when there are none.
-- Blinds and buy-ins are in USD chips; the buy-in is paid from Stars (1 USD = 50 Stars).
DO $$ BEGIN
  IF to_regclass('public.poker_tables') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM poker_tables WHERE is_active = true) THEN
    INSERT INTO poker_tables (name, country_flag, "limit", max_seats, small_blind, big_blind, min_buy_in, max_buy_in, rake_percent, rake_cap, is_active) VALUES
      ('Новичок',   '🌱', 'NL2',   6, 0.01, 0.02,   0.80,   2.00, 5, 3, true),
      ('Классика',  '♠️', 'NL10',  6, 0.05, 0.10,   4.00,  10.00, 5, 3, true),
      ('Хайроллер', '💎', 'NL50',  6, 0.25, 0.50,  20.00,  50.00, 5, 3, true),
      ('VIP',       '👑', 'NL200', 6, 1.00, 2.00,  80.00, 200.00, 5, 3, true);
  END IF;
END $$;
