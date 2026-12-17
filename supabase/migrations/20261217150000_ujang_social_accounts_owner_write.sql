-- Allow verified Owner JWT to upsert/update their own ujang_social_accounts rows
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ujang_social_accounts' AND policyname = 'ujang_social_accounts_owner_insert'
  ) THEN
    CREATE POLICY ujang_social_accounts_owner_insert
      ON public.ujang_social_accounts
      FOR INSERT
      TO authenticated
      WITH CHECK (
        owner_id = (SELECT auth.uid())
        AND owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'ujang_social_accounts' AND policyname = 'ujang_social_accounts_owner_update'
  ) THEN
    CREATE POLICY ujang_social_accounts_owner_update
      ON public.ujang_social_accounts
      FOR UPDATE
      TO authenticated
      USING (
        owner_id = (SELECT auth.uid())
        AND owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid
      )
      WITH CHECK (
        owner_id = (SELECT auth.uid())
        AND owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid
      );
  END IF;
END $$;
