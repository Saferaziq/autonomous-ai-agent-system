-- Retire Android/native device-control skills from the UJANG skill registry.
-- Scope is intentionally limited to these device-control skill codes.
-- General Android application development and security-review skills are not removed.
delete from public.ujang_skills
where skill_code in ('SK-AND-012','SK-AND-013','SK-AND-018','SK-AND-019','SK-V2-017');
