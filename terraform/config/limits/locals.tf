# Rate limits, in one place (E06, FR-11, NFR-21, D-148). Like every module in
# config/, this creates nothing — it returns numbers, and `live/` reads them
# instead of typing a literal into services.tf, edge.tf and websocket.tf.
#
# Two layers, and the difference between them is who is counted:
#
#   edge  API Gateway throttling. A token bucket per ROUTE for ALL callers
#         together: it protects Lambda concurrency and the bill from a flood,
#         not one user from another. API Gateway cannot count per user (that
#         needs a WAF rate rule, ~$8-10/month, deferred — D-45).
#   app   per-user fixed windows, counted in each service's own Postgres
#         (`<schema>.rate_counters`). This is the layer that answers one
#         spammer with 429 + Retry-After while everyone else carries on.
#
# Generous on purpose. A person sends well under one message a second; the
# defaults are several times what the QA suite and the Playwright specs do, so
# a limit is only ever met by a script or a flood. To tighten one, change the
# number here, `terraform apply`, and redeploy the function that reads it
# (RATE_LIMITS is an environment variable, so it arrives with the next deploy).
locals {
  edge = {
    # Every route that has no entry below. Aggregate requests per second across
    # all callers, and the burst the bucket holds.
    default = { rate = 100, burst = 200 }

    # The routes that cost something or reach another person. The key is the
    # exact API Gateway route key, so it must also exist as a route (services.tf
    # declares each one; `modules/http-api` refuses a key that is not routed).
    routes = {
      "POST /api/v1/conversations/{id}/messages"          = { rate = 20, burst = 40 }
      "POST /api/v1/conversations"                        = { rate = 2, burst = 5 }
      "POST /api/v1/friend-requests"                      = { rate = 3, burst = 6 }
      "POST /api/v1/contacts"                             = { rate = 3, burst = 6 }
      "POST /api/v1/me/avatar/upload-url"                 = { rate = 5, burst = 10 }
      "POST /api/v1/me/cover/upload-url"                  = { rate = 5, burst = 10 }
      "POST /api/v1/conversations/{id}/avatar/upload-url" = { rate = 5, burst = 10 }
      "POST /api/v1/conversations/{id}/media/upload-url"  = { rate = 10, burst = 20 }
      # FR-14, D-153 — a TURN credential mint reaches a vendor; a call log writes a message.
      "GET /api/v1/calls/ice-servers" = { rate = 5, burst = 10 }
      "POST /api/v1/calls/log"        = { rate = 5, burst = 10 }
      # FR-5.16, D-178 — each uncached preview is an outbound fetch of up to 3 s and 512 KB from
      # the chat function. Aggregate for all callers; the per-user limit is "chat.linkPreview".
      "POST /api/v1/link-preview" = { rate = 10, burst = 20 }
      # FR-3.10, D-181 — each refresh reads two in-memory caches and, on a miss, the connections table;
      # every open friends screen asks once a minute. Aggregate for all callers; the per-user limit is
      # "chat.presenceFriends".
      "GET /api/v1/presence/friends" = { rate = 50, burst = 100 }
      # FR-8.5, D-189 — the app registers its FCM token on every launch and token refresh: one small
      # upsert. Aggregate for all callers; the per-user bound is the 10-device cap, not a counter.
      "POST /api/v1/devices" = { rate = 5, burst = 10 }
      # FR-8.7, D-193 — a save of the notification switches: one small upsert per tap on a Settings
      # toggle. Aggregate for all callers; no per-user counter, so no RATE_LIMITS in the function's
      # environment (the 4 KB budget stays untouched).
      "PUT /api/v1/notification-preferences" = { rate = 10, burst = 20 }
    }

    # The chat WebSocket API's stage: every frame a client sends lands on
    # $default, so one number covers typing and heartbeats. The web client sends
    # a typing frame per 3 s and a heartbeat per minute.
    websocket = { rate = 50, burst = 100 }
  }

  # Per-user rules, by name. The keys are what each service's `rate-rules.ts`
  # asks for; this map is handed to the function as RATE_LIMITS and overrides the
  # defaults compiled into it. `limit` actions per `windowSec` seconds, per user.
  # A rule left out here keeps the service's own default.
  app = {
    "chat.send"        = { limit = 300, windowSec = 60 }
    "chat.react"       = { limit = 300, windowSec = 60 }
    "chat.createGroup" = { limit = 60, windowSec = 3600 }
    "chat.search"      = { limit = 120, windowSec = 60 }
    # FR-5.17, D-179 — a vote or a poll close.
    "chat.vote" = { limit = 120, windowSec = 60 }
    # FR-5.16, D-178 — a link preview that costs a fetch (a cache hit is not counted).
    "chat.linkPreview" = { limit = 60, windowSec = 60 }
    # FR-2.8, FR-2.11 - pin, mute, archive, mark-unread; one tap each.
    "chat.preference" = { limit = 120, windowSec = 60 }
    "chat.wsFrame"    = { limit = 30, windowSec = 10 }
    # FR-3.7, D-165 — delivery acknowledgements; the client batches them, so this meets only a script.
    "chat.deliver" = { limit = 1200, windowSec = 60 }
    # FR-14, D-153 — 1-1 calls. callFrame/callInvite are counted in-process on the
    # socket (one call is ~20-40 ICE candidates a side); callLog and
    # callIceServers are per-user counters in chat's Postgres.
    "chat.callFrame"         = { limit = 150, windowSec = 10 }
    "chat.callInvite"        = { limit = 6, windowSec = 60 }
    "chat.callLog"           = { limit = 120, windowSec = 3600 }
    "chat.callIceServers"    = { limit = 120, windowSec = 3600 }
    "identity.friendRequest" = { limit = 60, windowSec = 3600 }
    "identity.search"        = { limit = 120, windowSec = 60 }
    # D-160 — "people you may know" (friends of friends).
    "identity.suggestions" = { limit = 30, windowSec = 60 }
    # D-154 — an admin granting or revoking admin access.
    "identity.adminChange" = { limit = 30, windowSec = 3600 }
    # D-167 — a presigned upload for a profile cover.
    "identity.coverUpload" = { limit = 20, windowSec = 3600 }
    # D-175 — the friend QR: regenerating it, and resolving a scanned token (every attempt counts).
    "identity.qrRotate"  = { limit = 10, windowSec = 3600 }
    "identity.qrResolve" = { limit = 60, windowSec = 60 }
    # D-176 — group invite links: an owner creating, regenerating or revoking one; anyone joining by one
    # (every attempt counts, hit or miss — the brake on guessing).
    "chat.inviteManage" = { limit = 30, windowSec = 3600 }
    "chat.inviteJoin"   = { limit = 30, windowSec = 3600 }
    # FR-3.10, D-181 — GET /presence/friends: one pull a minute per open friends screen, plus one per reconnect.
    "chat.presenceFriends" = { limit = 120, windowSec = 60 }
  }
}
