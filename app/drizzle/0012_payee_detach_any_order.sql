-- Hand-written (no schema change). The trigger of 0010 skipped its update when the workspace was already gone,
-- counting on the operations being deleted before the payees; Postgres fires the cascades of a workspace in an
-- order nothing guarantees, and a payee deleted first would leave operations with neither description nor payee.
-- The update now always runs: a payee whose operations are already gone costs one probe of "operation_payee".
CREATE OR REPLACE FUNCTION "payee_detach_operations"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "operation" SET "description" = OLD."name", "payee_id" = NULL WHERE "payee_id" = OLD."id" AND "description" IS NULL;
  RETURN OLD;
END
$$;
