> Archived guide. Start with the [consolidated overview](../README.md). Claims below reflect the original review and may describe older code.

# OTT Chat: a visual guide

Source reviewed: `77be9af`, 2026-09-27. Read this from top to bottom for a tour from the user's screen to the cloud infrastructure.

The diagrams describe the checked-out code and Terraform. They do not confirm the state of a running deployment. Open this file in a Markdown preview with Mermaid support to render the diagrams.

## 1. The project in one picture

OTT Chat is a messaging application. The browser displays conversations; the backend enforces who can access them; PostgreSQL stores their history; background consumers deliver updates and calculate statistics.

```mermaid
flowchart LR
    Person[User] --> UI[React web application]
    UI -->|Sign in| Auth[Supabase Auth]
    UI -->|Business requests| API[Backend HTTP APIs]
    API --> DB[(PostgreSQL: durable records)]
    API -->|Events| Workers[Background consumers]
    Workers -->|Live messages and reactions| Socket[WebSocket delivery]
    Socket --> UI
    Workers --> DB
    UI -->|Upload and view attachments| Files[S3 and CloudFront]
```

**Three ideas to remember:**

1. HTTP performs message writes and other business operations.
2. WebSockets deliver live updates; stored history is the recovery source.
3. Files travel directly to storage, while the backend controls upload/view permissions.

## 2. Technology stack: what each tool does

| Layer | Technologies in this repository | Purpose |
| --- | --- | --- |
| Browser UI | React 19, TypeScript, Tailwind CSS | Pages, components, styling |
| Navigation | TanStack Router | Chats, conversation, contacts, profile, statistics routes |
| Client state | React Context, Zustand, TanStack Query | Authentication lifecycle, chat collections, request-oriented state |
| HTTP client | Axios | Business API requests and authentication headers |
| Frontend build | Vite | Development server and production assets |
| Backend | Node.js 22, TypeScript | Use cases, validation, handlers |
| Backend boundaries | Ports and adapters, shared contract types | Separate business rules from storage and transport |
| SQL access | Drizzle ORM, postgres.js | Queries and database connections |
| Identity provider | Supabase Auth | Authenticate users and issue access tokens |
| Durable database | Supabase PostgreSQL | Profiles, contacts, conversations, messages, service records |
| Live connections | API Gateway WebSocket, DynamoDB | Open connections, connection lookup, heartbeat data |
| Background events | SNS, SQS, Lambda | Distribute and process chat events |
| Files and hosting | S3, CloudFront | Web assets, attachment upload, signed media viewing |
| Infrastructure | Terraform | Declare cloud resources and permissions |
| Builds and checks | pnpm, Make, esbuild, TypeScript, ESLint, Prettier | Workspace commands, bundles, static checks |
| Tests | Vitest, Playwright, dependency-cruiser | Unit/integration tests, browser checks, import boundaries |

Tauri desktop packaging is a documented direction, but a desktop app scaffold was not found in this checkout.

## 3. Development on your computer

The application runs as host processes. Docker runs supporting infrastructure. Local development does not emulate Lambda execution.

```mermaid
flowchart TB
    Browser[Browser]
    subgraph Host[Developer computer: host processes]
        Vite[Vite and React: port 5173]
        Express[Express API: port 3000]
        Identity[Identity handlers]
        Chat[Chat handlers]
        Vite -->|Proxy /api requests| Express
        Express --> Identity
        Express --> Chat
    end
    subgraph Docker[Docker dependencies]
        Auth[Local Supabase Auth: port 54321]
        PG[(Local PostgreSQL)]
        LS[LocalStack: port 4566]
        Resources[S3 bucket, DynamoDB table, SNS topic, SQS queues]
        LS --- Resources
    end
    Browser --> Vite
    Browser -->|Sign in| Auth
    Identity --> PG
    Chat --> PG
    Chat -.->|Configured adapters| LS
```

Sources: [dev server](../../../tools/dev-server/main.ts), [Vite proxy](../../../clients/web/vite.config.ts), [Docker Compose](../../../docker-compose.yml), [LocalStack setup](../../../scripts/localstack-init/01-resources.sh).

### Local development coverage

| Capability | Current local server wiring |
| --- | --- |
| Identity API | Mounted when dependencies load |
| Chat conversations and message storage | Mounted when dependencies load |
| Synchronous banned-term policy | Wired into chat |
| Attachment signing | Conditional on media environment configuration |
| Presence repository | Constructed; requires correct DynamoDB endpoint/environment |
| Analytics HTTP API | Not mounted |
| Reaction/read-state repositories | Not supplied to chat; dependent handlers return 501 |
| SNS event publisher | Not supplied to chat |
| WebSocket server | Not created by the local Express entrypoint |
| SQS consumer runners | Not started by the local Express entrypoint |

The LocalStack initialization script creates resources but does not connect SNS subscriptions or start consumers. Creating a queue alone does not run its business logic.

**Implication:** `make dev` supports part of the system. A working local page or frontend mock does not prove the full cloud message flow. The client has mock switches for development; mock behavior is separate from real API verification.

## 4. Cloud deployment

This is the development cloud topology declared under `terraform/live/dev`. Supabase is outside AWS. Connections between components below summarize their responsibilities; they are not a network security diagram.

```mermaid
flowchart TB
    User[Browser]
    subgraph AWS[AWS]
        CF[CloudFront: web and API entry]
        WebS3[(S3: web assets)]
        HTTP[API Gateway HTTP API]
        I[Identity HTTP Lambda]
        C[Chat HTTP Lambda]
        A[Analytics HTTP Lambda]
        WS[API Gateway WebSocket]
        WSL[Chat WS Lambda]
        DDB[(DynamoDB: connections)]
        SNS[SNS: chat events]
        Q[Four SQS queues with DLQs]
        R[Realtime Lambda]
        N[Notification Lambda]
        AC[Analytics consumer Lambda]
        M[Moderation Lambda]
        MediaS3[(S3: media)]
        MediaCF[CloudFront: signed media viewing]
        CF -->|Web assets| WebS3
        CF -->|/api/v1 routes| HTTP
        HTTP --> I
        HTTP --> C
        HTTP --> A
        WS -->|Connect, disconnect, heartbeat| WSL
        WSL --> DDB
        C --> SNS
        SNS --> Q
        Q --> R
        Q --> N
        Q --> AC
        Q --> M
        R -->|Read connections| DDB
        R -->|Post frames| WS
        M -->|Retraction request| CF
        MediaCF --> MediaS3
        C -->|Verify attachment metadata| MediaS3
    end
    subgraph Supabase[Hosted Supabase]
        Auth[Auth]
        DB[(PostgreSQL)]
    end
    User --> CF
    User <-->|Live connection| WS
    User -->|Sign in| Auth
    User -->|Signed upload| MediaS3
    User -->|Signed viewing URL| MediaCF
    I --> DB
    C --> DB
    A --> DB
    R --> DB
    N --> DB
    AC --> DB
    M -->|Processing records| DB
```

There are **six logical services and eight Lambda entrypoints** in this Terraform layout: identity HTTP, chat HTTP/WS, analytics HTTP/SQS, realtime SQS, notification SQS, moderation SQS. Media handling belongs to chat.

Supporting controls include IAM permissions, SSM-managed secrets, and logging. CloudFront adds an origin-verification header for the HTTP backend. WebSocket clients connect directly to API Gateway and authenticate when connecting.

Sources: [HTTP wiring](../../../terraform/live/dev/services.tf), [WebSocket wiring](../../../terraform/live/dev/websocket.tf), [event bus](../../../terraform/live/dev/event-bus.tf), [media](../../../terraform/live/dev/media.tf).

### Local versus cloud

| Concern | Your computer | Cloud configuration |
| --- | --- | --- |
| Serve React | Vite | S3 through CloudFront |
| Route business HTTP | Vite proxy and Express | CloudFront and API Gateway |
| Execute use cases | Host Node.js process | Node.js Lambda functions |
| Authentication/database | Local Supabase | Hosted Supabase |
| AWS data services | LocalStack subset | AWS S3, DynamoDB, SNS/SQS |
| Live WebSocket path | Missing from current dev-server wiring | API Gateway, chat WS, realtime consumer |
| Background processing | Missing runners in current dev-server wiring | SQS-triggered Lambdas |
| Infrastructure setup | Supabase CLI, Docker, shell script | Terraform |

## 5. User journey through the current UI

```mermaid
flowchart TD
    Start[Open application] --> Session{Valid session?}
    Session -->|No| Login[Sign in with email and password]
    Login --> Auth{Authentication succeeds?}
    Auth -->|No| Error[Display error and retry]
    Error --> Login
    Auth -->|Yes| Shell[Signed-in navigation]
    Session -->|Yes| Shell
    Shell --> Chats[Chats: /]
    Chats --> Select[Select an existing conversation]
    Select --> Conversation[Conversation: /c/conversationId]
    Conversation --> History[Read history / load older messages]
    Conversation --> Send[Send text or attachment]
    Conversation --> React[Add or remove reaction]
    Shell --> Contacts[Contacts: /contacts]
    Contacts --> Search[Search users and add/remove contacts]
    Shell --> Profile[Profile: /profile]
    Profile --> Edit[View and update profile]
    Shell --> Stats[Statistics: /statistics]
    Stats --> Charts[View activity charts]
    Shell --> Logout[Sign out]
    Logout --> Login
```

Source: [router](../../../clients/web/src/routes/router.tsx), [chat pages](../../../clients/web/src/modules/chat/pages), [contacts page](../../../clients/web/src/modules/contacts/pages/ContactsPage.tsx).

### API capabilities that do not yet have a matching screen

The backend supports creating conversations/groups, adding/removing members, transferring group ownership, and retracting messages. The inspected UI does not expose those complete workflows: the chat list selects existing conversations, and the contacts page adds/removes contacts without starting a chat.

The sign-in screen is present; a registration screen was not found. Typing is recorded as cut in the roadmap. Persisted notification processing exists, but a notification inbox screen was not found.

## 6. What happens when you send a text message?

```mermaid
sequenceDiagram
    participant S as Sender browser
    participant C as Chat HTTP
    participant DB as PostgreSQL
    participant Bus as SNS / SQS
    participant R as Realtime consumer
    participant B as Recipient browser
    S->>S: Create clientMsgId and show sending state
    S->>C: POST conversation message with access token
    C->>DB: Read conversation and current membership
    C->>C: Validate content and policy
    C->>DB: Insert or return existing message
    Note over DB: Assign seq; insert trigger updates summary
    DB-->>C: Stored message
    C->>Bus: Attempt MessageSent publication
    Bus-->>C: Publication result
    C-->>S: Stored message with seq
    S->>S: Merge acknowledgement; show sent
    Bus->>R: Deliver event asynchronously
    R->>DB: Read message and authorized recipients
    R->>R: Look up active connections in DynamoDB
    R-->>B: WebSocket message frame
    B->>B: Merge message and sort by seq
```

The sender response waits for the publish attempt, but does not wait for recipient fan-out. Consumer delivery may race with the sender response; the diagram does not promise that the sender receives its response first.

**Sent** means stored, not read by another person. The client sorts by `seq`, while `clientMsgId` identifies a retry. The [review findings](review-findings.md) explain why stable storage retries currently still produce duplicate logical events for analytics.

Source: [send use case](../../../services/chat/internal/application/send-message.ts), [realtime application](../../../services/realtime/internal/application), [client send hook](../../../clients/web/src/modules/chat/hooks/useSendMessage.ts).

## 7. Attachment upload and viewing

```mermaid
sequenceDiagram
    participant S as Sender browser
    participant C as Chat HTTP
    participant S3 as S3 media storage
    participant DB as PostgreSQL
    participant R as Recipient browser
    participant CDN as Media CloudFront
    S->>S: Validate selected file
    S->>C: Request upload URL for conversation
    C->>C: Check access and upload restrictions
    C-->>S: Presigned POST URL and fields
    S->>S3: Upload file bytes directly
    S3-->>S: Upload completed
    S->>C: Send message containing media key
    C->>S3: Verify object and metadata
    C->>DB: Store message and attachment reference
    C-->>S: Stored message
    Note over R: Receives message by socket or history
    R->>C: Request viewing URL for media key
    C->>DB: Check membership and accessible message
    C-->>R: Signed viewing URL
    R->>CDN: Fetch attachment
    CDN->>S3: Read object on cache miss
    CDN-->>R: File content
```

The database stores an object key and metadata. A viewing URL is issued when needed because it expires. File bytes bypass Lambda.

Source: [media handlers](../../../services/chat/internal/adapters/inbound/http/handlers/media.ts), [signer](../../../services/chat/internal/adapters/outbound/media/media-signer.ts), [client attachment flow](../../../clients/web/src/modules/chat/media/attachMedia.ts).

## 8. What background services do

```mermaid
flowchart LR
    Chat[Chat publishes events] --> Topic[SNS]
    Topic --> QR[Realtime queue]
    Topic --> QN[Notification queue]
    Topic --> QA[Analytics queue]
    Topic --> QM[Moderation queue]
    QR --> R[Deliver messages and reactions]
    QN --> N[Persist notification effects]
    QA --> A[Update activity aggregates]
    QM --> M[Check content and request retraction]
    A --> Stats[Analytics HTTP reads]
    Stats --> Page[Statistics page]
    Queues[Each consumer queue] -.->|Repeated failure| DLQ[Its dead-letter queue]
```

An event is a record of something that happened. SNS distributes it; SQS buffers work for a consumer. A dead-letter queue holds repeatedly failing deliveries for investigation. Consumers must tolerate redelivery.

The current event types are `MessageSent`, `ReactionAdded`, and `ReactionRemoved`. Consumers select relevant events. Analytics combines event claims and aggregate updates in one transaction. Moderation calls chat to change chat-owned records.

Statistics endpoints cover messages per day, daily active users, content kinds, reactions, top groups, and registrations per day. Registrations are read from identity data rather than a registration event.

Sources: [event contract](../../../services/chat/contract/events/chat-event.ts), [analytics routes](../../../services/analytics/internal/adapters/inbound/http/routes.ts), [analytics writer](../../../services/analytics/internal/adapters/outbound/store/analytics-writer.ts).

## 9. Business data relationships

This is a conceptual map, not a complete physical ERD. Arrows are logical references; the database does not enforce them as foreign keys.

```mermaid
flowchart LR
    U[User / profile] -->|Keeps directed list| Contact[Contact]
    Contact -->|Refers to another| U
    U -->|Participates through| Member[Membership]
    Member --> Conv[Conversation: direct or group]
    Conv -->|Contains| Msg[Message: ordered by seq]
    U -->|Sends| Msg
    U -->|Adds| Reaction[Reaction]
    Reaction --> Msg
    Msg -->|Optional object key| Media[Attachment in S3]
    Member --> Read[Joined boundary and delivery/read positions]
    U --> Conn[Transient WebSocket connections]
```

1. A contact is directed: adding someone does not add you to their contacts.
2. Membership determines access. A member's join sequence limits visible history.
3. Direct conversations have two participants; groups have an owner and members.
4. A reaction belongs to a message and a user. It is separate from the four message kinds: text, image, video, document.
5. Retraction keeps the message's identity and sequence while hiding its content.
6. Connection data is transient; message history is durable.

Sources: [glossary](../../../GLOSSARY.md), [data model](../../reference/data-model.md), [SQL migrations](../../../supabase/migrations).

## 10. How the code is organized

```mermaid
flowchart TB
    Entry[Entrypoint: assemble dependencies] --> In[Inbound adapter: parse request or event]
    In --> App[Application: execute use case]
    App --> Domain[Domain: business rules and values]
    App --> Port[Port: interface required by use case]
    Out[Outbound adapter: SQL or cloud implementation] -.->|Implements| Port
    Entry -->|Supplies implementation| Out
    Out --> External[Database or external service]
    Contract[Public contract types] --> In
    Contract --> Client[Client API adapter]
```

This diagram combines call flow with dependency assembly. The application knows the port interface; the entrypoint chooses its implementation. Tests can supply fakes without running AWS or PostgreSQL.

| If you want to change… | Start in… |
| --- | --- |
| Screen layout | `clients/web/src/modules/<feature>/pages` or `components` |
| Client interaction | Feature `hooks`, `model`, and `services` |
| API shape shared with the client | Owning service's `contract/api` |
| Business behavior | `services/<name>/internal/application` and `domain` |
| SQL or cloud integration | `internal/adapters/outbound` |
| HTTP/event parsing | `internal/adapters/inbound` |
| Dependency wiring | `internal/entrypoints` and the local dev server |
| Schema | New SQL file under `supabase/migrations` |
| Cloud resources | `terraform` |

## 11. Build, test, and release

```mermaid
flowchart LR
    Edit[Change source] --> Static[Types, lint, formatting, import rules]
    Static --> Unit[Unit tests]
    Unit --> Integration[Integration tests with local dependencies]
    Integration --> Browser[Separate browser checks]
    Browser --> Build[Build bundles]
    Build --> Backend[esbuild bundles for Lambda]
    Build --> Frontend[Vite assets for S3]
    Infra[Terraform infrastructure changes] --> Plan[Review plan and apply infrastructure]
    Plan --> Deploy[Deploy application artifacts]
    Backend --> Deploy
    Frontend --> Deploy
    Deploy --> Smoke[Cloud smoke checks and release evidence]
```

This is the intended verification/release path. `make ci-full` runs static, unit, and integration checks and resets the local database; browser checks and architecture-rule verification are separate commands. GitHub workflow files exist, but repository guidance reports Actions unavailable due to billing. A workflow file alone does not prove a successful pipeline run.

See [development guide](development.md) for commands and [workflow documentation](../../../.github/workflows/README.md) for deployment automation. This review did not deploy or run the test suites.

## 12. High-level assessment

| Area | Assessment from source |
| --- | --- |
| Architecture | Clear use-case/adapter separation and shared contracts |
| Product coverage | Broad backend functionality; several administration flows lack UI |
| Local development | Useful HTTP setup, with substantial gaps from cloud wiring |
| Data consistency | Message storage and summary use one transaction; asynchronous effects need stronger delivery guarantees |
| Client isolation | Cached chat data needs reset/cancellation across user sessions |
| Retractions | Storage updates exist; live/offline propagation is incomplete |
| Documentation | Older introductory material conflicts with current code |
| Verification | Tests and smoke scripts exist; no runtime results were established in this review |

**A useful mental model:** the browser asks the HTTP backend to make durable changes, then background consumers deliver the consequences. PostgreSQL remembers the conversation; WebSockets make it feel immediate.

For the prioritized fixes and reproduction scenarios, continue to [review findings](review-findings.md).
