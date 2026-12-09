-- Isolate Gota Pati designs into their own sub-catalog (is_gotapati = 1)
-- without deleting any design rows, metadata, prices, or engagement counters.
ALTER TABLE designs ADD COLUMN is_gotapati INTEGER NOT NULL DEFAULT 0;

UPDATE designs
   SET is_gotapati = 1
 WHERE design_id IN (
   SELECT design_id
     FROM design_metadata
    WHERE LOWER(TRIM(fabric_type)) = 'gota pati'
 );
