-- Stored so a retried message replays the same confirmation text instead of re-executing.
ALTER TABLE message_actions ADD COLUMN result_text text;
