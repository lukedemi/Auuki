-- The rides a host has made, listed for them on any device (GET /api/host/rides).
-- Applied to the remote D1 on Dec 1, 2026; schema.sql has these columns for a fresh one.
ALTER TABLE group_rides ADD COLUMN host_id TEXT;
ALTER TABLE group_rides ADD COLUMN keys TEXT;
ALTER TABLE group_rides ADD COLUMN join_hash2 TEXT;
ALTER TABLE group_rides ADD COLUMN host_hash2 TEXT;
-- "Name <strava:123>" → strava:123; a household email stays itself
UPDATE group_rides SET host_id = CASE
    WHEN instr(host, '<') > 0 AND substr(host, -1) = '>' THEN substr(host, instr(host, '<') + 1, length(host) - instr(host, '<') - 1)
    ELSE host END
WHERE host_id IS NULL;
CREATE INDEX IF NOT EXISTS group_rides_host ON group_rides(host_id, start_at);
