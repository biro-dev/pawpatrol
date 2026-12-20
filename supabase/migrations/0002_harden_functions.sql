-- Harden SECURITY DEFINER trigger/helper functions flagged by Supabase security advisor
alter function public._generate_invite_code() set search_path = public;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.enforce_group_member_rules() from public, anon, authenticated;
revoke execute on function public.is_group_member(uuid) from public, anon;
revoke execute on function public.shares_group_with(uuid) from public, anon;
revoke execute on function public.all_in_group(uuid, uuid[]) from public, anon;
