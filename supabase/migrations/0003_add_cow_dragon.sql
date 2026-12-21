-- Add cow and dragon to allowed mascot animal IDs
alter table public.profiles drop constraint if exists profiles_partner_animal_check;
alter table public.profiles drop constraint if exists profiles_friend_animal_check;
alter table public.profiles add constraint profiles_partner_animal_check
  check (partner_animal in ('bunny','cat','shiba','bear','duck','frog','fox','panda','cow','dragon'));
alter table public.profiles add constraint profiles_friend_animal_check
  check (friend_animal in ('bunny','cat','shiba','bear','duck','frog','fox','panda','cow','dragon'));
