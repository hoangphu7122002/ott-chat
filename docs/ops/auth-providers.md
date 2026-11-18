# Auth providers: Google sign-in and the emailed code

What FR-1.2 needs from the environment, beyond the code. None of it is in `supabase/config.toml`
as enabled, because an enabled provider with unset variables stops `supabase start` for everyone.

## Google sign-in

Local stack:

1. In Google Cloud, create a project, set the OAuth consent screen (Internal is enough for a
   school account) and create an OAuth client of type **Web application**.
2. Authorised redirect URI: `http://127.0.0.1:54321/auth/v1/callback`.
3. Export `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` in the
   shell that runs `supabase start`. A non-interactive shell does not read `~/.zshrc`.
4. Set `enabled = true` under `[auth.external.google]` in `supabase/config.toml` **locally** and do
   not commit it. Restart with `supabase stop && supabase start` (never `--no-backup`).
5. Start the web app with `VITE_GOOGLE_SIGN_IN=true`. Without it the "Continue with Google" button
   is hidden, because the provider is off by default.

Hosted project (a person with access to the Supabase dashboard must do this):

- Authentication > Providers > Google: enable, paste the client id and secret.
- Authentication > URL Configuration: add the deployed site URL and redirect URLs.
- The OAuth client needs the hosted callback `https://<project-ref>.supabase.co/auth/v1/callback`
  as an authorised redirect URI.
- The client secret belongs in SSM (AGENTS.md rule 3), never in the repo.

### The admin app (`clients/admin`, D-154)

The admin app signs in the same three ways as the web (password, Google, emailed code) against the
**same** Supabase project, from its own origin. Google needs nothing new in Google Cloud: its
redirect URI is Supabase's own callback, already listed above. What Supabase needs is the admin
origin in **Authentication > URL Configuration > Redirect URLs**, or Google returns to the Site URL
(the web app) and the admin never sees the session:

| Environment | Add to the Redirect URLs |
|---|---|
| Hosted dev | `https://admin.chat.phufamily.com/**` |
| Local (`make dev-admin`, port 5174) | `http://localhost:5174/**` and `http://127.0.0.1:5174/**` (`additional_redirect_urls` in `supabase/config.toml`, locally only) |

Build it with `VITE_GOOGLE_SIGN_IN=true` (`scripts/deploy-admin.sh` does). The emailed code is
requested with `shouldCreateUser: false`: the admin app never creates an account. **Google does:**
GoTrue creates an account for any Google user, as it does for the web, so a stranger who signs in
to the admin app with Google gets an ordinary account and the "not an admin" screen, which names
the email so they can ask an admin to grant it.

Avatars: Google's `picture` is deliberately not copied into `avatar_url` (D-122 / QA-2).

## The emailed code

`supabase/templates/magic_link.html` puts the 6-digit `{{ .Token }}` in the mail. The local stack
reads it from `[auth.email.template.magic_link]`; the hosted project does not. On the hosted
project, three settings must match the local stack, or the code sign-in breaks:

| Where (Authentication > …) | Setting | Value | If it is wrong |
|---|---|---|---|
| Emails > Templates > Magic link or OTP | Body | `supabase/templates/magic_link.html` | the email carries only a link |
| Emails > Templates > Magic link or OTP | Subject | `Your ott-chat sign-in code` | the mail is titled "Your sign-in link" while it holds a code |
| Sign In / Providers > Email | Email OTP length | `6` | the code has 8 digits; the app accepts 6 (`OTP_CODE_LENGTH`), so the 8-digit code is cut short and every sign-in fails |

The hosted project only lets you edit templates once custom SMTP is on (Emails > SMTP Settings), and
its default email rate limit is 2 per hour, which a single tester exhausts.

Local mail goes to Mailpit (`http://127.0.0.1:54324`), not a real inbox. To send real mail, enable
`[auth.email.smtp]` locally with credentials from the environment (`pass = "env(...)"`), and raise
`[auth.rate_limit] email_sent` above 2. Do not commit either change.

## Not yet verified

Real mail delivery, code expiry and hosted rate limits, and the hosted Google provider.
