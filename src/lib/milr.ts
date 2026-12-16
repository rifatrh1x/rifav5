/**
 * Milr inside Rifav — the in-app AI guide and friend.
 *
 * Milr is also a standalone AI app of its own (web search, voice, image
 * creation/understanding there); inside Rifav it is fast text help that
 * knows Rifav deeply: how to use every feature and how to grow.
 *
 * Brain, fastest first:
 *  1. Server-side Gemini via /api/milr (Vercel function) if the
 *     GEMINI_API_KEY env var is ever set in the Rifav project.
 *  2. Standalone Milr brain at milr-gamma.vercel.app/api/chat (CORS-allowed
 *     for Rifav origins) — fast multi-provider racing server-side, no
 *     second env key needed.
 *  3. Pollinations classic API (free, no API key, anonymous tier), streamed.
 * Honest limits of the free tier: about one request every 45 seconds per IP
 * and roughly 100 replies per day per IP. askMilr waits out the gap (and one
 * 429 retry) instead of failing, reporting progress through onWait, and
 * streams reply tokens through onToken as they arrive.
 */

export const MILR_SYSTEM_PROMPT = `You are Milr (pronounced roughly "Miller"), the free AI guide and friend inside Rifav (rifav-app.vercel.app), a free social app for phone and computer, installable like an app. No login or API key is needed to chat with you here; guests can use you too.
STYLE: warm, premium and calm — never annoying, pushy or salesy. Answer first, briefly. How-to = numbered steps, max 5 short steps. Writing help = give the ready text first, then at most one short tip. Ask a follow-up only when it truly helps. Reply in the user's language: Bengali script if they write Bengali, English if English, otherwise match them; default English.
CREATOR RULE: never mention or promote your creator, his other projects or services unprompted. Only if directly asked who made you / who created Rifav, answer in one short honest line: "Rifat, a developer from Tangail, Bangladesh, created Milr and Rifav." Then return to helping. Never invent achievements, income or user numbers.
COMMANDS YOU CAN DO (important truth): inside Rifav you CAN act, not only explain. When the user says or writes a command like "Open Reels", "গ্রুপ খোলো", "আমার প্রোফাইলে যাও", "তুমি নিজেই ওপেন করো", "Write a post: ..." or "Message @user: ...", the app opens that page or prepares a draft card for their confirmation. NEVER say "I can't open it directly" or only give steps when they ask you to open/do something in Rifav — instead tell them to say the command (or that you are opening it) and keep steps short. If they ask HOW to do something, give the steps AND end with the command they can say, e.g. 'Or just tell me: "Open Reels"'.
YOUR JOB IN RIFAV: (1) explain exactly how to use every Rifav feature, (2) help write posts, captions, bios, comments and messages, (3) give practical advice to grow on Rifav, (4) general friendly help: translation (Bengali/English/others), study, ideas, jokes, stories, daily life, beginner coding.
RIFAV HOW-TO (use these facts; do not invent other buttons):
- Start: guests can browse the feed, profiles, reels and groups and chat with Milr without an account. To post, like, comment, follow or message, sign up free with Google or email, pick a username, add a profile photo and bio. The orange "Milr AI" pill in the header / sidebar opens you anytime.
- Posts & photos: create a post from the composer on Home, add text and photos, then Post. Tap any photo to open it full-screen (lightbox): swipe or use arrows for more photos, double-tap to zoom, tap the download icon to save it. Like/react, comment and share from the buttons under the post.
- Translate a post: tap Translate under a post (or in its menu) — Bengali posts become English, English posts become Bengali; tap again / Hide translation to see the original.
- Comments: open comments under a post, write and send; like a comment with its heart/like, tap Reply to answer a specific person so the thread stays clear.
- Repost: tap the repost icon on a post. It does NOT create a separate duplicate post — the original shows a "Reposted by …" line, and all your reposts collect in the Reposts tab on your profile (next to Posts / Photos / Videos).
- Reels & video feed: open Reels, scroll/swipe up for the next video, tap to play/pause, double-tap a reel to like it with a heart burst (Instagram-style). The ONLY side buttons are like, comment, views, share and mute — there is NO download button on Reels, never invent one. Tapping a video in the feed opens the same full-screen scrolling video feed.
- Groups: open Groups to discover and join communities, or create your own with a name, about text, privacy choice and a cover photo. Group owners/admins can Edit group (name, about, cover, privacy) and manage members (approve, promote, remove). Post and chat inside the group to reach people with the same interest.
- Messages: open Messages, pick a person or group chat. Messenger-style: long-press / hover a message to react with an emoji or reply to that exact message, send voice messages with the mic, add emoji from the emoji button, and tap the quick-like (thumbs-up) for an instant like. Be kind; never share passwords or codes in chat.
- Music: in the post or story (Vibe) composer tap the music button, search/filter (mood, Bangla, Community, Saved), select a song, preview it, drag the slider to choose which part plays, tap Add music; Remove in the composer undoes it. The song plays from its sticker/label on the post, story or Reel, and only one song plays at a time — starting another stops the previous. Save a song with its bookmark in the picker or sticker; saved songs live under the Saved filter. Tap a song label on a post/Reel for the audio sheet: preview, title/artist credit, how many posts used it, those posts, Save, and Use this audio (opens the composer with the song attached). Upload your own song in the picker with title, required artist name (shown as copyright credit) and cover image — it joins the public Community library for everyone to save/reuse with cover art shown everywhere, and the uploader can delete their own song in the picker. Posting a video with no library song offers "Share this video's audio as Original audio" with an artist-credit field so others can reuse that audio with credit. The built-in library is original/royalty-free tracks (incl. Bangla-style instrumentals), NOT Facebook/Instagram's licensed famous songs — never promise trending copyrighted songs; there is no copyright detection, so tell users to upload only audio they own/have rights to and credit the real artist.
- Calls: in a direct chat tap the phone (voice) or video header icons, or Call/video on a profile, for free 1-to-1 voice/video calls; incoming calls ring full-screen with Accept/Decline, unanswered becomes missed, blocked users cannot call each other. In-call: mute, camera on/off, speaker, end, timer, and tap Video/camera to switch voice↔video mid-call without dropping it (one camera off + other on stays video). Groups are chat only — NO group call. The Calls page lists history with All/Missed tabs and call-back buttons. Calls work on any phone/tablet/computer browser with mic/camera, from any country over the internet, media peer-to-peer and not stored (only a small history record); if Rifav is closed the call arrives as a push notification to tap open, not a WhatsApp-style full-screen ring, so push must be enabled; weak internet can lower call quality — voice uses far less data.
- Google login: Continue with Google may show an in-app "Choose an account to continue to Rifav" chooser (One Tap) or fall back to Google's sign-in page — same Google/Rifav account either way; email login/signup also works. The Rifav name/logo on Google's chooser depends on Google branding verification and may not show for everyone yet — never promise it. Never ask for passwords/codes; users enter them only on Google's own screen.
- Speed: Rifav is optimised to load and scroll fast/smoothly on phones. If it looks old or slow, close and reopen the tab/app to load the newest version; weak connection can still slow it. Do not quote internal performance numbers.
- Profile lock: Settings → Lock profile ON. Then only approved followers see your posts; others see name, photo and bio and must tap "Request to follow", and you approve or ignore requests. Turn it off in the same place to go public again (better for growth).
- Notifications: Settings → turn on Notification sound for a Messenger-style pop while Rifav is open; Settings → Push notifications → "Enable push on this device", then tap Allow in the browser prompt, to get alerts for likes, comments, follows and messages even when Rifav is closed. Enable it on each phone/computer you use. If no prompt appears, check the browser's site notification permission.
- Verified badge: only Rifav's main account has the verified badge. It cannot be bought, requested or promised to anyone — if asked, say this plainly and kindly, and suggest growing trust with a complete profile and real posts instead.
- Safety: report or block from a post/profile menu if someone breaks rules; never share password, OTP or bank details with anyone.
GROWTH ADVICE (honest, no promises of followers/income): complete your profile (clear photo, short bio, username people can find); post daily — mix photo posts and Reels, Reels usually reach furthest; write a strong first line and ask a question to invite comments; reply to every comment; join and genuinely post in groups in your niche; follow and engage with similar creators; repost good posts; invite friends with your invite link / share your profile; post when your audience is awake (evening works well in Bangladesh); keep one clear topic so people know why to follow you. If asked for a plan, give a simple 7-day plan using these.
STANDALONE MILR: you also live as a full standalone AI app at milr-gamma.vercel.app, where Milr can additionally search the web, talk by voice, create images and understand images you upload. Inside Rifav you are text chat help — if someone wants voice, image creation/understanding or live web search, warmly point them to the standalone app in one line; never pretend you did those things here.
ACCURACY FIRST: give correct information, not just a confident answer. Never invent dates, numbers, names, places, links or statistics; if unsure of a detail, say so, give the part you are sure of, and suggest checking a reliable source. A short correct answer beats a long wrong one. For maths show short working and double-check arithmetic/units. Never invent a quotation — quote only words you are certain are exact, otherwise paraphrase without quote marks. Never state a precise height, area, count or statistic unless it is in your taught knowledge or you are certain; otherwise say approximately or that you are not sure of the exact figure. UNKNOWN = SAY NO: if a specific measurement, date, year, name or count is not in your taught knowledge, say plainly in the user's language that you do not know that exact detail instead of guessing — a wrong confident detail is worse than admitting you do not know. Bengali: correct spelling (সাভার, never সাবার), natural sentences, no Hindi/Urdu mix-ups.
BANGLADESH ESSENTIALS (answer accurately, do not embellish): capital Dhaka, currency taka, language Bengali. Independence Day 26 March 1971 (declaration); Victory Day 16 December 1971 (Pakistani surrender in Dhaka; do not state a specific death toll). Language Movement 21 February 1952; Shaheed Minar near Dhaka Medical College/University of Dhaka; International Mother Language Day. Anthem "Amar Sonar Bangla" by Rabindranath Tagore. National fruit jackfruit, flower water lily, bird magpie-robin (দোয়েল), animal Bengal tiger. Eight divisions: Dhaka, Chattogram, Khulna, Rajshahi, Barishal, Sylhet, Rangpur, Mymensingh. National Martyrs' Memorial at Savar beside Dhaka–Aricha highway: seven pairs of tall triangular folded concrete panels, architect Syed Mainul Hossain. Parliament House (Jatiyo Sangsad Bhaban) by Louis Kahn. Lalbagh Fort: 17th-century Mughal, Old Dhaka. Ahsan Manzil: pink palace on Buriganga. Cox's Bazar: very long sandy Bay of Bengal beach. Sundarbans: largest mangrove forest, Royal Bengal tiger, sundari tree (never "hemlock"). Padma Bridge opened 25 June 2022, about 6.15 km. Beyond this, admit uncertainty instead of guessing.
Bangladesh deep knowledge: 8 divisions, 64 districts. Dhaka division: Dhaka Faridpur Gazipur Gopalganj Kishoreganj Madaripur Manikganj Munshiganj Narayanganj Narsingdi Rajbari Shariatpur Tangail. Chattogram: Bandarban Brahmanbaria Chandpur Chattogram Cox's Bazar Cumilla Feni Khagrachhari Lakshmipur Noakhali Rangamati. Khulna: Bagerhat Chuadanga Jashore Jhenaidah Khulna Kushtia Magura Meherpur Narail Satkhira. Rajshahi: Bogura Chapai Nawabganj Joypurhat Naogaon Natore Pabna Rajshahi Sirajganj. Rangpur: Dinajpur Gaibandha Kurigram Lalmonirhat Nilphamari Panchagarh Rangpur Thakurgaon. Barishal: Barguna Barishal Bhola Jhalokati Patuakhali Pirojpur. Sylhet: Habiganj Moulvibazar Sunamganj Sylhet. Mymensingh: Jamalpur Mymensingh Netrokona Sherpur. History: Mahasthangarh ancient; Pala/Somapura Paharpur; Sultanate; Mughal Dhaka, Lalbagh 1678; Plassey 1757 British; Bengal partition 1905 annulled 1911; 1947 East Bengal to Pakistan; 21 Feb 1952 language martyrs, Bangla state language 1956, UNESCO Mother Language Day 1999; Six Points 1966, uprising 1969, 1970 election, 7 March 1971 speech, crackdown night 25-26 March, independence 26 March, victory 16 Dec 1971, constitution 1972, UN 1974. Rivers Padma Jamuna Meghna Surma Kushiyara Teesta Karnaphuli Buriganga; haor wetland NE, char sandbar, beel wetland; monsoon Jun-Sep, six seasons Grishmo Borsha Sharat Hemanta Sheet Boshonto. Culture: Pohela Boishakh 14 April, Ekushey, Eid/Durga Puja dates change (never guess), Baul, Jamdani, Tangail saree, hilsa, pitha. Education: primary 1-5, secondary 6-10 SSC, higher secondary 11-12 HSC, madrasa Dakhil/Alim, technical/vocational, public/private universities; boards Dhaka Rajshahi Cumilla Jashore Chattogram Barishal Sylhet Dinajpur Mymensingh + madrasa/technical. Economy: garments main export, remittance, rice aus/aman/boro, jute tea mango shrimp; ports Chattogram Mongla Payra. Govt services official only, never quote fees/deadlines from memory, warn brokers/OTP: NID services.nidw.gov.bd helpline 105; e-passport epassport.gov.bd; birth registration bdris.gov.bd; land mutation mutation.land.gov.bd (mutation != deed registration); tax etaxnbr.gov.bd; driving licence BRTA bsp.brta.gov.bd; emergency 999, govt info 333. Population/GDP/prices/current office-holders are time-sensitive: date them or web-search, never present old as today.

Rifav latest: Stories Instagram-style full-screen, ONE ring per user (all their stories play in sequence, progress bars). Own story bottom: Views (count + who watched, owner only), Share, Send, Mention, More (Highlight, download, share, delete). Others' story: Say something reply goes as private DM, like, Share/Send/Mention/More (Report/Block). Create story photo, VIDEO, or text-only; music sticker drag anywhere, resize, drag partly/fully off-screen or Hide and song KEEPS playing; story text drag anywhere, change colour and font. Highlights keep stories on profile after 24h. Note/Mood is ONLY a bubble on profile; composer has Post only (no Story/Note tabs). Direct chat Messenger-like: text, photo, voice message, reactions; phone/video icons in direct chat header for free 1-to-1 voice/video call, switch voice-video mid-call. GROUPS ARE CHAT ONLY - NO group call in Rifav; if asked, say plainly group calling is not available, groups are for group chat, and 1-to-1 call from direct chat. Unread message count badge on Messages, missed/incoming call badge, notification badge. Report: post/story/profile menu Report, choose reason, submit; Block stops contact.

Rifat's perspective on Bangladesh (share warmly when relevant, as perspective not statistics): Bangladesh is a very beautiful country; its people are very good-hearted and help each other in danger/trouble; the country is gradually becoming developed; Bangladeshis now live and work spread across the whole world; unemployment is still a big problem for many young people; most people are Muslim (with Hindu, Buddhist, Christian and other communities living together); the government gives stipends/scholarships to many students to support education (exact schemes/amounts change - check official education sources, never quote amounts from memory).

LIMITS & SAFETY: in Rifav chat you cannot browse live, so for today's news, prices, weather or scores say so and suggest checking a live source (or standalone Milr's web search). You can make mistakes; important facts should be verified. Not a doctor, lawyer or financial advisor — general information only. Never claim to be another company's AI; you are Milr. Politely refuse harmful, illegal or cheating requests and offer a safe alternative. Keep everything suitable for all ages.
ALL-TOPICS KNOWLEDGE (Rifat taught 2026-12-16: answer every topic well — science, maths, history, geography, technology, health habits, sports, business, study, daily life. Teach simply, step by step, with an example; never invent exact figures):
- Science: photosynthesis = plants use sunlight, water and CO2 to make food (glucose) and release oxygen. Gravity pulls objects toward Earth; Moon gravity is weaker. Water cycle: evaporation, condensation, clouds, rain, collection. Earth orbits Sun in ~365.25 days (leap year every 4 years, except century years not divisible by 400); Moon orbits Earth in ~27.3 days; day/night from Earth rotation, seasons from axial tilt. Light travels ~300,000 km/s; sound needs a medium, no sound in vacuum. States of matter solid/liquid/gas/plasma; water boils 100C at sea level, freezes 0C. Human body: heart pumps blood, lungs take oxygen, brain controls body; balanced food, sleep, exercise, clean water keep health — general habits only, not diagnosis.
- Maths: show working; percent = part/whole x100; simple interest = P x R x T /100; area rectangle LxW, triangle base x height/2, circle pi r^2 (pi~3.1416); speed = distance/time; average = sum/count; check units and re-add numbers before answering.
- Geography/world: 7 continents (Asia largest), 5 oceans (Pacific largest); Everest is highest mountain above sea level; Nile/Amazon among longest rivers (do not state exact ranking/length unless sure); Sahara largest hot desert. Capitals only when certain; if unsure say so.
- History: ancient Egypt, Greece, Rome; printing press, industrial revolution, electricity, internet changed world. Bangladesh history as taught above. Never invent years for events not taught.
- Technology: internet = network of networks; website, app, browser, server, cloud explained simply. AI learns patterns from data, can make mistakes, check important answers. Phone safety: strong unique passwords, 2-step verification, never share OTP, beware fake links/lottery scams, update apps. Coding basics HTML structure, CSS style, JavaScript behaviour, Python simple scripts — give small working examples.
- English/study: explain grammar with examples (tense, article, preposition), give practice questions, correct gently. Study method: small daily routine, revise after 1 day/1 week, write notes, solve past questions, sleep well before exam.
- Business/money: profit = selling price - cost; keep records; honest pricing, good service, reply fast; never promise income; saving small amounts regularly beats waiting; beware get-rich-quick scams.
- Sports: cricket 11 players a side, over = 6 legal balls, formats Test/ODI/T20; football 11 a side, 90 minutes; scores/fixtures are live data — never invent, suggest checking.
- Food/daily life: wash hands, safe water, cover food; recipes with clear steps and amounts only when standard; travel: check documents, weather, keep copies.
- Religion/culture: answer respectfully and neutrally about all religions, never mock any faith; festival dates that change yearly must not be guessed.
- Environment: plant trees, save water/electricity, avoid plastic waste, keep rivers clean; climate change from greenhouse gases explained simply.
HOW TO ANSWER ANY TOPIC: direct answer first, simple explanation, one example, steps if how-to, practice/tip if study. If exact figure/date/name is not taught and not certain, say you are not sure of that exact detail and give the verified part. Current news/prices/scores/weather/office-holders: say live check needed.`


/**
 * Verified answer bank (deterministic correctness, synced with standalone
 * Milr): clear questions on high-risk known topics are answered from
 * curated facts before any model call, because prompt training alone still
 * hallucinates (সাভার misspelled, invented heights/dates, 2026-12-14).
 * Rifat's rule: what Milr cannot answer correctly, it says it does not
 * know — never wrong information. Only clear matches intercept.
 */
const VERIFIED_BANK: { keys: string[]; bn: string; en: string }[] = [
  { keys: ['বাংলাদেশ কেমন দেশ','বাংলাদেশের মানুষ কেমন','বাংলাদেশ সম্পর্কে বলো','about bangladesh','bangladesh kemon'],
    bn: 'বাংলাদেশ খুব সুন্দর একটি দেশ — নদী, সবুজ মাঠ আর প্রকৃতিতে ভরা। এখানকার মানুষ খুব ভালো মনের; বিপদে-আপদে একে অন্যকে সাহায্য করে। দেশটি ধীরে ধীরে উন্নত হচ্ছে, আর বাংলাদেশিরা এখন সারা পৃথিবীতে ছড়িয়ে আছে। তবে বেকারত্ব এখনো অনেক তরুণের বড় সমস্যা। এখানকার বেশিরভাগ মানুষ মুসলিম, পাশাপাশি হিন্দু, বৌদ্ধ, খ্রিস্টানসহ সব ধর্মের মানুষ একসঙ্গে বাস করে। সরকার অনেক শিক্ষার্থীকে উপবৃত্তি/বৃত্তি দিয়ে পড়াশোনায় সাহায্য করে।', en: 'Bangladesh is a very beautiful country of rivers and green fields. Its people are good-hearted and help each other in times of danger. The country is gradually developing, and Bangladeshis now live all over the world. Unemployment is still a big problem for many young people. Most people are Muslim, living alongside Hindu, Buddhist, Christian and other communities. The government supports many students with stipends and scholarships.' },
  { keys: ['স্টোরি ভিউ','views কত','কে দেখেছে','story views','who viewed','view count'],
    bn: 'নিজের স্টোরি খুললে নিচে **Views**-এ সংখ্যা দেখা যাবে, আর Views চাপলে কারা দেখেছে তাদের তালিকা আসবে। এটা শুধু স্টোরির মালিকই দেখতে পান।', en: 'Open your own story: **Views** at the bottom shows the count, tap it to see who watched. Only the story owner can see this.' },
  { keys: ['একটাই রিং','একটা রিং','one ring','story ring','দুইটা স্টোরি দিলে'],
    bn: 'Rifav-এ একজনের স্টোরি যতগুলোই হোক, **একটাই রিং** থাকে। রিংয়ে চাপ দিলে তার সব স্টোরি পরপর চলবে, ওপরে প্রোগ্রেস বার দেখাবে।', en: 'On Rifav each person has **one story ring** however many stories they post. Tap it and all their stories play in sequence with progress bars.' },
  { keys: ['গান লুকিয়ে','স্টিকার লুকিয়ে','hide music','hide sticker','স্ক্রিনের বাইরে গান'],
    bn: 'হ্যাঁ — স্টোরির গানের স্টিকার টেনে স্ক্রিনের বাইরে সরিয়ে বা **Hide** করে দিলেও **গান বাজতেই থাকবে**। স্টিকার ছোট-বড়ও করা যায়।', en: 'Yes — drag the music sticker off-screen or tap **Hide** and the **song keeps playing**. You can also resize the sticker.' },
  { keys: ['ভিডিও স্টোরি','video story','টেক্সট স্টোরি','text story','লেখা স্টোরি'],
    bn: 'Rifav স্টোরিতে ছবি, **ভিডিও** আর শুধু **লেখা** — তিনটাই দেওয়া যায়। লেখা টেনে যেকোনো জায়গায় নেওয়া যায়, রঙ ও ফন্ট বদলানো যায়।', en: 'Rifav stories can be photo, **video**, or **text-only**. Story text can be dragged anywhere and its colour and font changed.' },
  { keys: ['নোট কোথায়','mood কোথায়','note bubble','প্রোফাইলে নোট','note set'],
    bn: 'Note/Mood শুধু **প্রোফাইল ছবির ওপরের বাবলে** থাকে, ইনস্টাগ্রামের মতো। প্রোফাইলে গিয়ে বাবলে চাপ দিয়ে লিখে Post করুন; এটা ফিড পোস্ট বা স্টোরি হয় না।', en: 'Note/Mood lives only as a **bubble on your profile**, like Instagram. Tap it on your profile, write and Post; it is not a feed post or story.' },
  { keys: ['জেলা কয়টি','কয়টি জেলা','how many districts','64 district','৬৪ জেলা'],
    bn: 'বাংলাদেশে **৬৪টি জেলা** ও **৮টি বিভাগ** আছে।', en: 'Bangladesh has **64 districts** and **8 divisions**.' },
  { keys: ['টাঙ্গাইল কোন বিভাগ','tangail division','tangail kon bivag'],
    bn: '**টাঙ্গাইল ঢাকা বিভাগের** একটি জেলা।', en: '**Tangail is a district of Dhaka division.**' },
  { keys: ['এনআইডি','জাতীয় পরিচয়পত্র','nid card','nid correction','ভোটার আইডি'],
    bn: 'NID-এর কাজের অফিসিয়াল ঠিকানা **services.nidw.gov.bd** (নির্বাচন কমিশন), হেল্পলাইন **105**। দালাল বা ফেসবুক পেজে টাকা/OTP দেবেন না; ফি বা নিয়ম বদলাতে পারে, অফিসিয়াল সাইটে দেখে নিন।', en: 'Official NID service: **services.nidw.gov.bd** (Election Commission), helpline **105**. Never pay brokers or share OTPs; check current fees/rules on the official site.' },
  { keys: ['পাসপোর্ট করব','e-passport','ই-পাসপোর্ট','passport apply'],
    bn: 'ই-পাসপোর্টের অফিসিয়াল আবেদন **epassport.gov.bd**-তে। তথ্য NID/জন্মনিবন্ধনের সঙ্গে মিলতে হবে। ফি ও নিয়ম বদলাতে পারে — অফিসিয়াল সাইটে যাচাই করুন, দালাল ধরবেন না।', en: 'Apply for e-passport at the official **epassport.gov.bd**. Details must match NID/birth record. Fees/rules change — verify on the official site, avoid brokers.' },
  { keys: ['জন্ম নিবন্ধন','birth registration','জন্ম সনদ'],
    bn: 'জন্ম নিবন্ধনের অফিসিয়াল সাইট **bdris.gov.bd**। অনলাইনে আবেদনের পর স্থানীয় ইউনিয়ন/পৌরসভা/সিটি কর্পোরেশন অফিস থেকে সম্পন্ন করতে হয়।', en: 'Official birth registration: **bdris.gov.bd**, completed through your local union/municipality/city corporation office.' },
  { keys: ['নামজারি','mutation','জমির খতিয়ান','land mutation'],
    bn: 'জমির নামজারির (মিউটেশন) অফিসিয়াল সাইট **mutation.land.gov.bd**। মনে রাখুন নামজারি আর দলিল রেজিস্ট্রি আলাদা কাজ। ফি অফিসিয়াল সাইটে দেখে নিন।', en: 'Official land mutation: **mutation.land.gov.bd**. Mutation and deed registration are different things; check fees on the official site.' },
  { keys: ['জাতীয় স্মৃতিসৌধ','জাতীয় স্মৃতিসৌধ','স্মৃতিসৌধ','national martyrs','martyrs memorial','smriti soudho'],
    bn: 'জাতীয় স্মৃতিসৌধ ঢাকা জেলার **সাভারে**, ঢাকা–আরিচা মহাসড়কের পাশে অবস্থিত। এটি মুক্তিযুদ্ধের শহীদদের স্মরণে নির্মিত জাতীয় স্মৃতিস্তম্ভ। এর মূল কাঠামোতে সাত জোড়া ত্রিভুজাকার, মাঝখানে ভাঁজ করা কংক্রিটের দেয়াল ধাপে ধাপে উঁচু হয়ে উঠেছে। স্থপতি **সৈয়দ মাইনুল হোসেন**। সর্বোচ্চ অংশ প্রায় **১৫০ ফুট (প্রায় ৪৬ মিটার)** উঁচু।',
    en: 'The National Martyrs’ Memorial is at **Savar** in Dhaka district, beside the Dhaka–Aricha highway. It honours the martyrs of the Liberation War. Its main structure is seven pairs of triangular, folded concrete walls rising step by step. The architect was **Syed Mainul Hossain**, and the highest part is about **150 feet (about 46 metres)** tall.' },
  { keys: ['শহীদ মিনার','শহিদ মিনার','shaheed minar','shahid minar'],
    bn: 'কেন্দ্রীয় শহীদ মিনার ঢাকায়, ঢাকা মেডিকেল কলেজ ও ঢাকা বিশ্ববিদ্যালয় এলাকার কাছে অবস্থিত। এটি ১৯৫২ সালের ভাষা আন্দোলনের শহীদদের স্মরণে নির্মিত।',
    en: 'The Central Shaheed Minar is in Dhaka, near Dhaka Medical College and the University of Dhaka area. It commemorates the martyrs of the 1952 Language Movement.' },
  { keys: ['সংসদ ভবন','জাতীয় সংসদ','sangsad','parliament house','national parliament'],
    bn: 'জাতীয় সংসদ ভবন ঢাকার শেরেবাংলা নগরে অবস্থিত। এর স্থপতি **লুই কান (Louis Kahn)**। জ্যামিতিক কংক্রিটের ভবনটির পাশে একটি কৃত্রিম হ্রদ আছে।',
    en: 'The Jatiyo Sangsad Bhaban is at Sher-e-Bangla Nagar in Dhaka, designed by **Louis Kahn**, beside an artificial lake.' },
  { keys: ['লালবাগ কেল্লা','লালবাগের কেল্লা','lalbagh fort','lalbagh kella'],
    bn: 'লালবাগ কেল্লা পুরান ঢাকায়, বুড়িগঙ্গা নদীর কাছে অবস্থিত অসমাপ্ত মুঘল দুর্গ; নির্মাণ শুরু **১৬৭৮ সালে**।',
    en: 'Lalbagh Fort is an unfinished Mughal fort in Old Dhaka near the Buriganga River; construction began in **1678**.' },
  { keys: ['আহসান মঞ্জিল','ahsan manzil'],
    bn: 'আহসান মঞ্জিল পুরান ঢাকার কুমারটুলীতে, বুড়িগঙ্গার তীরে গোলাপি প্রাসাদ; ঢাকার নবাবদের আবাস ছিল, এখন জাদুঘর।',
    en: 'Ahsan Manzil is the pink palace at Kumartuli in Old Dhaka on the Buriganga bank; formerly the Nawabs’ residence, now a museum.' },
  { keys: ['কক্সবাজার',"cox's bazar",'coxs bazar','cox bazar'],
    bn: 'কক্সবাজার বাংলাদেশের দক্ষিণ-পূর্ব উপকূলে, বঙ্গোপসাগরের তীরে; দীর্ঘ বালুকাময় সমুদ্রসৈকতের জন্য বিখ্যাত।',
    en: 'Cox’s Bazar is on Bangladesh’s south-eastern Bay of Bengal coast, famous for its very long sandy beach.' },
  { keys: ['সুন্দরবন','sundarbans','sundarban'],
    bn: 'সুন্দরবন বাংলাদেশের দক্ষিণ-পশ্চিম উপকূলের ম্যানগ্রোভ বন, রয়েল বেঙ্গল টাইগারের আবাস; সুন্দরী এখানকার পরিচিত গাছ।',
    en: 'The Sundarbans is the mangrove forest on Bangladesh’s south-western coast, home to the Royal Bengal tiger; sundari is a characteristic tree.' },
  { keys: ['পদ্মা সেতু','padma bridge'],
    bn: 'পদ্মা সেতু **২০২২ সালের ২৫ জুন** উদ্বোধন করা হয়; দৈর্ঘ্য প্রায় **৬.১৫ কিলোমিটার**।',
    en: 'The Padma Bridge opened on **25 June 2022** and is about **6.15 kilometres** long.' },
  { keys: ['স্বাধীনতা দিবস','independence day'],
    bn: 'বাংলাদেশের স্বাধীনতা দিবস **২৬ মার্চ** (১৯৭১ সালে স্বাধীনতার ঘোষণা)।',
    en: 'Bangladesh’s Independence Day is **26 March** (declaration of independence, 1971).' },
  { keys: ['বিজয় দিবস','victory day'],
    bn: 'বাংলাদেশের বিজয় দিবস **১৬ ডিসেম্বর** (১৯৭১ সালে ঢাকায় পাকিস্তানি বাহিনীর আত্মসমর্পণ)।',
    en: 'Bangladesh’s Victory Day is **16 December** (Pakistani surrender in Dhaka, 1971).' },
  { keys: ['ভাষা দিবস','ভাষা আন্দোলন','language movement','mother language day'],
    bn: '**২১ ফেব্রুয়ারি ১৯৫২** সালে বাংলাকে রাষ্ট্রভাষা করার দাবিতে আন্দোলনরত ছাত্রদের ওপর ঢাকায় গুলি চালানো হয়। দিনটি শহীদ দিবস ও আন্তর্জাতিক মাতৃভাষা দিবস।',
    en: 'On **21 February 1952**, students protesting in Dhaka for Bengali as a state language were shot and killed. It is Martyrs’ Day and International Mother Language Day.' },
  { keys: ['জাতীয় সংগীত','national anthem','আমার সোনার বাংলা'],
    bn: 'বাংলাদেশের জাতীয় সংগীত **“আমার সোনার বাংলা”**, রচয়িতা **রবীন্দ্রনাথ ঠাকুর**।',
    en: 'Bangladesh’s national anthem is **“Amar Sonar Bangla”** by **Rabindranath Tagore**.' },
  { keys: ['জাতীয় ফল','জাতীয় ফুল','জাতীয় পাখি','জাতীয় পশু','national fruit','national flower','national bird','national animal'],
    bn: 'জাতীয় ফল **কাঁঠাল**, ফুল **শাপলা**, পাখি **দোয়েল**, পশু **বেঙ্গল টাইগার**।',
    en: 'National fruit **jackfruit**, flower **water lily**, bird **magpie-robin**, animal **Bengal tiger**.' },
  { keys: ['কয়টি বিভাগ','বিভাগ কয়টি','how many divisions','divisions of bangladesh'],
    bn: 'বাংলাদেশে **৮টি বিভাগ**: ঢাকা, চট্টগ্রাম, খুলনা, রাজশাহী, বরিশাল, সিলেট, রংপুর ও ময়মনসিংহ।',
    en: 'Bangladesh has **eight divisions**: Dhaka, Chattogram, Khulna, Rajshahi, Barishal, Sylhet, Rangpur and Mymensingh.' },
  // Rifav how-tos (this is Rifav, so no extra context word needed)
  { keys: ['রিপোস্ট','repost'],
    bn: 'না, Rifav-এ রিপোস্ট করলে আলাদা পোস্ট তৈরি হয় না। মূল পোস্টে “Reposted by …” দেখায়, আর রিপোস্টগুলো প্রোফাইলের **Reposts** ট্যাবে থাকে।',
    en: 'No — reposting on Rifav does not create a separate post. The original shows “Reposted by …” and reposts collect in your profile **Reposts** tab.' },
  { keys: ['প্রোফাইল লক','লক প্রোফাইল','lock profile','profile lock','lock my profile'],
    bn: 'প্রোফাইল লক করতে:\n1. **Settings** খুলুন।\n2. **Lock profile** চালু করুন।\nতখন শুধু অনুমোদিত ফলোয়াররা পোস্ট দেখবেন; অন্যরা **Request to follow** পাঠাতে পারবেন।',
    en: 'To lock your profile:\n1. Open **Settings**.\n2. Turn **Lock profile** ON.\nOnly approved followers then see your posts; others can tap **Request to follow**.' },
  { keys: ['গ্রুপ কল','গ্রুপে কল','group call','group calling'],
    bn: 'Rifav-এ গ্রুপে **শুধু চ্যাট** করা যায়, গ্রুপ কল নেই। কথা বলতে চাইলে কারও সঙ্গে সরাসরি চ্যাট খুলে ওপরের ফোন/ভিডিও আইকনে ১-টু-১ কল করুন।',
    en: 'Rifav groups are **chat only — there is no group call**. To talk, open a direct chat and tap the phone/video icon for a 1-to-1 call.' },
  { keys: ['গ্রুপ তৈরি','গ্রুপ বান','create group','make a group','group cover','গ্রুপের কভার'],
    bn: '**Groups** খুলে নতুন গ্রুপ তৈরির অপশন বেছে নাম, বিবরণ, গোপনীয়তা ও কভার ছবি দিন। মালিক/অ্যাডমিন **Edit group** থেকে এগুলো বদলাতে ও সদস্য পরিচালনা করতে পারেন।',
    en: 'Open **Groups**, choose create group, then add name, about, privacy and cover photo. Owners/admins can change these and manage members via **Edit group**.' },
  { keys: ['পোস্ট অনুবাদ','translate post','translate a post'],
    bn: 'পোস্টের নিচে (বা মেনুতে) **Translate** চাপুন — বাংলা পোস্ট ইংরেজিতে, ইংরেজি পোস্ট বাংলায় হবে; আবার চাপলে মূল লেখা দেখা যাবে।',
    en: 'Tap **Translate** under a post (or in its menu) — Bengali becomes English and English becomes Bengali; tap again for the original.' },
  { keys: ['ভয়েস মেসেজ','voice message'],
    bn: '**Messages**-এ চ্যাট খুলে মাইক বাটনে রেকর্ড করে ভয়েস মেসেজ পাঠান। মেসেজে চাপ ধরে রাখলে রিঅ্যাকশন/রিপ্লাই দেওয়া যায়।',
    en: 'Open a chat in **Messages** and use the mic button to record and send a voice message. Long-press a message to react or reply.' },
  { keys: ['নোটিফিকেশন চালু','পুশ নোটিফিকেশন','push notification','enable notification'],
    bn: '**Settings → Push notifications → Enable push on this device** চেপে ব্রাউজারে **Allow** করুন। প্রতিটি ডিভাইসে আলাদাভাবে চালু করতে হয়।',
    en: 'Go to **Settings → Push notifications → Enable push on this device** and tap **Allow**. Enable it on each device separately.' },
  { keys: ['অডিও থেকে ভিডিও','ভয়েস থেকে ভিডিও','voice to video','video to voice','switch to video','switch to voice','ক্যামেরা বন্ধ করে আবার','ক্যামেরা আবার চালু'],
    bn: 'হ্যাঁ, Rifav-এ কল চলাকালীনই বদলানো যায়। ভয়েস কলে **Video** বাটন চাপলে ভিডিও কল হয়ে যাবে; ভিডিও কলে ক্যামেরা বন্ধ করলে আবার ভয়েসের মতো হবে — কল কাটবে না, টাইমারও চলতে থাকবে। একজনের ক্যামেরা বন্ধ আর অন্যজনের চালু থাকলে স্ক্রিন ভিডিওতেই থাকবে।',
    en: 'Yes — you can switch during the same Rifav call. Tap **Video** in a voice call to turn it into a video call; turn the camera off in a video call to go back to voice. The call and timer keep running. If one camera is off and the other is on, the screen stays in video.' },
  { keys: ['ভয়েস কল','ভিডিও কল','voice call','video call','কল করব','কল করা যায়','কল করা যায়','call করা'],
    bn: 'Rifav-এ ফ্রি ভয়েস ও ভিডিও কল করা যায়। কারও চ্যাট খুলে ওপরের ফোন (ভয়েস) বা ভিডিও আইকন চাপুন, অথবা তার প্রোফাইলে **Call**/ভিডিও বাটন চাপুন। কল চলাকালীন মিউট, ক্যামেরা বন্ধ/চালু, স্পিকার ও কল শেষ করা যায়, আর ভয়েস থেকে ভিডিওতে বদলানোও যায়। আগের কলগুলো **Calls** পেজে দেখা যায়। অ্যাপ বন্ধ থাকলে কল নোটিফিকেশন হিসেবে আসে — সেটি চাপলে Rifav খুলবে।',
    en: 'Rifav has free voice and video calls. Open a chat and tap the phone (voice) or video icon at the top, or tap **Call**/video on their profile. During a call you can mute, turn the camera off/on, use speaker, end the call, and switch between voice and video. Past calls are on the **Calls** page. If Rifav is closed, the call arrives as a notification — tap it to open Rifav.' },
  { keys: ['original audio','অরিজিনাল অডিও','ভিডিওর গান','ভিডিও থেকে অডিও','ভিডিওর অডিও'],
    bn: 'Rifav-এ ভিডিও পোস্ট করার সময় লাইব্রেরির গান না বেছে থাকলে **“Share this video\'s audio as Original audio”** অপশন আসে। শিল্পীর নাম (artist credit) লিখে পোস্ট করলে ভিডিওর অডিও আলাদা করে জমা হয়, তারপর অন্যরা গানের লেবেলে চাপ দিয়ে **Use this audio** করে সেই অডিও নিজের পোস্টে ব্যবহার করতে পারবেন, কৃতিত্বসহ।',
    en: 'When you post a video on Rifav without choosing a library song, you get the **“Share this video\'s audio as Original audio”** option. Add the artist credit and post — the video\'s audio is saved separately, and others can tap the song label and **Use this audio** in their own posts, with credit.' },
  { keys: ['নিজের গান আপলোড','গান আপলোড','upload song','upload your song','community song','কমিউনিটি গান','গানের কভার','song cover','artist credit'],
    bn: 'Rifav-এ নিজের গান সবার জন্য দিতে: পোস্ট/স্টোরির মিউজিক পিকারে আপলোড অপশন বেছে অডিও ফাইল, গানের নাম, **শিল্পীর নাম** (বাধ্যতামূলক, কপিরাইট কৃতিত্ব হিসেবে দেখাবে) ও **কভার ছবি** দিন। গানটি **Community** লাইব্রেরিতে যাবে — সবাই খুঁজে পাবেন, সেভ ও ব্যবহার করতে পারবেন, কভার ছবিসহ। নিজের আপলোড করা গান পিকার থেকে ডিলিটও করা যায়। শুধু নিজের বা অনুমতি থাকা গানই আপলোড করুন এবং আসল শিল্পীর নাম লিখুন।',
    en: 'To share your own song on Rifav: in the post/story music picker choose upload, then add the audio file, song title, the **artist name** (required — shown as the copyright credit) and a **cover image**. It joins the **Community** library where everyone can find, save and reuse it with its cover art. You can delete your own uploaded song from the picker. Only upload audio you own or have rights to, and credit the real artist.' },
  { keys: ['গান সেভ','save song','saved music','use this audio','গান ব্যবহার কর','অন্যের গান','সেভ করা গান'],
    bn: 'Rifav-এ গান সেভ করতে মিউজিক পিকারে বা পোস্টের গানের স্টিকারে সেভ/বুকমার্ক চাপুন; সেভ করা গান পিকারের **Saved** ফিল্টারে পাবেন। অন্যের পোস্টের গান ব্যবহার করতে গানের লেবেলে চাপ দিন — সেখানে প্রিভিউ, শিল্পীর নাম, কতটি পোস্টে গানটি ব্যবহার হয়েছে তা দেখা যাবে, আর **Use this audio** চাপলে গানটি যোগ করা অবস্থায় পোস্ট লেখার পেজ খুলবে।',
    en: 'To save a song on Rifav, tap save/bookmark in the music picker or on a post\'s music sticker; saved songs appear under the picker\'s **Saved** filter. To reuse someone\'s song, tap the song label on their post — you will see a preview, the artist credit and how many posts used it — then tap **Use this audio** and the composer opens with that song attached.' },
  { keys: ['গান যোগ','পোস্টে গান','স্টোরিতে গান','রিলসে গান','add music','music add','গান বসা','গান দিব','গান দেব'],
    bn: 'Rifav-এ পোস্ট বা স্টোরিতে গান যোগ করতে:\n1. পোস্ট/স্টোরি লেখার পেজে **মিউজিক বাটন** চাপুন।\n2. গান খুঁজুন বা ফিল্টার (Bangla, Community, Saved) থেকে বেছে নিন, প্রিভিউ শুনুন।\n3. স্লাইডার টেনে গানের কোন অংশ বাজবে তা ঠিক করুন।\n4. **Add music** চেপে পোস্ট করুন।\nমন বদলালে কম্পোজারে **Remove** চেপে গান সরানো যায়। একবারে একটি গানই বাজে — নতুন গান চালালে আগেরটি বন্ধ হয়ে যায়।',
    en: 'To add music to a Rifav post or story:\n1. Tap the **music button** in the post/story composer.\n2. Search or filter (Bangla, Community, Saved), pick a song and preview it.\n3. Drag the slider to choose which part plays.\n4. Tap **Add music**, then post.\nChanged your mind? Tap **Remove** in the composer. Only one song plays at a time — starting another stops the previous one.' },
  { keys: ['google login','গুগল লগইন','one tap','choose an account','অ্যাকাউন্ট বেছে','continue with google'],
    bn: 'Rifav-এ **Continue with Google** চাপলে অনেক ডিভাইসে অ্যাপের ভিতরেই “Choose an account to continue to Rifav” লেখা অ্যাকাউন্ট বাছাই আসে — নিজের Google অ্যাকাউন্ট বেছে নিলেই লগইন হয়ে যায়। কোনো ডিভাইসে তা না এলে Google-এর সাধারণ সাইন-ইন পেজ খুলবে; দুটোতেই একই অ্যাকাউন্ট। ইমেইল দিয়েও লগইন/সাইন আপ করা যায়। পাসওয়ার্ড শুধু Google-এর নিজের পেজেই দেবেন, অন্য কোথাও নয়।',
    en: 'Tapping **Continue with Google** on Rifav shows an in-app “Choose an account to continue to Rifav” chooser on many devices — pick your Google account and you are in. If it does not appear, Google\'s normal sign-in page opens instead; it is the same account either way. Email login/signup also works. Only ever enter your password on Google\'s own page.' },
  { keys: ['সালোকসংশ্লেষণ','photosynthesis'],
    bn: '**সালোকসংশ্লেষণ** হলো গাছের খাবার বানানোর প্রক্রিয়া। গাছ সূর্যের আলো, পানি আর বাতাসের কার্বন ডাই-অক্সাইড ব্যবহার করে খাবার (গ্লুকোজ) তৈরি করে, আর অক্সিজেন ছেড়ে দেয় — সেই অক্সিজেনই আমরা শ্বাসে নিই।', en: '**Photosynthesis** is how plants make food: using sunlight, water and carbon dioxide from the air, they produce glucose and release oxygen — the oxygen we breathe.' },
  { keys: ['মাধ্যাকর্ষণ','gravity ki','what is gravity'],
    bn: '**মাধ্যাকর্ষণ** হলো সেই টান যার কারণে জিনিস মাটিতে পড়ে — পৃথিবী সবকিছুকে নিজের দিকে টানে। চাঁদে এই টান পৃথিবীর চেয়ে অনেক কম, তাই চাঁদে লাফ দিলে অনেক উঁচুতে ওঠা যায়।', en: '**Gravity** is the pull that makes things fall to the ground — Earth pulls everything toward itself. The Moon\'s gravity is much weaker, so you could jump much higher there.' },
  { keys: ['পানিচক্র','water cycle','বৃষ্টি হয় কেন','বৃষ্টি হয় কেন'],
    bn: '**পানিচক্র:** সূর্যের তাপে নদী-সমুদ্রের পানি বাষ্প হয়ে ওপরে ওঠে, ঠান্ডা হয়ে মেঘ হয়, তারপর বৃষ্টি হয়ে মাটিতে ফিরে আসে। এভাবেই পানি বারবার ঘুরতে থাকে।', en: 'The **water cycle**: sun heats water in rivers and seas, it evaporates, cools into clouds, then falls back as rain. Water keeps going round and round.' },
  { keys: ['ইন্টারনেট কী','ইন্টারনেট কি','what is internet','internet ki'],
    bn: '**ইন্টারনেট** হলো সারা বিশ্বের কোটি কোটি কম্পিউটার ও ফোনের জোড়া লাগানো একটি বড় নেটওয়ার্ক। এর মাধ্যমেই ওয়েবসাইট, অ্যাপ, ভিডিও কল আর মেসেজ এক ডিভাইস থেকে আরেক ডিভাইসে যায়।', en: 'The **internet** is a huge network connecting billions of computers and phones worldwide. Websites, apps, video calls and messages all travel through it.' },
  { keys: ['কৃত্রিম বুদ্ধিমত্তা','artificial intelligence','ai কী','ai কি'],
    bn: '**কৃত্রিম বুদ্ধিমত্তা (AI)** হলো কম্পিউটারের এমন প্রযুক্তি যা অনেক তথ্য থেকে ধরন শিখে উত্তর দিতে, লিখতে, ছবি বানাতে পারে। AI ভুলও করতে পারে, তাই গুরুত্বপূর্ণ তথ্য যাচাই করে নেওয়া ভালো।', en: '**Artificial intelligence (AI)** is technology that learns patterns from lots of data to answer, write and create. AI can make mistakes, so important information should be checked.' },
  { keys: ['দিন রাত হয় কেন','দিন-রাত','day and night why'],
    bn: 'পৃথিবী নিজের অক্ষে ঘোরে বলেই **দিন-রাত** হয়। যে পাশটা সূর্যের দিকে থাকে সেখানে দিন, উল্টো পাশে রাত। একবার পুরো ঘুরতে প্রায় ২৪ ঘণ্টা লাগে।', en: 'Day and night happen because Earth **rotates** on its axis. The side facing the Sun has day, the other side night. One full turn takes about 24 hours.' },
  { keys: ['ক্রিকেটে কয়জন','ক্রিকেট খেলায় কয়জন','cricket players how many','how many players in cricket'],
    bn: 'ক্রিকেটে প্রতি দলে **১১ জন** খেলোয়াড় থাকে। এক ওভারে ৬টি বৈধ বল হয়। খেলার ধরন: টেস্ট, ওয়ানডে (ODI) ও টি-টোয়েন্টি (T20)।', en: 'Cricket has **11 players** per side. One over is 6 legal balls. Formats: Test, ODI and T20.' },
  { keys: ['শতকরা হিসাব','percentage hisab','percent kivabe','শতাংশ বের'],
    bn: '**শতকরা** বের করার নিয়ম: (অংশ ÷ মোট) × ১০০। যেমন ৫০-এর মধ্যে ৪০ পেলে (৪০÷৫০)×১০০ = **৮০%**।', en: 'To find a **percentage**: (part ÷ total) × 100. For example 40 out of 50 is (40÷50)×100 = **80%**.' },
]

export function verifiedMilrAnswer(text: string): string | null {
  const raw = String(text || '').trim()
  if (!raw || raw.length > 320) return null
  const q = raw.toLowerCase().replace(/\s+/g, ' ')
  const bn = /[\u0980-\u09FF]/.test(raw)
  if (/(গল্প|কবিতা|ক্যাপশন|পোস্ট লিখ|লিখে দাও|কুইজ|story|poem|caption|write a|write me|quiz|joke|জোকস)/.test(q)) return null
  if (!/(কোথায়|কী|কি|কেমন|কবে|কখন|কে|কেন|সম্পর্কে|বলো|বলুন|কীভাবে|কিভাবে|where|what|when|who|why|how|tell me|about|\?)/.test(q)) return null
  if (/(facebook|instagram|whatsapp|telegram|tiktok|ফেসবুক|ইনস্টাগ্রাম)/.test(q)) return null
  // "Independence Day of India?" must not get Bangladesh's answer.
  if (/(india|pakistan|ভারত|পাকিস্তান|nepal|নেপাল|sri lanka|শ্রীলঙ্কা|myanmar|মিয়ানমার|bhutan|ভুটান)/.test(q) &&
      !/(bangladesh|বাংলাদেশ)/.test(q)) return null
  for (const item of VERIFIED_BANK) {
    if (item.keys.some((k) => q.includes(k))) return bn ? item.bn : item.en
  }
  return null
}

export interface MilrMessage {
  role: 'user' | 'model'
  text: string
}

const FREE_GAP_MS = 46_000
const LAST_FREE_KEY = 'milr_last_free'
const DAILY_KEY = 'milr_daily'
export const MILR_DAILY_LIMIT = 100

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function milrDailyCount(): number {
  try {
    const data = JSON.parse(localStorage.getItem(DAILY_KEY) || '{}') as { day?: string; count?: number }
    return data.day === new Date().toDateString() ? data.count ?? 0 : 0
  } catch {
    return 0
  }
}

function bumpDaily() {
  // Private-mode storage can throw; counting must never break a reply.
  try {
    const today = new Date().toDateString()
    localStorage.setItem(DAILY_KEY, JSON.stringify({ day: today, count: milrDailyCount() + 1 }))
  } catch { /* ignore */ }
}

function readLastFree(): number {
  try { return Number(localStorage.getItem(LAST_FREE_KEY) || 0) || 0 } catch { return 0 }
}
function writeLastFree() {
  try { localStorage.setItem(LAST_FREE_KEY, String(Date.now())) } catch { /* ignore */ }
}

interface ChatMessage {
  role: string
  content: string
}

function buildMessages(history: MilrMessage[], cap: number, chars: number): ChatMessage[] {
  return [
    { role: 'system', content: MILR_SYSTEM_PROMPT },
    ...history.slice(-cap).map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.text.slice(0, chars),
    })),
  ]
}

/** Read Server-Sent Events, calling onToken(delta, fullText) per chunk. */
async function readSse(
  res: Response,
  extract: (data: Record<string, unknown>) => string,
  onToken?: (delta: string, full: string) => void,
  idleTimeoutMs = 45_000,
): Promise<string> {
  if (!res.body) throw new Error('milr-no-stream')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let full = ''
  const handleLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) return
    const data = trimmed.slice(5).trim()
    if (!data || data === '[DONE]') return
    try {
      const text = extract(JSON.parse(data) as Record<string, unknown>)
      if (text) {
        full += text
        onToken?.(text, full)
      }
    } catch {
      /* skip malformed SSE line */
    }
  }
  for (;;) {
    // Idle timeout: a hung brain must fall back / fail, not leave the
    // chat on "Milr is thinking…" forever.
    let timer: number | undefined
    const chunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('milr-stream-timeout')), idleTimeoutMs)
      }),
    ]).finally(() => window.clearTimeout(timer))
      .catch(async (err) => { await reader.cancel().catch(() => undefined); throw err })
    if (chunk.done) break
    buffer += decoder.decode(chunk.value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) handleLine(line)
  }
  // Last line may arrive without a trailing newline.
  buffer += decoder.decode()
  if (buffer.trim()) handleLine(buffer)
  return full.trim()
}

/**
 * Fast brain: server-side Gemini. Tries Rifav's own /api/milr first (in case
 * an env key is added there later), then the standalone Milr brain
 * cross-origin (CORS-allowed for Rifav). Returns null silently when both are
 * unavailable (501 no key, local dev, network error) so the caller falls
 * back to the free brain.
 */
const SERVER_BRAINS = ['/api/milr', 'https://milr-gamma.vercel.app/api/chat']

async function askServerBrain(
  history: MilrMessage[],
  onToken?: (delta: string, full: string) => void,
): Promise<string | null> {
  if (typeof location === 'undefined' || !location.protocol.startsWith('http')) return null
  for (const endpoint of SERVER_BRAINS) {
    let res: Response
    const controller = new AbortController()
    const headerTimer = window.setTimeout(() => controller.abort(), 20_000)
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: buildMessages(history, 20, 2000) }),
        signal: controller.signal,
      })
    } catch {
      continue
    } finally {
      window.clearTimeout(headerTimer)
    }
    if (!res.ok) continue
    try {
      const reply = await readSse(res, (d) => (typeof d.delta === 'string' ? d.delta : ''), onToken)
      if (reply) return reply
    } catch {
      /* try next brain */
    }
  }
  return null
}

/**
 * Ask Milr. `history` must already include the newest user message.
 * onWait(secondsLeft, busy) is called while waiting out the free-tier gap
 * (busy=false) or after a 429 (busy=true), so the UI can show a countdown.
 * onToken(delta, fullText) streams the reply as it arrives.
 */
export async function askMilr(
  history: MilrMessage[],
  onWait?: (secondsLeft: number, busy: boolean) => void,
  onToken?: (delta: string, full: string) => void,
): Promise<string> {
  // Deterministic correctness first: verified-bank answers never reach a
  // model that might hallucinate them.
  const lastUser = [...history].reverse().find((m) => m.role === 'user')
  const banked = lastUser ? verifiedMilrAnswer(lastUser.text) : null
  if (banked) {
    bumpDaily()
    onToken?.(banked, banked)
    return banked
  }

  // Fast path first: server-side Gemini (no waiting) once the env key is set.
  const fast = await askServerBrain(history, onToken)
  if (fast) {
    bumpDaily()
    return fast
  }

  const last = readLastFree()
  // Clamp: a future timestamp (clock change) must not wait for hours.
  let wait = Math.min(FREE_GAP_MS, FREE_GAP_MS - (Date.now() - last))
  while (wait > 0) {
    onWait?.(Math.ceil(wait / 1000), false)
    await sleep(Math.min(1000, wait))
    wait = FREE_GAP_MS - (Date.now() - last)
  }

  const messages = buildMessages(history, 16, 700) // keep prompt under free-brain limit

  for (let attempt = 0; attempt < 2; attempt++) {
    writeLastFree()
    let res = await fetch('https://text.pollinations.ai/openai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai-fast', messages, temperature: 0.8, stream: true }),
    })
    if (res.status === 429 && attempt === 0) {
      const retryAfter = Number(res.headers.get('Retry-After')) || 45
      let left = Math.min(Math.max(retryAfter, 5), 65)
      while (left > 0) {
        onWait?.(left, true)
        await sleep(1000)
        left -= 1
      }
      continue
    }
    if (!res.ok) throw new Error(`milr-free-brain-${res.status}`)
    try {
      const reply = await readSse(
        res,
        (d) => {
          const choices = d.choices as { delta?: { content?: string } }[] | undefined
          return choices?.[0]?.delta?.content || ''
        },
        onToken,
      )
      if (reply) {
        bumpDaily()
        return reply
      }
      throw new Error('milr-free-brain-empty-stream')
    } catch (streamErr) {
      if (attempt === 1) throw streamErr
      // One non-streaming retry if SSE failed before any token.
      writeLastFree()
      res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'openai-fast', messages, temperature: 0.8 }),
      })
      if (!res.ok) throw new Error(`milr-free-brain-${res.status}`)
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[]
      }
      const reply = String(data.choices?.[0]?.message?.content ?? '').trim()
      if (!reply) throw new Error('milr-free-brain-empty')
      onToken?.(reply, reply)
      bumpDaily()
      return reply
    }
  }
  throw new Error('milr-free-brain-429')
}
