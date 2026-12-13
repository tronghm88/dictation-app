-- spec 004 contracts/setup-cli.md: `device:library` writes an audit row (actor cli).
-- data-model §6 lists no kind for it, so one is added here.
ALTER TYPE "audit_kind" ADD VALUE 'device_library';
