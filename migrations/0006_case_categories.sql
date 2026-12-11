-- Case categories: the admin groups cases under named sections.
CREATE TABLE IF NOT EXISTS case_categories (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp DEFAULT now()
);
ALTER TABLE cases ADD COLUMN IF NOT EXISTS category_id varchar;
