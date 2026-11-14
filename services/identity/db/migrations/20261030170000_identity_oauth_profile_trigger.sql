-- FR-1.1, FR-1.2, FR-1.3: OAuth providers (Google) populate `full_name` or
-- `name` in `raw_user_meta_data` rather than `display_name`. Coalesce across all
-- three and cap to 50 characters (`domain/display-name.ts`) before falling back
-- to the email local part.

CREATE OR REPLACE FUNCTION identity.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into identity.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
        split_part(new.email, '@', 1)
      ),
      50
    )
  );
  return new;
end;
$$;
