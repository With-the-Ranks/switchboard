-- Supports looking up recent messages to a given number (POST /messages/recently-sent).
--
-- A plain create index blocks writes to sms.outbound_messages while it builds. In production,
-- build it ahead of the deploy so that this migration is a no-op. If the table is a hypertable:
--
--   create index outbound_messages_to_number_created_at_idx
--     on sms.outbound_messages (to_number, created_at desc)
--     with (timescaledb.transaction_per_chunk);
--
-- and if it is a regular table, use create index concurrently instead.
create index if not exists outbound_messages_to_number_created_at_idx
  on sms.outbound_messages (to_number, created_at desc);
