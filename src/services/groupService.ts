import {
  createEmitter,
  generateId,
  getSupabase,
  isSupabaseConfigured,
  readJSON,
  subscribeToTable,
  writeJSON,
} from '../config/supabase';
import type { AnimalId, AvatarConfig, Group, GroupMember, GroupType, InviteCode, UserProfile, UserStatus } from '../types/models';
import {
  DEMO_FRIEND_IDS,
  DEMO_PARTNER_ID,
  fetchProfiles,
  getCurrentUserId,
} from './authService';
import { submitMutation } from './offlineQueueService';

// -----------------------------------------------------------------------------
// Errors
// -----------------------------------------------------------------------------
export type GroupErrorCode =
  | 'not_authenticated'
  | 'invalid_group_type'
  | 'invalid_code'
  | 'code_expired'
  | 'code_used'
  | 'group_full'
  | 'already_paired'
  | 'already_member'
  | 'not_a_member'
  | 'not_group_creator'
  | 'cannot_remove_self'
  | 'member_not_found'
  | 'code_generation_failed'
  | 'unknown';

const FRIENDLY: Record<GroupErrorCode, string> = {
  not_authenticated: 'Please sign in first.',
  invalid_group_type: 'Unknown group type.',
  invalid_code: "That code doesn't look right. Double-check it and try again.",
  code_expired: 'That code has expired. Ask for a fresh one (they last 15 minutes).',
  code_used: 'That partner code was already used.',
  group_full: 'That group is already full.',
  already_paired: "You're already paired with a partner. Unpair first to join a new one.",
  already_member: "You're already in that group.",
  not_a_member: "You're not a member of that group.",
  not_group_creator: 'Only the circle creator can remove members.',
  cannot_remove_self: 'Use Leave Circle in Settings to leave your own circle.',
  member_not_found: 'That person is no longer in the circle.',
  code_generation_failed: 'Could not generate a code. Please try again.',
  unknown: 'Something went wrong. Please try again.',
};

export class GroupError extends Error {
  readonly code: GroupErrorCode;
  constructor(code: GroupErrorCode, rawMessage?: string) {
    super(FRIENDLY[code]);
    this.name = 'GroupError';
    this.code = code;
    if (code === 'unknown' && rawMessage) console.warn('[groupService]', rawMessage);
  }
}

function toGroupError(err: { message?: string } | null | undefined): GroupError {
  const msg = err?.message ?? '';
  const match = (Object.keys(FRIENDLY) as GroupErrorCode[]).find((c) => c !== 'unknown' && msg.includes(c));
  return new GroupError(match ?? 'unknown', msg);
}

// -----------------------------------------------------------------------------
// Pure helpers
// -----------------------------------------------------------------------------
export const INVITE_CODE_LENGTH = 6;
export const INVITE_TTL_MS = 15 * 60 * 1000;
export const MAX_MEMBERS: Record<GroupType, number> = { partner: 2, circle: 12 };
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeInviteCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, INVITE_CODE_LENGTH);
}

export function isValidInviteCodeFormat(input: string): boolean {
  return /^[A-Z0-9]{6}$/.test(input.trim().toUpperCase());
}

export function generateInviteCode(): string {
  let code = '';
  for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
    code += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
  }
  return code;
}

export function isInviteActive(invite: InviteCode, now = Date.now()): boolean {
  return new Date(invite.expiresAt).getTime() > now && !(invite.type === 'partner' && invite.used);
}

export function isStatusActive(status: UserStatus, now = Date.now()): boolean {
  return new Date(status.expiresAt).getTime() > now;
}

// -----------------------------------------------------------------------------
// Row mapping
// -----------------------------------------------------------------------------
interface GroupRow {
  id: string;
  type: GroupType;
  name: string | null;
  max_members: number;
  created_by?: string | null;
  created_at: string;
}
interface InviteRow {
  code: string;
  group_id: string;
  type: GroupType;
  expires_at: string;
  used: boolean;
}
interface StatusRow {
  group_id: string;
  user_id: string;
  preset_key: string | null;
  emoji: string | null;
  message: string | null;
  expires_at: string;
  updated_at: string;
}

const mapGroup = (r: GroupRow): Group => ({
  id: r.id,
  type: r.type,
  name: r.name,
  maxMembers: r.max_members,
  createdBy: r.created_by ?? null,
  createdAt: r.created_at,
});
const mapInvite = (r: InviteRow): InviteCode => ({
  code: r.code,
  groupId: r.group_id,
  type: r.type,
  expiresAt: r.expires_at,
  used: r.used,
});
const mapStatus = (r: StatusRow): UserStatus => ({
  groupId: r.group_id,
  userId: r.user_id,
  presetKey: r.preset_key,
  emoji: r.emoji,
  message: r.message,
  expiresAt: r.expires_at,
  updatedAt: r.updated_at,
});

// -----------------------------------------------------------------------------
// Demo store (AsyncStorage)
// -----------------------------------------------------------------------------
interface DemoState {
  groups: Group[];
  members: GroupMember[]; // without profile
  invites: InviteCode[];
  statuses: UserStatus[];
}
const KEY_DEMO = 'demo.groupState';
const demoChanged = createEmitter<{ groupId: string }>();

async function loadDemo(): Promise<DemoState> {
  return readJSON<DemoState>(KEY_DEMO, { groups: [], members: [], invites: [], statuses: [] });
}
async function saveDemo(state: DemoState): Promise<void> {
  await writeJSON(KEY_DEMO, state);
}

function demoMembersFor(type: GroupType): string[] {
  return type === 'partner' ? [DEMO_PARTNER_ID] : [...DEMO_FRIEND_IDS];
}

/**
 * Demo Mode only: pretend the other side(s) accepted your invite
 * (adds Mochi as partner, or three friends to a circle).
 */
export async function simulateDemoJoin(groupId: string): Promise<void> {
  const state = await loadDemo();
  const group = state.groups.find((g) => g.id === groupId);
  if (!group) return;
  for (const uid of demoMembersFor(group.type)) {
    if (!state.members.some((m) => m.groupId === groupId && m.userId === uid)) {
      state.members.push({ groupId, userId: uid, joinedAt: new Date().toISOString() });
    }
  }
  state.invites = state.invites.map((i) => (i.groupId === groupId && i.type === 'partner' ? { ...i, used: true } : i));
  await saveDemo(state);
  demoChanged.emit({ groupId });
}

// -----------------------------------------------------------------------------
// Groups
// -----------------------------------------------------------------------------
export async function fetchMyGroups(): Promise<Group[]> {
  if (!isSupabaseConfigured()) {
    const uid = await getCurrentUserId();
    const state = await loadDemo();
    const mine = new Set(state.members.filter((m) => m.userId === uid).map((m) => m.groupId));
    return state.groups.filter((g) => mine.has(g.id));
  }
  const { data, error } = await getSupabase()
    .from('groups')
    .select('id, type, name, max_members, created_by, created_at')
    .order('created_at', { ascending: true });
  if (error) throw toGroupError(error);
  return ((data ?? []) as GroupRow[]).map(mapGroup);
}

/** The user's partner group (if paired / pending) — at most one. */
export async function getPartnerGroup(): Promise<Group | null> {
  return (await fetchMyGroups()).find((g) => g.type === 'partner') ?? null;
}

/** All of the user's Friend Circle groups (ordered oldest first). */
export async function getCircleGroups(): Promise<Group[]> {
  return (await fetchMyGroups()).filter((g) => g.type === 'circle');
}

/** The user's first Friend Circle group (for legacy callers). */
export async function getCircleGroup(): Promise<Group | null> {
  return (await getCircleGroups())[0] ?? null;
}

export async function fetchGroupMembers(groupId: string): Promise<GroupMember[]> {
  let members: GroupMember[];
  if (!isSupabaseConfigured()) {
    members = (await loadDemo()).members.filter((m) => m.groupId === groupId);
  } else {
    const { data, error } = await getSupabase()
      .from('group_members')
      .select('group_id, user_id, joined_at, avatar_animal, avatar_color')
      .eq('group_id', groupId)
      .order('joined_at', { ascending: true });
    if (error) throw toGroupError(error);
    members = (
      (data ?? []) as {
        group_id: string;
        user_id: string;
        joined_at: string;
        avatar_animal?: AnimalId | null;
        avatar_color?: string | null;
      }[]
    ).map((r) => ({
      groupId: r.group_id,
      userId: r.user_id,
      joinedAt: r.joined_at,
      avatarAnimal: r.avatar_animal ?? null,
      avatarColor: r.avatar_color ?? null,
    }));
  }
  const profiles = await fetchProfiles(members.map((m) => m.userId));
  const byId = new Map<string, UserProfile>(profiles.map((p) => [p.id, p]));
  return members.map((m) => ({ ...m, profile: byId.get(m.userId) }));
}

/** Update the current user's distinct animal mascot for a specific Friend Circle. */
export async function updateMyCircleAvatar(
  groupId: string,
  avatar: AvatarConfig,
): Promise<void> {
  const uid = await getCurrentUserId();
  if (!uid) throw new GroupError('not_authenticated');

  if (!isSupabaseConfigured()) {
    const state = await loadDemo();
    state.members = state.members.map((m) =>
      m.groupId === groupId && m.userId === uid
        ? { ...m, avatarAnimal: avatar.animal, avatarColor: avatar.color }
        : m,
    );
    await saveDemo(state);
    demoChanged.emit({ groupId });
    return;
  }

  const { error } = await getSupabase()
    .from('group_members')
    .update({
      avatar_animal: avatar.animal,
      avatar_color: avatar.color,
    })
    .eq('group_id', groupId)
    .eq('user_id', uid);
  if (error) throw toGroupError(error);
}

export interface GroupWithInvite {
  group: Group;
  invite: InviteCode;
}

/** Create a partner / circle group and a 6-char invite code that lasts 15 minutes. */
export async function createGroupWithInvite(type: GroupType, name?: string): Promise<GroupWithInvite> {
  if (!isSupabaseConfigured()) {
    const uid = await getCurrentUserId();
    if (!uid) throw new GroupError('not_authenticated');
    const state = await loadDemo();
    if (type === 'partner') {
      const mine = state.groups.filter(
        (g) => g.type === 'partner' && state.members.some((m) => m.groupId === g.id && m.userId === uid),
      );
      for (const g of mine) {
        if (state.members.filter((m) => m.groupId === g.id).length >= 2) throw new GroupError('already_paired');
      }
      const dropIds = new Set(mine.map((g) => g.id));
      state.groups = state.groups.filter((g) => !dropIds.has(g.id));
      state.members = state.members.filter((m) => !dropIds.has(m.groupId));
      state.invites = state.invites.filter((i) => !dropIds.has(i.groupId));
    }
    const group: Group = {
      id: generateId(),
      type,
      name: name?.trim() || null,
      maxMembers: MAX_MEMBERS[type],
      createdBy: uid,
      createdAt: new Date().toISOString(),
    };
    const invite: InviteCode = {
      code: generateInviteCode(),
      groupId: group.id,
      type,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
      used: false,
    };
    state.groups.push(group);
    state.members.push({ groupId: group.id, userId: uid, joinedAt: group.createdAt });
    state.invites.push(invite);
    await saveDemo(state);
    demoChanged.emit({ groupId: group.id });
    return { group, invite };
  }

  const { data, error } = await getSupabase().rpc('create_group_with_invite', { p_type: type, p_name: name ?? null });
  if (error) throw toGroupError(error);
  const row = (Array.isArray(data) ? data[0] : data) as
    | { group_id: string; type: GroupType; name: string | null; max_members: number; group_created_at: string; code: string; expires_at: string }
    | undefined;
  if (!row) throw new GroupError('unknown');
  const uid = await getCurrentUserId();
  return {
    group: {
      id: row.group_id,
      type: row.type,
      name: row.name,
      maxMembers: row.max_members,
      createdBy: uid,
      createdAt: row.group_created_at,
    },
    invite: { code: row.code, groupId: row.group_id, type: row.type, expiresAt: row.expires_at, used: false },
  };
}

/** Issue a fresh invite code for an existing group (e.g. circle code expired). */
export async function createInviteCode(groupId: string): Promise<InviteCode> {
  if (!isSupabaseConfigured()) {
    const state = await loadDemo();
    const group = state.groups.find((g) => g.id === groupId);
    if (!group) throw new GroupError('not_a_member');
    const invite: InviteCode = {
      code: generateInviteCode(),
      groupId,
      type: group.type,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
      used: false,
    };
    state.invites.push(invite);
    await saveDemo(state);
    return invite;
  }
  const { data, error } = await getSupabase().rpc('create_invite_code', { p_group_id: groupId });
  if (error) throw toGroupError(error);
  return mapInvite((Array.isArray(data) ? data[0] : data) as InviteRow);
}

/**
 * Join a group with a 6-char code.
 * Demo Mode: `DEMOPT` joins a demo partner (Mochi), `DEMOCR` a demo circle, and redeeming a code you
 * generated yourself simulates the other person accepting it.
 */
export async function redeemInviteCode(rawCode: string): Promise<Group> {
  const code = normalizeInviteCode(rawCode);
  if (!isValidInviteCodeFormat(code)) throw new GroupError('invalid_code');

  if (!isSupabaseConfigured()) {
    const uid = await getCurrentUserId();
    if (!uid) throw new GroupError('not_authenticated');
    const state = await loadDemo();

    const own = state.invites.find((i) => i.code === code);
    if (own) {
      if (new Date(own.expiresAt).getTime() < Date.now()) throw new GroupError('code_expired');
      await simulateDemoJoin(own.groupId);
      return (await loadDemo()).groups.find((g) => g.id === own.groupId) as Group;
    }

    const demoType: GroupType | null =
      code === 'DEMOPT'
        ? 'partner'
        : code === 'DEMOCR' || code === 'DEMOC2'
          ? 'circle'
          : null;
    if (!demoType) throw new GroupError('invalid_code');
    if (
      demoType === 'partner' &&
      state.groups.some((g) => g.type === 'partner' && state.members.some((m) => m.groupId === g.id && m.userId === uid))
    ) {
      throw new GroupError('already_paired');
    }
    const existingCircles = state.groups.filter(
      (g) => g.type === 'circle' && state.members.some((m) => m.groupId === g.id && m.userId === uid),
    ).length;
    const group: Group = {
      id: generateId(),
      type: demoType,
      name: demoType === 'circle' ? (existingCircles === 0 ? 'Demo Circle' : `Demo Circle ${existingCircles + 1}`) : null,
      maxMembers: MAX_MEMBERS[demoType],
      createdBy: uid,
      createdAt: new Date().toISOString(),
    };
    state.groups.push(group);
    state.members.push({ groupId: group.id, userId: uid, joinedAt: group.createdAt });
    await saveDemo(state);
    await simulateDemoJoin(group.id);
    return group;
  }

  const { data, error } = await getSupabase().rpc('redeem_invite_code', { p_code: code });
  if (error) throw toGroupError(error);
  return mapGroup((Array.isArray(data) ? data[0] : data) as GroupRow);
}

/** Leave a circle, or unpair a partner (removes the partner group for both people). */
export async function leaveGroup(groupId: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const uid = await getCurrentUserId();
    const state = await loadDemo();
    const group = state.groups.find((g) => g.id === groupId);
    if (!group) return;
    if (group.type === 'partner') {
      state.members = state.members.filter((m) => m.groupId !== groupId);
    } else {
      state.members = state.members.filter((m) => !(m.groupId === groupId && m.userId === uid));
      state.statuses = state.statuses.filter((s) => !(s.groupId === groupId && s.userId === uid));
    }
    const remaining = state.members.some((m) => m.groupId === groupId && !m.userId.startsWith('demo-friend'));
    if (group.type === 'partner' || !remaining) {
      state.groups = state.groups.filter((g) => g.id !== groupId);
      state.members = state.members.filter((m) => m.groupId !== groupId);
      state.invites = state.invites.filter((i) => i.groupId !== groupId);
      state.statuses = state.statuses.filter((s) => s.groupId !== groupId);
    }
    await saveDemo(state);
    demoChanged.emit({ groupId });
    return;
  }
  const { error } = await getSupabase().rpc('leave_group', { p_group_id: groupId });
  if (error) throw toGroupError(error);
}

/** Circle creator only: remove another member from a Friend Circle. */
export async function removeCircleMember(groupId: string, targetUserId: string): Promise<void> {
  if (!isSupabaseConfigured()) {
    const uid = await getCurrentUserId();
    const state = await loadDemo();
    const group = state.groups.find((g) => g.id === groupId && g.type === 'circle');
    if (!group) throw new GroupError('not_a_member');
    if (group.createdBy && group.createdBy !== uid) throw new GroupError('not_group_creator');
    if (targetUserId === uid) throw new GroupError('cannot_remove_self');
    state.members = state.members.filter((m) => !(m.groupId === groupId && m.userId === targetUserId));
    state.statuses = state.statuses.filter((s) => !(s.groupId === groupId && s.userId === targetUserId));
    await saveDemo(state);
    demoChanged.emit({ groupId });
    return;
  }
  const { error } = await getSupabase().rpc('remove_circle_member', {
    p_group_id: groupId,
    p_target_user_id: targetUserId,
  });
  if (error) throw toGroupError(error);
}

/** Live roster updates (someone joined / left / was removed). Callback receives the fresh member list. */
export function subscribeToGroupMembers(groupId: string, onChange: (members: GroupMember[]) => void): () => void {
  const refresh = () => {
    fetchGroupMembers(groupId).then(onChange).catch((e) => console.warn('[groupService] members refresh', e));
  };
  if (!isSupabaseConfigured()) {
    return demoChanged.subscribe((e) => {
      if (e.groupId === groupId) refresh();
    });
  }
  return subscribeToTable('group_members', `group_id=eq.${groupId}`, refresh);
}

/** Live profile updates (partner or friend changed their mascot animal, color, or display name). */
export function subscribeToProfileChanges(
  onChange: (changedUserId?: string) => void,
): () => void {
  if (!isSupabaseConfigured()) {
    return () => {};
  }
  return subscribeToTable<{ id?: string }>('profiles', undefined, (change) => {
    onChange(change.new?.id ?? change.old?.id);
  });
}

// -----------------------------------------------------------------------------
// Statuses
// -----------------------------------------------------------------------------
export interface StatusInput {
  presetKey?: string | null;
  emoji?: string | null;
  message?: string | null; // max 80 chars
  /** How long the status stays up. Default 4 hours. */
  durationMinutes?: number;
}

export async function fetchStatuses(groupId: string): Promise<UserStatus[]> {
  const now = Date.now();
  if (!isSupabaseConfigured()) {
    return (await loadDemo()).statuses.filter((s) => s.groupId === groupId && isStatusActive(s, now));
  }
  const { data, error } = await getSupabase()
    .from('statuses')
    .select('group_id, user_id, preset_key, emoji, message, expires_at, updated_at')
    .eq('group_id', groupId)
    .gt('expires_at', new Date(now).toISOString());
  if (error) throw new Error(error.message);
  return ((data ?? []) as StatusRow[]).map(mapStatus);
}

/** Set my status in one or more groups (queued offline). Returns the statuses written. */
export async function setStatus(groupIds: string[], input: StatusInput): Promise<UserStatus[]> {
  const uid = await getCurrentUserId();
  if (!uid) throw new GroupError('not_authenticated');
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + (input.durationMinutes ?? 240) * 60_000).toISOString();
  const message = input.message ? input.message.trim().slice(0, 80) : null;

  const written: UserStatus[] = groupIds.map((groupId) => ({
    groupId,
    userId: uid,
    presetKey: input.presetKey ?? null,
    emoji: input.emoji ?? null,
    message,
    expiresAt,
    updatedAt: nowIso,
  }));

  if (!isSupabaseConfigured()) {
    const state = await loadDemo();
    state.statuses = state.statuses.filter((s) => !(s.userId === uid && groupIds.includes(s.groupId))).concat(written);
    await saveDemo(state);
    groupIds.forEach((groupId) => demoChanged.emit({ groupId }));
    return written;
  }
  await Promise.all(written.map((s) => submitMutation('status', s)));
  return written;
}

export async function clearStatus(groupIds: string[]): Promise<void> {
  const uid = await getCurrentUserId();
  if (!uid || groupIds.length === 0) return;
  if (!isSupabaseConfigured()) {
    const state = await loadDemo();
    state.statuses = state.statuses.filter((s) => !(s.userId === uid && groupIds.includes(s.groupId)));
    await saveDemo(state);
    groupIds.forEach((groupId) => demoChanged.emit({ groupId }));
    return;
  }
  await Promise.all(
    groupIds.map((groupId) => submitMutation('status_clear', { groupId, userId: uid })),
  );
}

/** Live status updates for a group. Applies Realtime payloads directly with 0ms extra HTTP round-trips. */
export function subscribeToStatuses(groupId: string, onChange: (statuses: UserStatus[]) => void): () => void {
  if (!isSupabaseConfigured()) {
    const refresh = () => {
      fetchStatuses(groupId).then(onChange).catch((e) => console.warn('[groupService] statuses refresh', e));
    };
    return demoChanged.subscribe((e) => {
      if (e.groupId === groupId) refresh();
    });
  }

  const byUser = new Map<string, UserStatus>();
  const realtimeTouched = new Set<string>();
  let active = true;
  const flush = () => {
    if (!active) return;
    const now = Date.now();
    const list: UserStatus[] = [];
    byUser.forEach((st, uid) => {
      if (isStatusActive(st, now)) {
        list.push(st);
      } else {
        byUser.delete(uid);
      }
    });
    onChange(list);
  };

  fetchStatuses(groupId)
    .then((rows) => {
      if (!active) return;
      rows.forEach((r) => {
        if (realtimeTouched.has(r.userId)) return;
        byUser.set(r.userId, r);
      });
      flush();
    })
    .catch((e) => console.warn('[groupService] statuses initial fetch', e));

  const unsubscribe = subscribeToTable<StatusRow>('statuses', `group_id=eq.${groupId}`, (change) => {
    if (change.eventType === 'DELETE') {
      const uid = change.old?.user_id;
      if (uid) {
        realtimeTouched.add(uid);
        byUser.delete(uid);
      }
    } else if (change.new?.user_id) {
      realtimeTouched.add(change.new.user_id);
      const mapped = mapStatus(change.new);
      if (isStatusActive(mapped)) {
        byUser.set(mapped.userId, mapped);
      } else {
        byUser.delete(mapped.userId);
      }
    }
    flush();
  });

  return () => {
    active = false;
    unsubscribe();
  };
}
