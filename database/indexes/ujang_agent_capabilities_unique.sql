-- Branch-only artifact. Do not apply to Production without separate Owner approval.
-- Prevent duplicate capability rows for the same Owner, agent, and tool.
CREATE UNIQUE INDEX IF NOT EXISTS ujang_agent_capabilities_owner_agent_code_uidx
  ON public.ujang_agent_capabilities (owner_id, agent_id, capability_code);
