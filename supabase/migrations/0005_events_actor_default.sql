-- 0005: events.actor_type default 'system'
-- The route layer (TECH §11.6: "source is set by server code") writes
-- pipeline/sandbox/telegram events without an explicit actor_type; the
-- §3.1 table declares it NOT NULL with no default, so every insert failed
-- silently against a live DB. System is the correct semantic for
-- server-originated rows; explicit actor_type values keep working.

alter table events
  alter column actor_type set default 'system';
