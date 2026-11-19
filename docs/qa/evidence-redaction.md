# QA evidence: what must be redacted

Origin: BUG-002. A DevTools screenshot attached as evidence for another bug showed the
`ott.auth.token` / `sb-*-auth-token` Local Storage value in full: access token, **refresh token**,
email and Google `sub`. The anon key is public (it is in the bundle), so a refresh token alone is
enough to mint access tokens until it is revoked.

## The rule

Evidence shows **keys, paths, status codes and structure**. Every **value** that is a credential
is covered before the file leaves your machine, and the original is never committed.

Redact (cover the whole value, not a part of it):

- Local Storage / Session Storage / IndexedDB values under `sb-*-auth-token`, `ott.auth.token`,
  `ott.admin.auth` and any key holding a session
- `access_token`, `refresh_token`, `provider_token`, anything beginning `eyJ` (a JWT)
- `Authorization` and `Cookie` headers; `apikey` is public but still not needed in evidence
- Emailed 6-digit codes, password fields, reset or confirmation links
- Google `sub`, other users' emails and phone numbers, presigned or CloudFront-signed URLs
  (the query string is the credential)

## How

1. Capture the screenshot, then **cover the Value column** with a solid box (not blur, not a
   highlight: blur can be reversed and highlights are not removal) before saving anywhere shared.
2. Name the committed file `docs/qa/evidence/<BUG-ID>-<what>-redacted.png`. A file without
   `-redacted` in its name is not committed.
3. Never paste the original into a chat, a ticket or a report draft. If an original has been
   shared, treat every token in it as leaked: **sign the user out everywhere**
   (Supabase > Authentication > Users > Sign out user), which revokes the refresh token, then
   replace the file.
4. Prefer evidence that has no secret to hide: show the key name and `expires_at`, not the value;
   quote the failing request's path and status, not its headers.

## Checklist before attaching

- [ ] No value in any storage, header or URL is readable
- [ ] File name ends `-redacted.png`
- [ ] The original is deleted from Downloads, the clipboard history and any draft
- [ ] If an unredacted copy ever left the machine, the user's sessions were revoked
