# Every Lambda behind the HTTP API, declared as data rather than as three
# near-identical module blocks.
#
# What differs between them is two things: what they are called, and which
# paths they own. Everything else — the API to attach to, the origin-verify
# header, the Supabase connection — is the same for all of them and was being
# written out once per service, which is three chances for one to drift.
#
# `route_keys` are the service's top-level nouns, never its individual routes:
# the route table in its own `routes.ts` is the one definition of what it
# serves. Adding a route under a noun listed here needs no Terraform change;
# adding a noun does, and that is a boundary change worth seeing in a diff.
locals {
  services = {
    # FR-1 — profile, search, contacts.
    identity = {
      route_keys = [
        "ANY /api/v1/me",
        # R11 B4 (D-122): `POST /me/avatar/upload-url`. `ANY /me` matches only
        # the bare path, so anything under it needs its own proxy route.
        "ANY /api/v1/me/{proxy+}",
        "ANY /api/v1/users",
        "ANY /api/v1/contacts",
        "ANY /api/v1/contacts/{proxy+}",
        # release #11 B2 — other people (D-120): a profile, friend requests, blocks.
        "ANY /api/v1/users/{proxy+}",
        # release #13 (D-125): `GET /admin/me`, the admin app's "am I an admin" check.
        # Also carries `/admin/users/*` (D-126) and `/admin/admins[/{userId}]` (D-154):
        # `{proxy+}` matches one or more segments, so no route key of its own is needed.
        "ANY /api/v1/admin/{proxy+}",
        "ANY /api/v1/friend-requests",
        "ANY /api/v1/friend-requests/{proxy+}",
        "ANY /api/v1/friends/{proxy+}",
        "ANY /api/v1/blocks",
        "ANY /api/v1/blocks/{proxy+}",
        # D-160 — `GET /people/suggestions` ("people you may know"). A noun of its own:
        # `/users/{proxy+}` is a person by id, this is a list of strangers.
        "ANY /api/v1/people/{proxy+}",
        # E06 (D-148) — the exception to "nouns, never routes". API Gateway
        # throttles per route key, and these four are the identity routes that
        # reach another person or presign an upload; an `ANY` route cannot be
        # throttled harder for one method. The more specific key wins over the
        # `ANY` ones above and targets the same function, so the router in
        # `routes.ts` still decides what the request means. The limit for each is
        # in config/limits (`edge.routes`), which must name only keys listed here.
        "POST /api/v1/friend-requests",
        "POST /api/v1/contacts",
        "POST /api/v1/me/avatar/upload-url",
        # D-167: the profile cover's presign, throttled like the avatar's.
        "POST /api/v1/me/cover/upload-url",
      ]
      needs_supabase        = true
      realtime              = false
      publishes_events      = false
      accepts_service_calls = false
      needs_media           = false
      reads_ai_ssm          = false
      calls_ai              = false
      # E06 (D-148): reads RATE_LIMITS (config/limits) for its per-user rules.
      rate_limited = true
      # D-165: wakes identity's outbox relay after a write (outbox.tf), so a block
      # does not wait for the one-minute schedule.
      wakes_outbox_relay = true
    }

    # FR-2, FR-3, FR-4 — conversations, groups, membership, history.
    chat = {
      route_keys = [
        "ANY /api/v1/conversations",
        "ANY /api/v1/conversations/{proxy+}",
        # R7 T5 — presence by pull (FR-3.4, D-10). A noun of its own, and this
        # diff is the point of the rule above: presence is a property of a
        # *person*, but the data is `lastHeartbeat` on the connections table
        # chat-ws owns, so chat serves it. `/users` belongs to identity, which
        # is why the first attempt at this route answered 404 — the route table
        # said one thing and the boundary said another.
        "ANY /api/v1/presence/{proxy+}",
        # FR-9.3, D-19 — delta sync spans every conversation the caller is in,
        # so it is a noun of its own rather than a path under /conversations.
        "ANY /api/v1/sync",
        # D-126 — the admin moderation log. The exact route wins over identity's
        # `/admin/{proxy+}`, so this one path is chat's while the rest of
        # `/admin/*` stays identity's.
        "ANY /api/v1/admin/moderation",
        # FR-7.3, D-152 — an admin reviews one retraction. Same reason as above: the
        # exact route outranks identity's `/admin/{proxy+}`.
        "ANY /api/v1/admin/moderation/{messageId}/review",
        # FR-7.1, D-187 — the editable banned-term list: list and add, rename and remove one. Exact
        # routes again, so they outrank identity's `/admin/{proxy+}`. Written, not applied.
        "ANY /api/v1/admin/moderation/terms",
        "ANY /api/v1/admin/moderation/terms/{id}",
        # FR-10.2, FR-10.3, FR-10.4, D-143, D-156 — user-facing translate/summarize/ask endpoints;
        # exact routes override ai service's `/ai/{proxy+}` so chat enforces membership
        # and `joined_at_seq` before delegating generation to ai.
        "ANY /api/v1/ai/translate",
        "ANY /api/v1/ai/summarize",
        "ANY /api/v1/ai/ask",
        # E06 (D-148) — per-route throttles need per-route keys; see identity's
        # note above. Send a message, create a group (or open a direct chat), and
        # the three upload-URL routes. Same function, same router.
        "POST /api/v1/conversations",
        "POST /api/v1/conversations/{id}/messages",
        "POST /api/v1/conversations/{id}/media/upload-url",
        "POST /api/v1/conversations/{id}/avatar/upload-url",
        # FR-14, D-153 — 1-1 calls: ICE servers and the call log. A noun of its own
        # (`/calls`), like presence and sync: a call is not under one conversation's path.
        "ANY /api/v1/calls/{proxy+}",
        # E06 (D-148) — per-route throttles need per-route keys (see identity's note above):
        # minting a TURN credential reaches a vendor, and the call log writes a message.
        "GET /api/v1/calls/ice-servers",
        "POST /api/v1/calls/log",
        # FR-5.16, D-178 — link preview: an outbound fetch of up to 3 s inside this same function
        # (no VPC, no new resource), so it is throttled on its own key. A noun of its own: a
        # preview is not under one conversation's path. The routes under `/conversations/{proxy+}`
        # already carry polls (FR-5.17), so polls need no key here.
        "ANY /api/v1/link-preview",
        "POST /api/v1/link-preview",
        # FR-3.10, D-181 — friends online. `ANY /presence/{proxy+}` already routes it to chat; this
        # key exists only so API Gateway can throttle it on its own (config/limits `edge.routes`),
        # the same reason as the keys above.
        "GET /api/v1/presence/friends",
      ]
      needs_supabase = true
      # chat announces a new message to whoever is connected (T3's fan-out), so
      # it alone reaches the connections table and the socket.
      realtime = true
      # R5: chat is the event bus's only publisher (docs/plan/release-5-events.md)
      # — notification, analytics and moderation subscribe to the topic
      # (event-bus.tf) rather than chat calling any of them directly.
      publishes_events = true
      # #32 / D-115: chat is the only service another service calls, because it
      # owns the only table another service needs written (FR-7.2, moderation
      # retracting a violating message). Opt-in per service rather than handed
      # to all of them: a function that never expects a service caller should
      # not hold the secret that would let it accept one.
      accepts_service_calls = true
      # Release #6, T4 (this ticket): chat's adapter presigns uploads and
      # signs viewing URLs (T2), so it alone gets the media bucket, the
      # CloudFront domain and the signing key. `local.media_lambda_environment`
      # is declared in media.tf, this ticket's own file.
      needs_media  = true
      reads_ai_ssm = false
      calls_ai     = true
      # D-145: wakes chat's outbox relay after a conversation change (outbox.tf).
      # Opt-in like the flags above; only the HTTP function runs those commands.
      wakes_outbox_relay = true
      # E06 (D-148): reads RATE_LIMITS (config/limits) for its per-user rules.
      rate_limited = true
      # FR-14.3, D-153: `GET /calls/ice-servers` is the one function that may mint a TURN credential.
      serves_calls = true
      # 512 MB: the send-message path (insert, outbox, fan-out trigger) is the
      # hot one. More memory is more CPU, which shortens the cold start too.
      memory_size = 512
      timeout     = 25
    }

    # FR-6 — activity statistics. Second entrypoint on the same service tree as
    # the SQS consumer (event-bus.tf) that has fed analytics.* since release #5;
    # this is the read side, exactly as chat has http and ws (R8 T5, ticket 62,
    # docs/plan/release-8-statistics.md §1 — deliberately not a second service).
    analytics = {
      route_keys = [
        "ANY /api/v1/analytics/{proxy+}",
      ]
      needs_supabase        = true
      realtime              = false
      publishes_events      = false
      accepts_service_calls = false
      needs_media           = false
      reads_ai_ssm          = false
      calls_ai              = false
    }

    # FR-8.5, D-189 — phone notifications: `POST /devices` and `DELETE /devices/{token}`, the Android
    # app registering and retiring its FCM token (and, D-193, `GET/PUT /notification-preferences`). The HTTP side of the service whose SQS consumer is
    # declared in event-bus.tf, exactly as analytics and chat have both. Its own database since D-184:
    # `service_database_environment` below hands it the Neon URL; `needs_supabase` stays for the JWT
    # settings it verifies tokens with. A noun of its own: a device is not under any other noun.
    # Written, not applied (D-70).
    notification = {
      route_keys = [
        "ANY /api/v1/devices",
        "ANY /api/v1/devices/{proxy+}",
        # FR-8.7, D-193 — `GET/PUT /notification-preferences`: what the person wants a phone
        # notification for. Same function, same Neon database; a noun of its own.
        "ANY /api/v1/notification-preferences",
        # E06 (D-148) — the one per-route throttle, so registering is bounded for all callers together
        # (config/limits `edge.routes`). The per-user bound is the cap of 10 live devices, which
        # makes a registration storm an upsert and not a table; there is no per-user counter, so no
        # RATE_LIMITS in this function's environment (the 4 KB budget stays untouched).
        "POST /api/v1/devices",
        "PUT /api/v1/notification-preferences",
      ]
      needs_supabase        = true
      realtime              = false
      publishes_events      = false
      accepts_service_calls = false
      needs_media           = false
      reads_ai_ssm          = false
      calls_ai              = false
    }

    # D-142, FR-10 — AI gateway: status, consent, and internal generate/moderate endpoints.
    # Its own database since D-184: the `lookup(local.service_database_environment, each.key)`
    # below hands it the Neon URL; `needs_supabase` stays for the JWT settings it verifies tokens with.
    ai = {
      route_keys = [
        "ANY /api/v1/ai/{proxy+}",
      ]
      needs_supabase        = true
      realtime              = false
      publishes_events      = false
      accepts_service_calls = true
      needs_media           = false
      reads_ai_ssm          = true
      calls_ai              = false
      memory_size           = 256
      timeout               = 20
    }
  }

  # Active AI gateway provider (`openai` | `google`, D-142). Switch to `"google"` when using Gemini SSM key.
  ai_provider = "google"

  # Which model each kind of AI call uses. Each value is a key in
  # services/ai/internal/domain/catalog.ts, of the active provider and the
  # right capability — the catalog holds the price the cost guardrails reserve
  # and settle, so a model must be added there (with its price) before it can
  # be named here. "" keeps the provider's default. A bad value fails the
  # function's cold start, and deploy-service.sh rolls the alias back.
  #
  # Like any env change, this reaches the running function only after
  # `terraform apply` AND `make deploy-service SERVICE=ai` (deploying skill).
  ai_models = {
    text       = "gemini-3.5-flash-lite"            # translate, summarize, smart reply
    moderation = "gemini-3.5-flash-lite-moderation" # same model, priced free (rule 20)
    embedding  = "gemini-embedding-001"
  }

  # Every service is told how to prove a request came through CloudFront (D-99);
  # only the ones that talk to Postgres are handed a connection string, so an
  # unrelated function cannot leak one it never needed.
  edge_environment = {
    ORIGIN_VERIFY_HEADER_NAME  = local.origin_verify_header_name
    ORIGIN_VERIFY_HEADER_VALUE = random_password.origin_verify.result
  }
}

module "service" {
  source   = "../../modules/service"
  for_each = local.services

  name       = "${each.key}-${local.environment}"
  route_keys = each.value.route_keys

  http_api_id            = module.http_api.api_id
  http_api_execution_arn = module.http_api.execution_arn

  memory_size = try(each.value.memory_size, 128)
  timeout     = try(each.value.timeout, 10)

  # Only the service that declares it gets extra permissions, so identity
  # cannot reach DynamoDB, a socket or the event topic it has no business
  # touching. Today only chat sets either flag, so it is the only
  # key present in local.extra_policy_json (event-bus.tf) — a service that
  # sets neither gets null, same as before R5.
  extra_policy_json = lookup(local.extra_policy_json, each.key, null)

  environment = merge(
    local.edge_environment,
    each.value.needs_supabase ? local.supabase_environment : {},
    each.value.realtime ? local.realtime_environment : {},
    each.value.publishes_events ? local.events_environment : {},
    each.value.accepts_service_calls ? { SERVICE_TOKEN = aws_ssm_parameter.service_token.value } : {},
    each.value.reads_ai_ssm ? {
      OTT_ENV             = local.environment
      AI_PROVIDER         = local.ai_provider
      AI_TEXT_MODEL       = local.ai_models.text
      AI_MODERATION_MODEL = local.ai_models.moderation
      AI_EMBEDDING_MODEL  = local.ai_models.embedding
    } : {},
    each.value.calls_ai ? {
      AI_API_BASE_URL = "https://${module.frontend.distribution_domain_name}"
      SERVICE_TOKEN   = aws_ssm_parameter.service_token.value
    } : {},
    # Release #6, T4: local.media_lambda_environment is declared in media.tf.
    each.value.needs_media ? local.media_lambda_environment : {},
    # R11 B4: MEDIA_BUCKET + AVATAR_PUBLIC_BASE_URL for identity and chat (media.tf).
    lookup(local.avatar_lambda_environment, each.key, {}),
    lookup(local.service_database_environment, each.key, {}),
    try(each.value.wakes_outbox_relay, false) ? local.outbox_wake_environment[each.key] : {},
    # FR-14.3, D-153: TURN credentials for calls, from SSM via calls.tf. Empty unless
    # `local.calls_turn_provider` is set, which is a valid configuration (STUN only).
    try(each.value.serves_calls, false) ? local.calls_lambda_environment : {},
    # E06 (D-148): the per-user rules, from config/limits. Overrides the defaults
    # compiled into the function (`rate-rules.ts`); reaches it on its next deploy.
    # Only this service's rules: the environment is capped at 4 KB.
    try(each.value.rate_limited, false) ? { RATE_LIMITS = module.config_limits.app_json_by_service[each.key] } : {},
  )
}
