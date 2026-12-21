import {
  createEmitter,
  generateId,
  getSupabase,
  isSupabaseConfigured,
  readJSON,
  removeKey,
  writeJSON,
} from '../config/supabase';
import type { AnimalId, AvatarConfig, DistanceUnit, UserProfile } from '../types/models';
import { FloatingAvatarBridge } from '../native/FloatingAvatarBridge';

// -----------------------------------------------------------------------------
// Constants / mapping
// -----------------------------------------------------------------------------
export const PROFILE_COLUMNS =
  'id, display_name, partner_animal, partner_color, friend_animal, friend_color, ' +
  'floating_partner_enabled, floating_friends_enabled, share_with_partner, share_with_friends, ' +
  'distance_unit, created_at';

export interface ProfileRow {
  id: string;
  display_name: string;
  partner_animal: AnimalId;
  partner_color: string;
  friend_animal: AnimalId;
  friend_color: string;
  floating_partner_enabled: boolean;
  floating_friends_enabled: boolean;
  share_with_partner: boolean;
  share_with_friends: boolean;
  distance_unit: DistanceUnit;
  created_at: string;
}

export function mapProfileRow(row: ProfileRow, pushToken: string | null = null): UserProfile {
  return {
    id: row.id,
    displayName: row.display_name,
    partnerAvatar: { animal: row.partner_animal, color: row.partner_color },
    friendAvatar: { animal: row.friend_animal, color: row.friend_color },
    floatingPartnerEnabled: row.floating_partner_enabled,
    floatingFriendsEnabled: row.floating_friends_enabled,
    pushToken,
    shareWithPartner: row.share_with_partner,
    shareWithFriends: row.share_with_friends,
    distanceUnit: row.distance_unit,
    createdAt: row.created_at,
  };
}

export type ProfilePatch = Partial<Omit<UserProfile, 'id' | 'createdAt' | 'pushToken'>>;

function toRowPatch(patch: ProfilePatch): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (patch.displayName !== undefined) row.display_name = patch.displayName.trim().slice(0, 40) || 'Friend';
  if (patch.partnerAvatar) {
    row.partner_animal = patch.partnerAvatar.animal;
    row.partner_color = patch.partnerAvatar.color;
  }
  if (patch.friendAvatar) {
    row.friend_animal = patch.friendAvatar.animal;
    row.friend_color = patch.friendAvatar.color;
  }
  if (patch.floatingPartnerEnabled !== undefined) row.floating_partner_enabled = patch.floatingPartnerEnabled;
  if (patch.floatingFriendsEnabled !== undefined) row.floating_friends_enabled = patch.floatingFriendsEnabled;
  if (patch.shareWithPartner !== undefined) row.share_with_partner = patch.shareWithPartner;
  if (patch.shareWithFriends !== undefined) row.share_with_friends = patch.shareWithFriends;
  if (patch.distanceUnit !== undefined) row.distance_unit = patch.distanceUnit;
  return row;
}

/** Partner and Friend Circle avatars must use different animals. */
export function validateAvatars(partner: AvatarConfig, friend: AvatarConfig): { valid: boolean; reason?: string } {
  if (partner.animal === friend.animal) {
    return { valid: false, reason: 'Pick a different animal for your Friend Circle than for your Partner.' };
  }
  return { valid: true };
}

export function buildDefaultProfile(id: string, displayName = 'Friend'): UserProfile {
  return {
    id,
    displayName,
    partnerAvatar: { animal: 'bunny', color: '#FF9EBB' },
    friendAvatar: { animal: 'cat', color: '#7ED9C3' },
    floatingPartnerEnabled: true,
    floatingFriendsEnabled: true,
    pushToken: null,
    shareWithPartner: true,
    shareWithFriends: true,
    distanceUnit: 'km',
    createdAt: new Date().toISOString(),
  };
}

// -----------------------------------------------------------------------------
// Local keys + state
// -----------------------------------------------------------------------------
const KEY_DEMO_USER = 'demo.userId';
const KEY_DEMO_PROFILES = 'demo.profiles';
const KEY_PUSH_TOKEN = 'auth.pushToken';
const KEY_ONBOARDED = 'auth.onboarded';
const KEY_CACHED_PROFILE = 'auth.cachedProfile';

let cachedUserId: string | null = null;
let authSubscribed = false;
const authEmitter = createEmitter<string | null>();

/** Synchronous accessor (null until `initAuth()` has resolved). */
export function getCachedUserId(): string | null {
  return cachedUserId;
}

function setUser(id: string | null): void {
  if (cachedUserId !== id) {
    cachedUserId = id;
    authEmitter.emit(id);
  }
}

// -----------------------------------------------------------------------------
// Demo profile registry (Demo Mode only)
// -----------------------------------------------------------------------------
export const DEMO_PARTNER_ID = 'demo-partner-0001';
export const DEMO_FRIEND_IDS = ['demo-friend-0001', 'demo-friend-0002', 'demo-friend-0003'] as const;

function demoSeedProfiles(): UserProfile[] {
  const now = new Date().toISOString();
  const base = (id: string, name: string, partner: AnimalId, friend: AnimalId, pc: string, fc: string): UserProfile => ({
    ...buildDefaultProfile(id, name),
    partnerAvatar: { animal: partner, color: pc },
    friendAvatar: { animal: friend, color: fc },
    createdAt: now,
  });
  return [
    base(DEMO_PARTNER_ID, 'Mochi', 'shiba', 'panda', '#FFD6A5', '#CDEBF7'),
    base(DEMO_FRIEND_IDS[0], 'Biscuit', 'bear', 'fox', '#E8C9A0', '#FFC8A2'),
    base(DEMO_FRIEND_IDS[1], 'Pip', 'duck', 'frog', '#FFF1A8', '#B8E6B0'),
    base(DEMO_FRIEND_IDS[2], 'Luna', 'cat', 'bunny', '#D8C8F0', '#FFD1E0'),
  ];
}

async function loadDemoProfiles(): Promise<Record<string, UserProfile>> {
  const stored = await readJSON<Record<string, UserProfile>>(KEY_DEMO_PROFILES, {});
  for (const p of demoSeedProfiles()) {
    if (!stored[p.id]) stored[p.id] = p;
  }
  return stored;
}

// -----------------------------------------------------------------------------
// Session
// -----------------------------------------------------------------------------
/**
 * If native FloatingAvatarService rotated Supabase tokens while JS was closed,
 * hydrate JS Auth via `setSession()` BEFORE `getSession()` / `startAutoRefresh()` runs
 * so refresh-token reuse detection never revokes anonymous sessions.
 */
export async function hydrateNativeRefreshedSession(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const rotated = await FloatingAvatarBridge.consumeRefreshedTokens();
    if (!rotated) return;
    const { data, error } = await getSupabase().auth.setSession({
      access_token: rotated.accessToken,
      refresh_token: rotated.refreshToken,
    });
    if (!error && data.session?.user.id) {
      setUser(data.session.user.id);
    }
  } catch (err) {
    console.warn('[authService] hydrateNativeRefreshedSession failed:', err);
  }
}

/**
 * Restore any persisted session. Call once at app start.
 * Resolves with the user id, or null when the user still has to sign in / onboard.
 */
export async function initAuth(): Promise<string | null> {
  if (!isSupabaseConfigured()) {
    const id = await readJSON<string | null>(KEY_DEMO_USER, null);
    setUser(id);
    return id;
  }
  await hydrateNativeRefreshedSession();
  const sb = getSupabase();
  const { data } = await sb.auth.getSession();
  setUser(data.session?.user.id ?? null);

  if (!authSubscribed) {
    authSubscribed = true;
    sb.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user.id ?? null);
    });
  }
  return cachedUserId;
}

export async function getCurrentUserId(): Promise<string | null> {
  if (cachedUserId) return cachedUserId;
  return initAuth();
}

export function subscribeToAuthChanges(listener: (userId: string | null) => void): () => void {
  return authEmitter.subscribe(listener);
}

/** Frictionless sign-in (no email needed). Requires "Anonymous sign-ins" enabled in Supabase Auth. */
export async function signInAnonymously(displayName: string): Promise<UserProfile> {
  const name = displayName.trim().slice(0, 40) || 'Friend';

  if (!isSupabaseConfigured()) {
    let id = await readJSON<string | null>(KEY_DEMO_USER, null);
    if (!id) {
      id = `demo-${generateId()}`;
      await writeJSON(KEY_DEMO_USER, id);
    }
    const profiles = await loadDemoProfiles();
    profiles[id] = { ...(profiles[id] ?? buildDefaultProfile(id)), displayName: name };
    await writeJSON(KEY_DEMO_PROFILES, profiles);
    setUser(id);
    return profiles[id];
  }

  const sb = getSupabase();
  let userId = (await sb.auth.getSession()).data.session?.user.id ?? null;
  if (!userId) {
    const { data, error } = await sb.auth.signInAnonymously({ options: { data: { display_name: name } } });
    if (error || !data.user) throw new Error(error?.message ?? 'Could not sign in');
    userId = data.user.id;
  }
  setUser(userId);
  return updateMyProfile({ displayName: name });
}

export async function signInWithEmailOtp(email: string): Promise<void> {
  if (!isSupabaseConfigured()) return; // Demo Mode: no-op, use signInAnonymously
  const { error } = await getSupabase().auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } });
  if (error) throw new Error(error.message);
}

export async function verifyEmailOtp(email: string, token: string): Promise<string> {
  const { data, error } = await getSupabase().auth.verifyOtp({ email: email.trim(), token: token.trim(), type: 'email' });
  if (error || !data.user) throw new Error(error?.message ?? 'Invalid code');
  setUser(data.user.id);
  return data.user.id;
}

export async function signOut(): Promise<void> {
  if (isSupabaseConfigured()) {
    await getSupabase().auth.signOut();
  } else {
    await removeKey(KEY_DEMO_USER);
  }
  await removeKey(KEY_PUSH_TOKEN);
  await removeKey(KEY_ONBOARDED);
  await removeKey(KEY_CACHED_PROFILE);
  setUser(null);
}

// -----------------------------------------------------------------------------
// Profiles
// -----------------------------------------------------------------------------
export async function fetchProfile(userId: string): Promise<UserProfile | null> {
  if (!isSupabaseConfigured()) {
    return (await loadDemoProfiles())[userId] ?? null;
  }
  const { data, error } = await getSupabase().from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const token = userId === cachedUserId ? await readJSON<string | null>(KEY_PUSH_TOKEN, null) : null;
  const profile = mapProfileRow(data as unknown as ProfileRow, token);
  if (userId === cachedUserId) {
    void writeJSON(KEY_CACHED_PROFILE, profile);
  }
  return profile;
}

export async function fetchProfiles(userIds: string[]): Promise<UserProfile[]> {
  if (userIds.length === 0) return [];
  if (!isSupabaseConfigured()) {
    const all = await loadDemoProfiles();
    return userIds.map((id) => all[id]).filter((p): p is UserProfile => !!p);
  }
  const { data, error } = await getSupabase().from('profiles').select(PROFILE_COLUMNS).in('id', userIds);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as ProfileRow[]).map((r) => mapProfileRow(r));
}

export async function getMyProfile(): Promise<UserProfile | null> {
  const id = await getCurrentUserId();
  if (!id) return null;
  try {
    const fresh = await fetchProfile(id);
    if (fresh) return fresh;
  } catch (err) {
    console.warn('[authService] getMyProfile network error, using offline cache:', err);
  }
  const cached = await readJSON<UserProfile | null>(KEY_CACHED_PROFILE, null);
  return cached && cached.id === id ? cached : null;
}

export async function updateMyProfile(patch: ProfilePatch): Promise<UserProfile> {
  const id = await getCurrentUserId();
  if (!id) throw new Error('Not signed in');

  const current = await getMyProfile();
  const nextPartner = patch.partnerAvatar ?? current?.partnerAvatar;
  const nextFriend = patch.friendAvatar ?? current?.friendAvatar;
  if (nextPartner && nextFriend) {
    const check = validateAvatars(nextPartner, nextFriend);
    if (!check.valid) throw new Error(check.reason);
  }

  if (!isSupabaseConfigured()) {
    const profiles = await loadDemoProfiles();
    const merged: UserProfile = { ...(profiles[id] ?? buildDefaultProfile(id)), ...patch, id };
    profiles[id] = merged;
    await writeJSON(KEY_DEMO_PROFILES, profiles);
    return merged;
  }

  const rowPatch = toRowPatch(patch);
  const sb = getSupabase();
  if (Object.keys(rowPatch).length === 0 && current) return current;
  const token = await readJSON<string | null>(KEY_PUSH_TOKEN, null);
  const { data, error } = await sb.from('profiles').update(rowPatch).eq('id', id).select(PROFILE_COLUMNS).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    // Profile row missing (trigger not applied yet) — create it.
    const { data: created, error: insertErr } = await sb
      .from('profiles')
      .insert({ id, ...rowPatch })
      .select(PROFILE_COLUMNS)
      .single();
    if (insertErr) throw new Error(insertErr.message);
    const createdProfile = mapProfileRow(created as unknown as ProfileRow, token);
    void writeJSON(KEY_CACHED_PROFILE, createdProfile);
    return createdProfile;
  }
  const updatedProfile = mapProfileRow(data as unknown as ProfileRow, token);
  void writeJSON(KEY_CACHED_PROFILE, updatedProfile);
  return updatedProfile;
}

/** Persist the device's Expo push token on the user's profile (used by `send-buzz-push`). Returns true if synced. */
export async function savePushToken(token: string | null): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    if (token) await writeJSON(KEY_PUSH_TOKEN, token);
    else await removeKey(KEY_PUSH_TOKEN);
    return true;
  }
  const id = await getCurrentUserId();
  if (!id) return false;
  const { error } = await getSupabase().from('profiles').update({ push_token: token }).eq('id', id);
  if (error) {
    console.warn('[authService] savePushToken failed:', error.message);
    return false;
  }
  if (token) await writeJSON(KEY_PUSH_TOKEN, token);
  else await removeKey(KEY_PUSH_TOKEN);
  return true;
}

export async function getSavedPushToken(): Promise<string | null> {
  return readJSON<string | null>(KEY_PUSH_TOKEN, null);
}

// -----------------------------------------------------------------------------
// Onboarding flag
// -----------------------------------------------------------------------------
export async function isOnboarded(): Promise<boolean> {
  return readJSON<boolean>(KEY_ONBOARDED, false);
}

export async function setOnboarded(value = true): Promise<void> {
  await writeJSON(KEY_ONBOARDED, value);
}

// -----------------------------------------------------------------------------
// Demo helpers
// -----------------------------------------------------------------------------
export async function getDemoProfiles(): Promise<UserProfile[]> {
  return Object.values(await loadDemoProfiles()).filter((p) => p.id.startsWith('demo-partner') || p.id.startsWith('demo-friend'));
}
