# Web session hardening: PKCE and Content-Security-Policy

Origin: BUG-002. The session sits in `localStorage` in plain text (supabase-js `persistSession`),
so anything that can run script on the page can read it, and there is no CSP to stop an injected
script. Two code-side mitigations were considered. **Neither is applied yet**, and the reasons are
below so the next person does not redo the analysis.

## 1. `flowType: 'pkce'` in the web and admin clients: not applied

What it changes: OAuth and email links return `?code=` (exchanged with a stored verifier) instead of
tokens in the URL fragment. It does **not** move the session out of `localStorage`, so on its own it
does not close BUG-002.

Why it was left out (one line to add later: `flowType: 'pkce'` in `clients/web/src/modules/auth/services/supabaseClient.ts`
and `clients/admin/src/modules/auth/services/authSession.ts`):

- **Google cannot be proven here.** The Google provider is off locally and the unit tests mock
  supabase-js, so a green test would say nothing about the return from Google on dev, which is the
  one path D-155 depends on (Google session, `amr` check, discard, emailed code).
- **Password reset and sign-up confirmation become same-browser only.** With PKCE the link carries a
  code that needs the verifier stored in the browser that asked for it. Opening the reset email on a
  phone while the request came from a laptop ends in "code verifier not found" instead of a working
  reset. The emailed 6-digit code (`verifyOtp`) is unaffected.
- The benefit is small next to that, and the change lands near a demo.

To adopt it: enable on **dev first**, then check by hand (a) Google to the code step to signed in,
(b) email code, (c) password sign-in, (d) a password reset opened in the same browser, (e) the
admin app's Google and code paths. Revert is the one line.

## 2. Content-Security-Policy on the CloudFront response headers policy: not applied

It is not a small change, because a policy that misses one origin breaks the live app silently.
The inventory it would have to cover:

| Directive | Needs |
|---|---|
| `script-src` | `'self'` **plus a `'sha256-…'` for the inline theme script in `clients/web/index.html`** (without the hash the theme flashes and `data-theme` is never set). No `'unsafe-inline'`. Admin: check its `index.html` the same way |
| `connect-src` | `'self'`, the Supabase URL (`https://<ref>.supabase.co`), the WebSocket API (`wss://<id>.execute-api.<region>.amazonaws.com`), and the API origin if different from the site |
| `img-src` | `'self'`, `data:`, `blob:`, the media CloudFront domain (signed URLs), Google profile pictures (`lh3.googleusercontent.com`) if Google avatars are used |
| `media-src` | `'self'`, `blob:`, the media CloudFront domain |
| `style-src` | `'self'` and `'unsafe-inline'` while components set inline `style` attributes |
| `font-src`, `frame-ancestors`, `base-uri`, `form-action`, `object-src` | `'self'`; `frame-ancestors 'none'`; `base-uri 'self'`; `form-action 'self'`; `object-src 'none'` |
| Native (Tauri / Capacitor) | not served by CloudFront, so unaffected, but `ottchat://` and `tauri://` must not be assumed covered |

Rollout, when it is done: add `aws_cloudfront_response_headers_policy` to
`terraform/modules/frontend/main.tf`, attached to the default behaviour, **starting as
`Content-Security-Policy-Report-Only`** (blocks nothing), watch the browser console on dev across
sign-in, chat, media upload and download, a call, and the admin app, then switch to enforcing.
Do not `terraform apply` it without that pass. The same policy can carry the cheap headers that
need no inventory: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, and `frame-ancestors`.

## What actually closes BUG-002 today

Process, not code: revoke the leaked session (Supabase > Authentication > Users > Sign out user),
and keep credentials out of evidence (`docs/qa/evidence-redaction.md`). The residual risk (script
injection reading `localStorage`) is the one D-97 already names; a CSP is the mitigation once the
inventory above is verified on dev.
