import { useQuery } from '@tanstack/react-query'
import { supabase } from './supabase'
import { useAuth } from '../context/AuthContext'

/** Ids of users the signed-in user has blocked (empty for guests).
 *  Used to hide blocked users' posts/comments across the app.
 *  Play Store UGC policy: blocking must actually hide the blocked
 *  user's content from the blocker. */
export function useBlockedIds(): Set<string> {
  const { user } = useAuth()
  const { data } = useQuery({
    queryKey: ['blocked-ids', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from('blocks').select('blocked_id').eq('blocker_id', user!.id)
      // Throw so React Query retries: silently returning [] would show
      // blocked users' content as if nobody was blocked.
      if (error) throw error
      return ((data ?? []) as { blocked_id: string }[]).map((r) => r.blocked_id)
    },
  })
  return new Set(data ?? [])
}

export async function blockUser(blockerId: string, blockedId: string): Promise<string | null> {
  const { error } = await supabase.from('blocks')
    .upsert({ blocker_id: blockerId, blocked_id: blockedId }, { onConflict: 'blocker_id,blocked_id' })
  if (error) return error.message
  // Blocking also ends the follow relationship both ways.
  await supabase.from('follows').delete()
    .or(`and(follower_id.eq.${blockerId},following_id.eq.${blockedId}),and(follower_id.eq.${blockedId},following_id.eq.${blockerId})`)
  return null
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<string | null> {
  const { error } = await supabase.from('blocks').delete()
    .eq('blocker_id', blockerId).eq('blocked_id', blockedId)
  return error ? error.message : null
}
