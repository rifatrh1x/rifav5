// Core Rifav types — mirrors supabase/schema.sql.
// Regenerate full types anytime with:
//   npx supabase gen types typescript --project-id <ref> > src/types/supabase-generated.ts

export type PostVisibility = 'public' | 'followers' | 'private' | 'circle'
export type PostKind = 'post' | 'repost' | 'quote' | 'voice' | 'confession'
export type GroupPrivacy = 'public' | 'private'
export type GroupRole = 'owner' | 'admin' | 'moderator' | 'member'
export type NotificationType =
  | 'like' | 'comment' | 'reply' | 'follow' | 'follow_request'
  | 'mention' | 'repost' | 'group_invite' | 'message' | 'badge' | 'call'

export type CallKind = 'voice' | 'video'
export type CallStatus =
  | 'ringing' | 'accepted' | 'declined' | 'missed'
  | 'cancelled' | 'busy' | 'ended' | 'failed'

/** One voice/video call record (calls.sql). Media is peer-to-peer and
 *  never stored — this row is only history / missed-call state. */
export interface CallRow {
  id: string
  caller_id: string
  callee_id: string
  kind: CallKind
  status: CallStatus
  answered_at: string | null
  ended_at: string | null
  duration_sec: number
  created_at: string
}

export interface GroupCallRow {
  id: string
  conversation_id: string | null
  host_id: string
  title: string
  kind: CallKind
  status: 'active' | 'ended'
  created_at: string
  ended_at: string | null
}

export interface GroupCallParticipantRow {
  group_call_id: string
  user_id: string
  status: 'invited' | 'joined' | 'declined' | 'left' | 'missed'
  joined_at: string | null
  left_at: string | null
}

export interface Profile {
  id: string
  username: string
  display_name: string
  bio: string
  avatar_url: string | null
  cover_url: string | null
  website: string | null
  location: string | null
  is_private: boolean
  focus_mode: boolean
  hide_follow_counts: boolean
  quiet_hours_enabled: boolean
  quiet_hours_start: string | null
  quiet_hours_end: string | null
  followers_count: number
  following_count: number
  posts_count: number
  is_admin: boolean
  is_verified: boolean
  // Dec 10 profile fields (optional until update-dec10.sql runs)
  relationship_status?: string | null
  work_experience?: string | null
  education?: string | null
  hobbies?: string | null
  created_at: string
  updated_at: string
}

export interface Post {
  id: string
  author_id: string
  content: string
  kind: PostKind
  visibility: PostVisibility
  original_post_id: string | null
  group_id: string | null
  is_anonymous: boolean
  audio_url: string | null
  audio_duration_sec: number | null
  music_url: string | null
  music_title: string | null
  music_artist: string | null
  music_start_sec: number | null
  music_volume: number | null
  music_cover_url: string | null
  scheduled_for: string | null
  published_at: string
  edited_at: string | null
  like_count: number
  comment_count: number
  repost_count: number
  view_count: number
  created_at: string
  updated_at: string
}

export interface PostMedia {
  id: string
  post_id: string
  media_type: 'image' | 'video'
  url: string
  position: number
  created_at: string
}

export interface PostWithAuthor extends Post {
  author: Profile
  media: PostMedia[]
  poll: Poll | null
  /**
   * People who reposted this post (newest first), attached by feed/profile
   * queries for the "Reposted by …" attribution line. Reposts no longer
   * appear as separate feed posts — the original carries the attribution.
   * Optional: PostCard fetches it itself when a query didn't provide it.
   */
  reposted_by?: { id: string; display_name: string; username: string }[]
}

export interface Comment {
  id: string
  post_id: string
  author_id: string
  parent_id: string | null
  content: string
  like_count: number
  edited_at: string | null
  created_at: string
  updated_at: string
}

export interface CommentWithAuthor extends Comment {
  author: Profile
  replies?: CommentWithAuthor[]
  /** Whether the signed-in user liked this comment (likes.comment_id). */
  liked_by_me?: boolean
}

export interface Poll {
  id: string
  post_id: string
  question: string
  options: string[]
  expires_at: string | null
  total_votes: number
  created_at: string
}

export interface Story {
  id: string
  author_id: string
  media_type: 'image' | 'video' | 'text'
  media_url: string | null
  text_content: string
  background: string
  view_count: number
  music_url: string | null
  music_title: string | null
  music_artist: string | null
  music_start_sec: number | null
  music_volume: number | null
  music_cover_url: string | null
  music_scale?: number | null
  music_pos_x?: number | null
  music_pos_y?: number | null
  text_pos_x?: number | null
  text_pos_y?: number | null
  text_color?: string | null
  text_font?: string | null
  expires_at: string
  created_at: string
}

export interface StoryWithAuthor extends Story {
  author: Profile
}

export interface StoryLike {
  story_id: string
  user_id: string
  created_at: string
}

export interface StoryComment {
  id: string
  story_id: string
  user_id: string
  content: string
  created_at: string
}

export interface StoryCommentWithAuthor extends StoryComment {
  author: Profile
}

export interface MoodStatus {
  id: string
  user_id: string
  emoji: string
  text: string
  expires_at: string
  created_at: string
}

export interface Group {
  id: string
  name: string
  slug: string
  description: string
  rules: string
  cover_url: string | null
  privacy: GroupPrivacy
  owner_id: string
  allow_confessions: boolean
  member_count: number
  created_at: string
  updated_at: string
}

export interface GroupMember {
  group_id: string
  user_id: string
  role: GroupRole
  status: 'pending' | 'member' | 'banned'
  joined_at: string
}

export interface Conversation {
  id: string
  kind: 'direct' | 'group'
  title: string | null
  group_id: string | null
  created_by: string | null
  is_request: boolean
  // Dec 10 chat customisation (optional until update-dec10.sql runs)
  photo_url?: string | null
  theme?: string | null
  last_message_at: string
  created_at: string
}

export interface ConversationWithPeers extends Conversation {
  members: Profile[]
  /** Per-member read time + nickname, keyed by user id (Dec 10). */
  member_meta?: Record<string, { last_read_at: string; nickname: string | null }>
  last_message: Message | null
  unread_count: number
}

export interface Message {
  id: string
  conversation_id: string
  sender_id: string
  content: string
  media_url: string | null
  media_type: 'image' | 'audio' | null
  reply_to_id: string | null
  is_deleted: boolean
  created_at: string
}

export interface AppNotification {
  id: string
  user_id: string
  actor_id: string | null
  type: NotificationType
  post_id: string | null
  comment_id: string | null
  group_id: string | null
  conversation_id: string | null
  is_read: boolean
  created_at: string
}

export interface NotificationWithActor extends AppNotification {
  actor: Profile | null
}

export interface GroupPost {
  id: string
  group_id: string
  post_id: string
  status: 'pending' | 'approved' | 'rejected'
  reviewed_by: string | null
  created_at: string
}

export interface Block {
  blocker_id: string
  blocked_id: string
  created_at: string
}

export type ReportStatus = 'open' | 'reviewed' | 'actioned' | 'dismissed'

export interface Report {
  id: string
  reporter_id: string
  reported_user_id: string | null
  post_id: string | null
  comment_id: string | null
  group_id: string | null
  music_track_id: string | null
  music_title: string | null
  music_url: string | null
  reason: string
  status: ReportStatus
  reviewed_by: string | null
  created_at: string
}

export interface PushSubscriptionRow {
  id: string
  user_id: string
  endpoint: string
  subscription: Record<string, unknown>
  user_agent: string | null
  created_at: string
  updated_at: string
}

export interface Badge {
  id: string
  name: string
  description: string
  icon: string
}

export interface DailyPrompt {
  id: string
  prompt_date: string
  question: string
  created_at: string
}

export const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🔥', '👏'] as const
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number]

/** The select string used to fetch a post together with its author and media. */
export const POST_SELECT =
  '*, author:profiles!posts_author_id_fkey(*), media:post_media(*), poll:polls(*)'

/** One story snapshot inside a highlight (survives story expiry). */
export interface HighlightItem {
  story_id: string | null
  media_url: string | null
  media_type: 'image' | 'video' | 'text' | null
  text_content: string | null
  background: string | null
  music_url: string | null
  music_title: string | null
  music_artist: string | null
  music_start_sec: number | null
  music_volume: number | null
  music_cover_url: string | null
  music_scale?: number | null
  music_pos_x?: number | null
  music_pos_y?: number | null
  text_pos_x?: number | null
  text_pos_y?: number | null
  text_color?: string | null
  text_font?: string | null
  created_at: string | null
}

export interface StoryHighlight {
  id: string
  owner_id: string
  title: string
  media_url: string | null
  media_type: 'image' | 'video' | 'text' | null
  text_content: string | null
  background: string | null
  /** All stories in this highlight, in play order (highlights-multi.sql). */
  items?: HighlightItem[] | null
  cover_url?: string | null
  created_at: string
}
