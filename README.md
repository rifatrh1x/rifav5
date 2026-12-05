# Rifav — Share your vibe

Rifav is a **100% free** social media app: posts, photos, short videos, likes and emoji
reactions, threaded comments, reposts, bookmarks, groups, real-time messaging,
notifications, search — plus Rifav-only touches: **Vibes** (24-hour stories),
**Mood Status**, **Time Capsule** scheduled posts, **Close Circle** posts, **Polls**,
**Voice Posts**, a **Daily Prompt**, friendly **Badges**, **Focus Mode** and
**Quiet Hours**.

Built with free tiers only:

| Layer        | Service                                   | Cost        |
| ------------ | ----------------------------------------- | ----------- |
| Frontend     | React + Vite + TypeScript + Tailwind CSS  | free        |
| Animations   | Framer Motion                             | free        |
| Data         | TanStack Query + React Router             | free        |
| Backend      | Supabase (Postgres, Auth, Realtime, Storage, Row Level Security) | free tier |
| Hosting      | Vercel or Cloudflare Pages                | free tier   |
| App type     | PWA — installable on phone, tablet, desktop | free      |

The whole UI is in English. Light and dark themes, a bottom tab bar on mobile and a
sidebar + suggestions rail on desktop, all in Rifav's violet → pink → orange brand.

---

## Architecture overview

```
Browser (PWA, React SPA)
   │  HTTPS + WebSockets
   ▼
Supabase project
   ├── Auth        email/password + Google, email verification, password reset
   ├── Postgres    all app data, Row Level Security on every table
   ├── Realtime    chat messages, notifications, comments, likes, stories
   └── Storage     avatars / covers / post-media / stories / voice / message-media
```

Key design decisions:

- **All business rules that matter live in the database.** Counters
  (likes, comments, followers, members, votes, views) are maintained by Postgres
  triggers, notifications are created by triggers, and a single
  `can_view_post(post_id)` function is the one source of truth for post visibility
  (public / followers / private / Close Circle / group / Time Capsule scheduling).
  Row Level Security policies call these helpers, so the API can never leak
  private content even if the frontend has a bug.
- **Optimistic, cached UI.** TanStack Query caches feeds; likes, bookmarks and
  votes update instantly and reconcile with the server.
- **Free-tier friendly.** Images are compressed in the browser before upload,
  feeds are paginated (10 at a time, infinite scroll), and Realtime is limited to
  the tables that need it.

## Folder tree

```
rifav/
├── index.html                  # entry HTML + theme bootstrap + PWA links
├── package.json
├── vite.config.ts              # Vite + PWA (service worker, offline page, caching)
├── tailwind.config.ts          # brand colors, gradient, animations
├── tsconfig.json / tsconfig.node.json
├── .env.example                # copy to .env
├── public/
│   ├── manifest.webmanifest    # PWA manifest (name, icons, shortcuts)
│   ├── favicon.svg             # Rifav logo (also used as app mark)
│   ├── push-handler.js         # Web Push handlers, imported by the service worker
│   ├── offline.html            # offline fallback page
│   └── icons/                  # icon-192.png, icon-512.png, icon-maskable-512.png
│                               # (generated from favicon.svg — included)
├── supabase/
│   └── schema.sql              # EVERYTHING: tables, indexes, triggers, RLS, storage
└── src/
    ├── main.tsx                # providers: Query, Router, Auth
    ├── App.tsx                 # routes for all pages (code-split with lazy())
    ├── index.css               # Tailwind + brand components (btn-brand, card, input…)
    ├── vite-env.d.ts
    ├── lib/
    │   ├── supabase.ts         # Supabase client, image compression, upload helpers
    │   ├── push.ts             # Web Push: permission, VAPID subscribe, unsubscribe
    │   └── profileCard.ts      # renders the shareable Profile Card PNG (canvas)
    ├── types/
    │   └── database.ts         # TypeScript types mirroring schema.sql
    ├── context/
    │   └── AuthContext.tsx     # session + profile state for the whole app
    ├── components/
    │   ├── Layout.tsx          # desktop sidebar, mobile bottom tabs, theme, badges
    │   ├── Avatar.tsx
    │   ├── PostComposer.tsx    # text/media/poll/Time Capsule/visibility/voice composer
    │   ├── PostCard.tsx        # like, reactions, threaded comments, poll voting,
    │   │                       # bookmark, repost, share, translate
    │   ├── VoiceRecorder.tsx   # MediaRecorder capture with live waveform + preview
    │   └── VoicePlayer.tsx     # voice-post player with decoded waveform + seek
    └── pages/
        ├── Login.tsx           # email/password, Google, forgot password
        ├── Signup.tsx          # interests onboarding + signup + verification
        ├── Feed.tsx            # Vibes strip, Mood Status, Daily Prompt,
        │                       # Following feed (infinite scroll), suggestions
        ├── Discover.tsx        # public feed + trending hashtags
        ├── Profile.tsx         # profile header, follow system, badges, edit profile
        ├── Messages.tsx        # realtime 1-to-1 + group chat, typing, requests
        ├── Groups.tsx          # create/join groups, group posts, group chat,
        │                       # admin tools (approve posts, roles, remove, ban)
        ├── Notifications.tsx   # realtime notifications + follow requests
        ├── Search.tsx          # people / groups / posts / hashtags, trending
        ├── Bookmarks.tsx       # saved posts + collections
        ├── Admin.tsx           # /admin moderation dashboard (reports review)
        ├── Legal.tsx           # /privacy, /terms, /guidelines pages
        └── Settings.tsx        # theme, privacy, Focus Mode, Quiet Hours, blocks,
                                # muted words, push, password, data, delete account
```

---

## Setup guide (beginner friendly)

### 1. Create the Supabase project (free)

1. Go to [supabase.com](https://supabase.com) → **Start your project** → sign up.
2. **New project** → pick a name (e.g. `rifav`), a database password (save it!),
   and the region closest to your users. Wait ~2 minutes for it to start.
3. In the left menu open **SQL Editor** → **New query**.
4. Open `supabase/schema.sql` from this repo, copy the whole file, paste it into
   the SQL editor and press **Run**. You should see “Success. No rows returned”.
   This creates every table, trigger, security policy and storage bucket.
5. Go to **Project Settings → API** and copy the **Project URL** and the
   **anon public** key — you need them in step 3.

### 2. Turn on Google login + email settings

1. **Authentication → Providers → Email**: keep enabled. For the smoothest first
   run, you may temporarily turn **Confirm email** off while testing; turn it back
   on for real users.
2. **Authentication → Providers → Google**: enable it and paste a Google OAuth
   Client ID/Secret (create them free in Google Cloud Console → APIs & Services →
   Credentials → OAuth client ID → Web application; add the redirect URL Supabase
   shows you on that same page).
3. **Authentication → URL Configuration**: set **Site URL** to your deployed URL
   (or `http://localhost:5173` while developing) and add the same URL under
   **Redirect URLs**.

### 3. Configure the app

```bash
cp .env.example .env
```

Edit `.env`:

```
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-public-key
```

### 4. PWA icons (already included)

`public/icons/` already contains `icon-192.png`, `icon-512.png` and
`icon-maskable-512.png`, generated from `public/favicon.svg` — nothing to do.
To regenerate them after changing the logo, rasterize the SVG at 192×192 and
512×512 (any SVG→PNG tool), and for the maskable icon keep the artwork inside
the centre 80% on a full-bleed gradient background.

### 5. Run locally

```bash
npm install
npm run dev
```

Open http://localhost:5173 — sign up, and you're in. Your profile row is created
automatically by a database trigger when you sign up.

### 6. Deploy free

**Vercel (easiest):**

1. Push this folder to a GitHub repo.
2. [vercel.com](https://vercel.com) → **Add New → Project** → import the repo.
3. Framework preset: **Vite**. Add the two env vars from `.env` under
   **Settings → Environment Variables**.
4. Deploy. Then copy your Vercel URL back into Supabase
   **Authentication → URL Configuration** (Site URL + Redirect URLs).

**Cloudflare Pages (alternative):**

1. [pages.cloudflare.com](https://pages.cloudflare.com) → Create → connect repo.
2. Build command `npm run build`, output directory `dist`, add the two env vars.
3. Add a `_redirects` file in `public/` containing `/* /index.html 200` so
   client-side routes work on refresh. (On Vercel this is automatic for Vite SPAs
   when using the Vite preset.)

### 7. Install Rifav as an app (PWA)

- **Android (Chrome):** open the site → menu ⋮ → **Install app**.
- **iPhone (Safari):** Share → **Add to Home Screen**.
- **Desktop (Chrome/Edge):** click the install icon in the address bar.

### 8. Make yourself the admin (moderation)

Run this in the Supabase SQL editor with your username:

```sql
update public.profiles set is_admin = true where username = 'yourusername';
```

Admins get a **Moderation** item in the sidebar (route `/admin`) where they can
review reports, dismiss them, or delete the reported post/comment. The page is
gated on `profiles.is_admin` in the UI and by Row Level Security in the
database.

### 9. Daily Prompt + Time Capsule housekeeping

- Insert today's question each morning (SQL editor):
  `insert into public.daily_prompts (question) values ('What small thing made you smile today?');`
- Time Capsule posts publish themselves in queries once their time passes; if you
  enable the `pg_cron` extension you can also run
  `select public.publish_due_posts();` every minute (see the end of schema.sql).

### 10. Push notifications (round 8 — code complete, one owner step left)

In-app notifications work out of the box. **Browser push** (alerts when Rifav
is closed) is fully wired in code:

- A VAPID key pair has been generated. The **public** key ships in the app
  config (`.env` / `.env.example` as `VITE_VAPID_PUBLIC_KEY`, and it must
  also be set in Vercel → Settings → Environment Variables). The **private**
  key is NOT in this repo — the owner keeps it in `rifav-vapid-keys.txt`
  (outside the repo) and pastes it into the Edge Function's secrets.
- Users enable push in **Settings → Push notifications**; subscriptions are
  stored in the `push_subscriptions` table (owner-only RLS), and the service
  worker ships push/notification-click handlers (`public/push-handler.js`).
- Sending: an `AFTER INSERT` trigger on `notifications`
  (`supabase/fix-round-8.sql`, folded into `schema.sql`) calls the
  `send-push` Edge Function (`supabase/functions/send-push/`) via pg_net.
  The call is async and exception-guarded — a push failure can never break
  a notification insert. The function re-reads the notification row with
  the service role before sending (anti-spoof), composes the same text as
  the in-app notification, and deletes dead subscriptions (404/410).

**The one remaining owner step:** deploy the function once —
Supabase → Edge Functions → *Deploy a new function* → name it `send-push`,
paste `supabase/functions/send-push/index.ts`, turn **Verify JWT OFF**
(the database trigger has no user JWT; the function's row check keeps it
safe), then add two secrets in the same screen: `VAPID_PUBLIC_KEY` and
`VAPID_PRIVATE_KEY` from `rifav-vapid-keys.txt`. Also confirm
`VITE_VAPID_PUBLIC_KEY` exists in Vercel's environment variables and
redeploy. After that, push works end to end with nothing else to run.

---

## Free-tier limits & how Rifav stays inside them

| Supabase free tier | Limit | How Rifav copes |
| --- | --- | --- |
| Database | 500 MB | Text-first data model; counters denormalized by triggers instead of heavy joins |
| Storage | 1 GB | Browser-side image compression (≈200–400 KB per photo), per-bucket file-size caps in schema.sql, short videos only |
| Bandwidth | 5 GB/mo | Lazy-loaded images, paginated feeds (10 posts/page), cached PWA assets |
| Auth | 50,000 monthly users | More than enough to launch |
| Realtime | 200 concurrent connections | Subscriptions only on chat/notifications screens |
| Edge functions | not required | All logic is Postgres + the SPA |

Vercel/Cloudflare free tiers cover a generous amount of static hosting and
bandwidth for a new community. If Rifav outgrows the free database, the first
paid step is Supabase Pro — no code changes needed.

---

## Feature checklist (this foundation)

- ✅ Auth: email/password, Google, email verification, password reset, persistent sessions
- ✅ Profiles: avatar, cover, bio, website, location, joined date, counts, edit profile, private accounts
- ✅ Follow system with private-account follow requests, suggestions
- ✅ Posts: text, up to 4 images or a short video, hashtags, @mentions, visibility
  (public / followers / Close Circle / private), delete, repost, share/copy link
- ✅ Likes with optimistic UI + ❤️ 😂 😮 😢 🔥 👏 reactions
- ✅ Threaded comments with replies, real-time refresh
- ✅ Bookmarks with collections
- ✅ Following + Discover feeds, infinite scroll, pull-to-refresh via refetch, skeletons
- ✅ Vibes (24h stories with views), Mood Status, Daily Prompt, Polls with live results
- ✅ Time Capsule scheduled posts (composer date/time picker + `publish_due_posts()`)
- ✅ Groups: create public/private, join/leave/requests, roles, group posts, group chat room
- ✅ Messaging: real-time direct + group chat, photos, voice-note support in schema,
  typing indicator, unread badges, message requests, reply + delete
- ✅ Notifications: real-time, unread badge, follow-request actions, Quiet Hours respected in DB
- ✅ Search: people, hashtags, groups, posts with debounce + trending
- ✅ Settings: dark/light/system theme, privacy, blocked users, muted words,
  change password, download my data, delete account
- ✅ Moderation data model: reports + blocks + mutes + admin flag
- ✅ PWA: manifest, service worker with offline fallback, installable
- ✅ Accessibility: labels, focus rings, keyboard-friendly controls, aria states

Part 2 additions:

- ✅ Voice Posts: recorder in the composer (MediaRecorder, live waveform,
  60-second cap, preview) uploading to the `voice` bucket; posts play back in
  a waveform player with seek (real peaks decoded from the audio file)
- ✅ Group admin tools: approve/reject pending posts (posts from plain members
  of private groups wait for approval), accept/decline join requests, change
  member roles (admin/moderator/member), remove and ban/unban members —
  visible only to group owners/admins/moderators, enforced by RLS
- ✅ Moderation dashboard at `/admin` (admins only): review reports by status,
  dismiss them, or delete the reported post/comment
- ✅ Legal pages: full Privacy Policy (`/privacy`), Terms of Service
  (`/terms`) and Community Guidelines (`/guidelines`), linked from Settings,
  Login and Signup
- ✅ PWA PNG icons generated from the logo: `icon-192.png`, `icon-512.png`,
  `icon-maskable-512.png`
- ✅ Profile Card export: “Download card” on any profile renders a 1200×630
  shareable PNG (avatar, name, @username, bio, counts, brand gradient)
- ✅ Browser push (client side): feature detection, in-app permission request,
  VAPID subscription stored in `push_subscriptions`, service-worker push
  handlers. Delivery activates once the owner configures VAPID keys — see
  Setup step 10
