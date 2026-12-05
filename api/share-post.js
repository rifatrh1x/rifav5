// ============================================================================
// Rifav — share preview endpoint (round 8)
//
// GET /share/post/<id> is rewritten to this function (see vercel.json).
// Social crawlers (WhatsApp, Facebook, Telegram, X…) don't run the SPA's
// JavaScript, so they would see an empty page. This function fetches the
// post from Supabase with the ANON key — Row Level Security therefore
// only ever returns posts a logged-out guest may see (public posts from
// public accounts) — and answers with a tiny HTML page carrying proper
// og:/twitter: meta tags. Human visitors are redirected straight into
// the app, which pins the post at the top of the feed via ?post=<id>.
//
// Uses the same Vercel env vars as the app build (VITE_SUPABASE_URL /
// VITE_SUPABASE_ANON_KEY); SUPABASE_URL / SUPABASE_ANON_KEY also work.
// No new secrets and no private keys are involved.
// ============================================================================

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export default async function handler(req, res) {
  const id = typeof req.query?.id === 'string' ? req.query.id : ''
  const origin = `https://${req.headers.host ?? 'rifav-app.vercel.app'}`
  const appUrl = id ? `${origin}/?post=${encodeURIComponent(id)}` : `${origin}/`

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || ''
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''

  let title = 'Rifav'
  let description = 'See this post on Rifav — a friendly new social app.'
  let image = `${origin}/logo.png`

  const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  if (uuidLike && supabaseUrl && anonKey) {
    try {
      const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` }
      const postRes = await fetch(
        `${supabaseUrl}/rest/v1/posts?id=eq.${id}&select=id,content,author:profiles!posts_author_id_fkey(display_name,username),media:post_media(media_type,url,position)`,
        { headers },
      )
      if (postRes.ok) {
        const rows = await postRes.json()
        const post = Array.isArray(rows) ? rows[0] : null
        if (post?.author) {
          title = `${post.author.display_name} (@${post.author.username}) on Rifav`
          const text = (post.content ?? '').trim()
          if (text) description = text.length > 200 ? `${text.slice(0, 197)}…` : text
          const firstImage = [...(post.media ?? [])]
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
            .find((m) => m.media_type === 'image')
          if (firstImage?.url) image = firstImage.url
        }
      }
    } catch {
      // Any lookup failure still serves the generic preview + redirect.
    }
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300')
  res.status(200).send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="Rifav" />
<meta property="og:title" content="${escapeHtml(title)}" />
<meta property="og:description" content="${escapeHtml(description)}" />
<meta property="og:image" content="${escapeHtml(image)}" />
<meta property="og:url" content="${escapeHtml(`${origin}/share/post/${id}`)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(title)}" />
<meta name="twitter:description" content="${escapeHtml(description)}" />
<meta name="twitter:image" content="${escapeHtml(image)}" />
<meta http-equiv="refresh" content="0; url=${escapeHtml(appUrl)}" />
</head>
<body>
<p>Opening Rifav… <a href="${escapeHtml(appUrl)}">Tap here if nothing happens</a>.</p>
<script>window.location.replace(${JSON.stringify(appUrl)})</script>
</body>
</html>`)
}
