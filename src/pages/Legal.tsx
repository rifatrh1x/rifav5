import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

const UPDATED = 'December 15, 2026'

function LegalShell({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-brand-gradient-soft px-3 py-4 sm:px-4 sm:py-6">
      <main className="card mx-auto w-full min-w-0 max-w-3xl break-words p-5 sm:p-8">
        <Link to="/" className="flex items-center gap-2" aria-label="Rifav home">
          <img src="/icons/icon-192.png" alt="" className="h-9 w-9 rounded-xl" />
          <span className="text-gradient text-2xl font-extrabold tracking-tight">Rifav</span>
        </Link>
        <h1 className="mt-6 break-words text-2xl font-extrabold sm:text-3xl">{title}</h1>
        <p className="mt-1 text-sm text-zinc-500">Last updated: {UPDATED}</p>
        <p className="mt-4 leading-relaxed">{intro}</p>
        <div className="mt-6 space-y-6">{children}</div>
        <nav className="mt-10 flex flex-wrap gap-x-5 gap-y-2 border-t border-zinc-200 pt-5 text-sm font-medium dark:border-zinc-800" aria-label="Legal">
          <Link to="/privacy" className="flex min-h-[44px] items-center text-brand-violet hover:underline">Privacy Policy</Link>
          <Link to="/terms" className="flex min-h-[44px] items-center text-brand-violet hover:underline">Terms of Service</Link>
          <Link to="/guidelines" className="flex min-h-[44px] items-center text-brand-violet hover:underline">Community Guidelines</Link>
          <Link to="/copyright" className="flex min-h-[44px] items-center text-brand-violet hover:underline">Copyright</Link>
          <Link to="/delete-account" className="flex min-h-[44px] items-center text-brand-violet hover:underline">Delete your account</Link>
          <Link to="/login" className="flex min-h-[44px] items-center text-brand-violet hover:underline">Log in</Link>
        </nav>
      </main>
    </div>
  )
}

function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-lg font-bold">{heading}</h2>
      <div className="space-y-2 leading-relaxed text-zinc-600 dark:text-zinc-300">{children}</div>
    </section>
  )
}

export function PrivacyPolicy() {
  return (
    <LegalShell
      title="Privacy Policy"
      intro="Rifav is a free social app built on privacy-respecting defaults: your private content stays private, we never sell your data, and you can download or delete everything you share. This policy explains what we collect, why, and the choices you control."
    >
      <Section heading="1. What we collect">
        <p><strong>Account information:</strong> your email address, username, display name, and — if you add them — avatar, cover photo, bio, website and location.</p>
        <p><strong>Content you create:</strong> posts, photos, videos, voice posts and voice messages, comments, likes, reactions, stories (Vibes), Reels, messages, group activity, polls, bookmarks, reports, and music or audio you upload (including its title, artist credit and cover image).</p>
        <p><strong>Call information:</strong> when you make or receive a voice or video call, we store call history — who called whom, when, the call type and its duration. We never record or store the audio or video of your calls.</p>
        <p><strong>Milr AI:</strong> messages you send to Milr, our AI assistant, are processed to generate a reply (see Service providers below). Your Milr conversation history is stored on your own device, not on Rifav's servers.</p>
        <p><strong>Technical information:</strong> basic device and browser information, log data (such as sign-in times and errors), and, only if you grant permission, a push-notification subscription for your browser.</p>
        <p>We do not collect precise location, contacts, advertising identifiers, or data from third-party trackers.</p>
      </Section>
      <Section heading="2. How we use it">
        <p>We use your information only to run Rifav: showing your content to the audience you chose, delivering messages and notifications, keeping the community safe (moderation of reported content), preventing spam and abuse, and improving the app. We never sell personal data and never use your content for advertising profiling.</p>
      </Section>
      <Section heading="3. Who can see what">
        <p>Visibility is controlled by you and enforced by database-level security rules. Public posts can be seen by anyone; followers-only posts only by your followers; Close Circle posts only by your circle; private content only by you. Direct messages are visible only to the conversation participants. Group content follows the group's privacy setting. Administrators can view reported content only to review reports.</p>
      </Section>
      <Section heading="4. Cookies and local storage">
        <p>Rifav uses only the storage needed to keep you signed in and remember your preferences (such as theme). We do not use advertising or cross-site tracking cookies.</p>
      </Section>
      <Section heading="5. Data retention and deletion">
        <p>Your content stays until you delete it. Stories disappear after 24 hours. Deleting your account permanently removes your profile, posts, comments and messages from our database, and deletes the files you uploaded (photos, videos, voice recordings and songs) from our file storage as part of the same deletion. Backups, where they exist, are purged on the provider's normal rotation schedule, so a deleted file may remain in a backup until that rotation completes. Copies other people saved or shared outside Rifav are outside our control.</p>
      </Section>
      <Section heading="6. Your rights and controls">
        <p>You can edit your profile at any time, switch to a private account, block or mute anyone, mute words, pause notifications with Quiet Hours, hide counts with Focus Mode, download a copy of your data from Settings, and delete your account from Settings. Depending on where you live, you may also have legal rights to access, correct, export or erase your personal data — the in-app tools cover all of these.</p>
      </Section>
      <Section heading="7. Children">
        <p>Rifav is not intended for children under 13 (or the minimum age in your country, if higher). Accounts found to belong to underage users will be removed.</p>
      </Section>
      <Section heading="8. Service providers">
        <p>Rifav runs on <strong>Supabase</strong> (database, authentication and file storage) and <strong>Vercel</strong> (app hosting). Account emails such as confirmation and password-reset messages are delivered by <strong>Brevo</strong>, which receives your email address for that purpose.</p>
        <p><strong>Google sign-in:</strong> if you sign in with Google, Google shares your name, email address and profile picture with us to create and secure your account, under Google's own privacy policy.</p>
        <p><strong>Milr AI providers:</strong> when you chat with Milr, the text you send (and any image you attach, or the text of anything you dictate by voice) is sent to third-party AI providers — <strong>Google Gemini, Groq, OpenRouter and Pollinations</strong> — which generate Milr's reply under their own privacy policies. Web-search questions may also be sent to search providers, and text Milr speaks aloud is sent to a text-to-speech service. Please do not share passwords or other sensitive personal information with Milr.</p>
        <p><strong>Calls:</strong> voice and video calls connect directly between participants' devices and are encrypted in transit; call audio and video are never recorded or stored by Rifav. To set up a call, your device contacts Google STUN servers, and if a direct connection is not possible the encrypted call is relayed through a TURN server operated by Metered (Open Relay). These servers necessarily see the IP addresses of the devices on the call.</p>
        <p>These providers process data only to provide their services to us. We never sell personal data.</p>
      </Section>
      <Section heading="9. Changes to this policy">
        <p>If we make material changes, we will announce them in the app before they take effect. Continuing to use Rifav after a change means you accept the updated policy.</p>
      </Section>
      <Section heading="10. Delete your account and data">
        <p>You can delete your account and all of your data at any time inside the app: <strong>Settings → Account → Delete my account</strong>. Deletion is permanent and removes your profile, posts, comments, messages, stories, follows, notifications and push subscriptions.</p>
        <p>If you cannot access the app, email <a className="text-brand-violet hover:underline" href="mailto:rifathosen24x@gmail.com">rifathosen24x@gmail.com</a> from the email address on your account with the subject "Delete my Rifav account", and we will delete your account and data. See also our <Link to="/delete-account" className="text-brand-violet hover:underline">account deletion page</Link>.</p>
      </Section>
      <Section heading="11. Contact">
        <p>Rifav is operated by Rifat Hosen, Bangladesh. For privacy questions, data requests or account deletion, contact <a className="text-brand-violet hover:underline" href="mailto:rifathosen24x@gmail.com">rifathosen24x@gmail.com</a>.</p>
      </Section>
    </LegalShell>
  )
}

export function TermsOfService() {
  return (
    <LegalShell
      title="Terms of Service"
      intro="These terms are the agreement between you and Rifav. By creating an account or using Rifav, you agree to them and to our Community Guidelines."
    >
      <Section heading="1. Your account">
        <p>You must be at least 13 years old (or the minimum age in your country, if higher). You are responsible for your account, for keeping your password secure, and for everything posted from your account. Choose a username that does not impersonate someone else or infringe a trademark.</p>
      </Section>
      <Section heading="2. Your content">
        <p>You own the content you post. By posting it on Rifav, you grant us a non-exclusive, worldwide, royalty-free licence to store, display and distribute it within Rifav — only as needed to operate the service and only to the audience you selected. You can delete your content at any time, which ends the licence for future display. You are responsible for having the rights to everything you post.</p>
      </Section>
      <Section heading="2a. Music and uploaded audio">
        <p>Rifav's built-in music library is original, royalty-free music made for Rifav. Songs in the Community library and "Original audio" are uploaded by users. Only upload music or audio you created yourself or have permission to share, and always credit the real artist. Uploading someone else's song without permission breaks these terms: we may remove the song everywhere it is used, and repeat infringers lose their accounts. Anyone can report a song in the app (tap the song, then Report), and rights holders can request removal on our <Link to="/copyright" className="text-brand-violet hover:underline">Copyright page</Link>.</p>
      </Section>
      <Section heading="3. Acceptable use">
        <p>You agree not to: break the law; harass, threaten or impersonate others; post content described in our Community Guidelines as disallowed; spam, scam or phish; upload malware; scrape or bulk-collect data; interfere with the service or its security; or create accounts to evade a ban. Automated access is allowed only where we expressly permit it.</p>
      </Section>
      <Section heading="4. Moderation">
        <p>We may remove content, limit visibility, or suspend or terminate accounts that violate these terms or the Community Guidelines, with or without notice depending on severity. Group owners and moderators may also moderate their own groups. You can report content in the app; administrators review reports and act on them.</p>
      </Section>
      <Section heading="5. The service">
        <p>Rifav is provided free of charge and "as is". Features may change, and the service may be interrupted or discontinued. We work to keep Rifav reliable and secure, but we do not guarantee uninterrupted or error-free operation, and we are not responsible for content posted by users.</p>
      </Section>
      <Section heading="6. Liability">
        <p>To the maximum extent permitted by law, Rifav and its operators are not liable for indirect or consequential damages arising from your use of the service. Nothing in these terms limits liability that cannot legally be limited.</p>
      </Section>
      <Section heading="7. Ending your use">
        <p>You may stop using Rifav and delete your account at any time from Settings. Sections of these terms that by their nature should survive (such as content licences for content already shared by others, and liability) will survive termination.</p>
      </Section>
      <Section heading="8. Changes">
        <p>We may update these terms; material changes will be announced in the app. If you continue using Rifav after a change takes effect, you accept the updated terms.</p>
      </Section>
    </LegalShell>
  )
}

export function CommunityGuidelines() {
  return (
    <LegalShell
      title="Community Guidelines"
      intro="Rifav is built to be a friendly place: share your vibe, be kind, and look out for each other. These guidelines explain what is welcome, what is not, and how enforcement works."
    >
      <Section heading="Be welcome here">
        <p>Share your moments, stories, voice and creativity. Celebrate others with likes, kind comments and encouragement. Use features like Focus Mode and Quiet Hours to keep your own experience healthy, and respect that others do the same.</p>
      </Section>
      <Section heading="Not allowed">
        <p><strong>Harassment and hate:</strong> bullying, threats, slurs, or attacks based on race, ethnicity, religion, gender, sexual orientation, disability or other protected characteristics.</p>
        <p><strong>Violence and dangerous content:</strong> graphic violence, praise of violent acts, instructions for wrongdoing, or content that encourages self-harm. If you are struggling, please reach out to local support services — you matter.</p>
        <p><strong>Sexual content:</strong> pornography, sexual content involving minors (which is also reported to authorities), or non-consensual intimate imagery.</p>
        <p><strong>Spam and scams:</strong> repetitive promotional posts, fake engagement, phishing, fraud, or misleading financial schemes.</p>
        <p><strong>Impersonation and misinformation:</strong> pretending to be someone else, or knowingly spreading false claims that could cause real-world harm.</p>
        <p><strong>Privacy violations:</strong> posting someone else's private information (addresses, phone numbers, private messages) without consent.</p>
        <p><strong>Illegal activity and copyright:</strong> content that breaks the law or infringes someone else's intellectual property.</p>
      </Section>
      <Section heading="Groups and confessions">
        <p>Group owners and moderators set additional rules for their spaces and may approve posts, remove members or ban repeat offenders. Anonymous Confessions hide your name from members, not from moderators — the same rules apply.</p>
      </Section>
      <Section heading="How enforcement works">
        <p>Anyone can report a post, comment, profile, group or song (tap the song, then Report). Copyright reports are reviewed and infringing songs are removed everywhere they are used. Administrators review reports and may remove content, issue a warning, or suspend the account depending on severity and history. Repeat or severe violations lead to permanent removal. If you believe a decision was wrong, you may appeal by creating a new report explaining why, and a different review will be made where possible.</p>
      </Section>
      <Section heading="A note on kindness">
        <p>Behind every profile is a person. Disagree with ideas, not people; assume good faith; and remember that a kind comment can make someone's whole day. That's the vibe Rifav is here for.</p>
      </Section>
    </LegalShell>
  )
}


/** Public account-deletion page — Google Play requires a web URL where
 *  users can request account/data deletion without the app installed. */
export function DeleteAccountPage() {
  return (
    <LegalShell
      title="Delete your Rifav account"
      intro="You can permanently delete your Rifav account and all of your data at any time. Deletion cannot be undone."
    >
      <Section heading="Option 1 — Delete inside the app (fastest)">
        <p>Open Rifav, log in, and go to <strong>Settings → Account → Delete my account</strong>, then confirm. Your account is deleted immediately.</p>
        <p><Link to="/login" className="text-brand-violet hover:underline">Log in to Rifav</Link></p>
      </Section>
      <Section heading="Option 2 — Request deletion by email">
        <p>
          If you cannot access the app, email{' '}
          <a className="text-brand-violet hover:underline" href="mailto:rifathosen24x@gmail.com?subject=Delete%20my%20Rifav%20account">rifathosen24x@gmail.com</a>{' '}
          from the email address registered on your account, with the subject "Delete my Rifav account" and your
          username. We will verify the request and delete your account and data, normally within 7 days, and
          confirm by reply email.
        </p>
      </Section>
      <Section heading="What gets deleted">
        <p>Deleting your account permanently removes: your profile and login, posts, photos, videos and voice posts, comments, likes and reactions, stories (Vibes) and highlights, messages you sent, follows and follow requests, group memberships, bookmarks, notifications, reports you filed, call history, and push-notification subscriptions. The files you uploaded — photos, videos, voice recordings and songs — are deleted from our file storage as part of the same deletion.</p>
        <p>Content other people created (for example their comments on your posts) is removed with your posts. Backups, where they exist, are purged on the provider's normal rotation schedule, so deleted data may remain in a backup until that rotation completes; copies other people saved or shared outside Rifav are outside our control. We keep no other copy of your personal data after deletion, except where the law requires it.</p>
      </Section>
      <Section heading="Before you delete">
        <p>If you want a copy of your data first, use <strong>Settings → Account → Download my data</strong> in the app before deleting.</p>
      </Section>
    </LegalShell>
  )
}

/** Copyright / takedown contact — Play UGC + copyright policy. */
export function CopyrightPage() {
  return (
    <LegalShell
      title="Copyright & takedown"
      intro="Rifav respects creators' rights. The built-in music library is original and royalty-free. Community songs and Original audio are uploaded by users, who must own or have permission for what they upload and credit the real artist."
    >
      <Section heading="Report a song in the app (fastest)">
        <p>Tap the song on any post, story or Reel to open its audio page, then tap <strong>Report</strong> and choose "Copyright / music rights". Moderators review reports and remove infringing songs everywhere they are used.</p>
      </Section>
      <Section heading="Rights holders: request a takedown by email">
        <p>Email <a className="text-brand-violet hover:underline" href="mailto:rifathosen24x@gmail.com?subject=Rifav%20copyright%20takedown%20request">rifathosen24x@gmail.com</a> with the subject "Rifav copyright takedown request" and include:</p>
        <p>1. Your name and contact email. 2. The work you own (song title and artist). 3. A link to the Rifav post/song, or the song title and the username who uploaded it. 4. A statement that you own the rights or act for the owner, and that the use is not authorised. 5. Your electronic signature (typing your full name is enough).</p>
        <p>We normally review and act within 7 days, remove infringing audio everywhere it is used, and tell the uploader. Repeat infringers lose their accounts.</p>
      </Section>
      <Section heading="If your song was removed by mistake">
        <p>Reply to the removal notice or email the same address explaining your rights (for example, it is your own recording). We will re-review and restore it if the claim was wrong.</p>
      </Section>
    </LegalShell>
  )
}
