import { supabase } from './supabase'
import type { Profile } from '../types/database'

/**
 * One-tap follow used by the suggestion lists and the Reels feed.
 * Private accounts get a follow request instead — any earlier request row
 * (e.g. a declined one) is deleted first so the insert cannot collide
 * with the (requester_id, target_id) primary key. Returns an error
 * message, or null on success — callers must show it, never swallow it.
 */
export async function followPerson(userId: string, person: Profile): Promise<string | null> {
  if (person.is_private) {
    await supabase.from('follow_requests').delete().eq('requester_id', userId).eq('target_id', person.id)
    const { error } = await supabase.from('follow_requests').insert({ requester_id: userId, target_id: person.id })
    return error?.message ?? null
  }
  const { error } = await supabase.from('follows').insert({ follower_id: userId, following_id: person.id })
  return error?.message ?? null
}

/** Suggestion ordering: verified accounts first, then admins, then
 *  everyone else by follower count. */
export function bySuggestionRank(a: Profile, b: Profile): number {
  return Number(b.is_verified ?? false) - Number(a.is_verified ?? false)
    || Number(b.is_admin ?? false) - Number(a.is_admin ?? false)
    || b.followers_count - a.followers_count
}
