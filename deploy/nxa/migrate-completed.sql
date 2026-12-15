-- Apply only to the exact VPS database, after a confirmed status CHECK rejection.
-- Does not touch RLS, permissions, existing rows, or any other table.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
    tbl oid := to_regclass('public.nxa_dev_goals');
    col smallint;
    kind text;
    c record;
    states text[];
    replacement text;
BEGIN
    IF tbl IS NULL THEN RAISE EXCEPTION 'Wrong database: NXA goals table absent'; END IF;
    SELECT attnum, format_type(atttypid,atttypmod) INTO STRICT col,kind
      FROM pg_attribute WHERE attrelid=tbl AND attname='status' AND NOT attisdropped;
    IF kind <> 'text' THEN RAISE EXCEPTION 'Unsupported status type: %',kind; END IF;
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS definition, conkey, convalidated
             FROM pg_constraint WHERE conrelid=tbl AND contype='c' AND col=ANY(conkey)
    LOOP
        IF c.conkey <> ARRAY[col] OR NOT c.convalidated
           OR c.definition !~ '^CHECK \(\(status = ANY \(ARRAY\[' THEN
            RAISE EXCEPTION 'Unexpected status constraint: %',c.conname;
        END IF;
        SELECT array_agg(DISTINCT matches[1] ORDER BY matches[1])
          INTO states FROM regexp_matches(c.definition, '''([A-Z_]+)''::text','g') m(matches);
        IF states = ARRAY['COMPLETED','FAILED','QUEUED','READY_REVIEW','RUNNING'] THEN CONTINUE; END IF;
        IF states IS DISTINCT FROM ARRAY['FAILED','QUEUED','READY_REVIEW','RUNNING'] THEN
            RAISE EXCEPTION 'Unexpected worker statuses: %',states;
        END IF;
        -- Re-validate the expected canonical expression before replacing it.
        IF regexp_replace(c.definition, '''[A-Z_]+''::text', 'STATE','g')
             <> 'CHECK ((status = ANY (ARRAY[STATE, STATE, STATE, STATE])))' THEN
            RAISE EXCEPTION 'Unexpected worker constraint expression';
        END IF;
        replacement := format('ALTER TABLE public.nxa_dev_goals DROP CONSTRAINT %1$I, ADD CONSTRAINT %1$I CHECK (status IN (%2$L,%3$L,%4$L,%5$L,%6$L))',
                              c.conname,'FAILED','QUEUED','READY_REVIEW','RUNNING','COMPLETED');
        EXECUTE replacement;
    END LOOP;
END $migration$;
COMMIT;
