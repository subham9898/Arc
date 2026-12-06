/**
 * Shared Squad helpers: creation, invite code extraction, joining, leaving, and clipboard fallback.
 */
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { ensureUserProfile, invalidateSquadCache, type SquadInfoCache } from '@/lib/appCache';

export function extractInviteCode(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  // Support full URLs like https://arc.app/join/abc12345 or /join/abc12345
  const joinMatch = trimmed.match(/\/join\/([a-zA-Z0-9_-]+)/i);
  if (joinMatch && joinMatch[1]) {
    return joinMatch[1].trim();
  }

  // Fallback: take last non-empty path segment without query/hash
  const withoutQuery = trimmed.split('?')[0].split('#')[0];
  const segments = withoutQuery.split('/').filter(Boolean);
  return (segments[segments.length - 1] || trimmed).trim();
}

export function isInfiniteRecursionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  const code = String((err as { code?: string }).code || '');
  return code === '42P17' || msg.includes('infinite recursion');
}

function isMissingFunctionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  const code = String((err as { code?: string }).code || '');
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback (e.g. non-HTTPS LAN or WebView)
  }

  try {
    if (typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    }
  } catch {
    return false;
  }

  return false;
}

export async function fetchActiveSquadForUser(
  supabase: SupabaseClient,
  user: User
): Promise<SquadInfoCache | null> {
  await ensureUserProfile(supabase, user);

  // Order by most recently joined so joining a friend's squad switches into it immediately
  const { data: memberRows, error: memberError } = await supabase
    .from('squad_members')
    .select('squad_id, joined_at, squads(id, name, invite_code)')
    .eq('user_id', user.id)
    .order('joined_at', { ascending: false })
    .limit(1);

  if (memberError) {
    if (isInfiniteRecursionError(memberError)) {
      throw new Error(
        'Database RLS migration needed: please run supabase/migrations/20261206000000_fix_squad_rls_and_rpc.sql in Supabase SQL Editor.'
      );
    }
    throw memberError;
  }

  if (memberRows && memberRows.length > 0 && memberRows[0].squads) {
    const sq = Array.isArray(memberRows[0].squads)
      ? memberRows[0].squads[0]
      : memberRows[0].squads;
    if (sq) {
      return {
        id: sq.id,
        name: sq.name,
        invite_code: sq.invite_code,
      };
    }
  }

  // Fallback: check if user owns a squad without a squad_members row
  const { data: ownedSquads, error: ownedError } = await supabase
    .from('squads')
    .select('id, name, invite_code')
    .eq('owner_id', user.id)
    .order('created_at', { ascending: false })
    .limit(1);

  if (ownedError) {
    if (isInfiniteRecursionError(ownedError)) {
      throw new Error(
        'Database RLS migration needed: please run supabase/migrations/20261206000000_fix_squad_rls_and_rpc.sql in Supabase SQL Editor.'
      );
    }
    throw ownedError;
  }

  if (ownedSquads && ownedSquads.length > 0) {
    const owned = ownedSquads[0];
    await supabase
      .from('squad_members')
      .upsert(
        { squad_id: owned.id, user_id: user.id },
        { onConflict: 'squad_id,user_id', ignoreDuplicates: true }
      );
    return owned;
  }

  return null;
}

export async function createOrGetSquad(
  supabase: SupabaseClient,
  user: User
): Promise<SquadInfoCache> {
  await ensureUserProfile(supabase, user);

  // Prefer atomic server RPC when migration is applied
  const { data: rpcData, error: rpcError } = await supabase.rpc('create_or_get_my_squad', {
    p_name: 'Squad',
  });

  if (!rpcError && rpcData) {
    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (row?.id) {
      invalidateSquadCache();
      return {
        id: row.id,
        name: row.name,
        invite_code: row.invite_code,
      };
    }
  }

  if (rpcError && !isMissingFunctionError(rpcError)) {
    throw new Error(rpcError.message || 'Could not create squad.');
  }

  // Fallback path if RPC is not yet installed
  const existing = await fetchActiveSquadForUser(supabase, user);
  if (existing) return existing;

  const { data: newSquad, error: insertError } = await supabase
    .from('squads')
    .insert({
      name: 'Squad',
      owner_id: user.id,
    })
    .select('id, name, invite_code')
    .single();

  if (insertError || !newSquad) {
    throw new Error(insertError?.message || 'Could not create squad.');
  }

  const { error: memberInsertError } = await supabase
    .from('squad_members')
    .upsert(
      { squad_id: newSquad.id, user_id: user.id },
      { onConflict: 'squad_id,user_id', ignoreDuplicates: true }
    );

  if (memberInsertError) {
    throw new Error(memberInsertError.message || 'Could not add you to the new squad.');
  }

  invalidateSquadCache();
  return newSquad;
}

export async function joinSquadByCode(
  supabase: SupabaseClient,
  user: User,
  rawCodeOrUrl: string
): Promise<SquadInfoCache> {
  const cleanCode = extractInviteCode(rawCodeOrUrl);
  if (!cleanCode) {
    throw new Error('Please enter a valid invite code or link.');
  }

  await ensureUserProfile(supabase, user);

  // Prefer atomic server RPC when migration is applied
  const { data: rpcData, error: rpcError } = await supabase.rpc('join_squad_by_code', {
    p_invite_code: cleanCode,
  });

  if (!rpcError && rpcData) {
    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (row?.id) {
      invalidateSquadCache();
      return {
        id: row.id,
        name: row.name,
        invite_code: row.invite_code,
      };
    }
  }

  if (rpcError && !isMissingFunctionError(rpcError)) {
    throw new Error(rpcError.message || 'Could not join squad.');
  }

  // Fallback path if RPC is not yet installed
  const { data: squad, error: squadError } = await supabase
    .from('squads')
    .select('id, name, invite_code')
    .ilike('invite_code', cleanCode)
    .limit(1)
    .single();

  if (squadError) {
    if (isInfiniteRecursionError(squadError)) {
      throw new Error(
        'Database RLS migration needed: please run supabase/migrations/20261206000000_fix_squad_rls_and_rpc.sql in Supabase SQL Editor.'
      );
    }
    throw new Error('Invalid or expired squad invite link.');
  }

  if (!squad) {
    throw new Error('Invalid or expired squad invite link.');
  }

  const { error: joinError } = await supabase
    .from('squad_members')
    .upsert(
      {
        squad_id: squad.id,
        user_id: user.id,
        joined_at: new Date().toISOString(),
      },
      { onConflict: 'squad_id,user_id', ignoreDuplicates: true }
    );

  if (joinError) {
    if (isInfiniteRecursionError(joinError)) {
      throw new Error(
        'Database RLS migration needed: please run supabase/migrations/20261206000000_fix_squad_rls_and_rpc.sql in Supabase SQL Editor.'
      );
    }
    throw new Error(joinError.message || 'Could not join squad.');
  }

  invalidateSquadCache();
  return squad;
}

export async function leaveSquad(
  supabase: SupabaseClient,
  user: User,
  squadId: string
): Promise<void> {
  const { error } = await supabase
    .from('squad_members')
    .delete()
    .eq('squad_id', squadId)
    .eq('user_id', user.id);

  if (error) {
    throw new Error(error.message || 'Could not leave squad.');
  }

  invalidateSquadCache();
}
