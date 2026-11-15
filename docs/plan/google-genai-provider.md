# Kế hoạch tích hợp Google Generative AI (`@google/genai`) vào `services/ai`

**Trạng thái:** Plan (chưa triển khai code) · **Ngày lập:** 2026-11-15 · **Liên quan:** `D-142`, `D-143`, `FR-7.1`, `FR-10.1`–`FR-10.3`, `AGENTS.md` Rule 8, 14, 17, 20.

---

## 1. Bối cảnh & Phát hiện kỹ thuật quan trọng từ Codebase

1. **SDK chính thức đã có sẵn trong dependencies:**
   - `services/ai/package.json` đã khai báo `"@google/genai": "^3.3.0"` và `pnpm-lock.yaml` đã khoá bản `3.3.0` (yêu cầu `node >= 22.0.0`).
   - Không cần chạy `pnpm add`, không vi phạm gate `minimumReleaseAge` hay `strictDepBuilds` trong `docs/design/supply-chain.md`.

2. **Bẫy Supply-Chain Guard (`scripts/bundle-service.sh` + `scripts/guard-files.sh`) — CỰC KỲ QUAN TRỌNG:**
   - Khi bundle Lambda bằng `esbuild --platform=node` (`scripts/bundle-service.sh`), nếu import từ root `@google/genai`, `esbuild` sẽ nạp `dist/node/index.mjs`.
   - `dist/node/index.mjs` import `GoogleAuth` từ `google-auth-library` (phục vụ Vertex AI), mà `google-auth-library` gọi `require("child_process")` tại `googleauth.js:17` và `pluggable-auth-handler.js:18`.
   - `scripts/guard-files.sh` quét `dist/lambda/ai-http/function.zip` (`index.mjs`) với regex:
     `DYNAMIC_CODE='(^|[^A-Za-z0-9_$.])eval\(|new Function\(|child_process|execSync\(|spawnSync\('`
     → Bản build Lambda **sẽ bị chặn đứng** nếu kéo `child_process` vào bundle.
   - **Giải pháp chuẩn:** Import từ subpath chính thức `@google/genai/web` (`import { GoogleGenAI, ApiError } from '@google/genai/web'`). Subpath này (`dist/web/index.mjs` + `dist/web/web.d.ts`) là client Gemini Developer API dùng `fetch` chuẩn của Node 22, chỉ phụ thuộc `p-retry`, **hoàn toàn không chứa `google-auth-library` hay `child_process`**, vượt qua `guard-files.sh` 100% mà không cần xin ngoại lệ.

3. **Bẫy Retry mặc định của `@google/genai` vs `AGENTS.md` Rule 20:**
   - SDK `@google/genai` dùng `p-retry` bên trong với mặc định `attempts: 5`, `maxDelay: 60.0` giây. Nếu để mặc định, một lỗi 429/503 từ Google sẽ làm treo Lambda quá timeout 20s.
   - **Giải pháp chuẩn:** Khởi tạo `new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } } })` để tắt retry ngầm của SDK, và đặt vòng lặp bounded retry + exponential backoff + trần `maxRetryWaitMs = 1_000ms` ở tầng `GoogleGenAiExecutor` của chúng ta (đồng nhất với `openai/executor.ts` và `AGENTS.md` Rule 20).

4. **Bẫy Architecture Rule 3 (`.dependency-cruiser.cjs`):**
   - `rule-3-adapters-never-import-each-other` cấm `services/ai/internal/adapters/outbound/google/*` import từ `services/ai/internal/adapters/outbound/openai/*`.
   - Do đó, `redact.ts` (bộ lọc secret 2 lớp thuần TypeScript, không I/O) cần được chuyển vào `services/ai/internal/domain/redact.ts` (và re-export tại `openai/redact.ts` để giữ nguyên tương thích ngược cho unit test hiện có). Cả `openai` lẫn `google` adapter sẽ import `createRedactor` từ `@ai/domain/index.js`.

5. **Bẫy Hardcoded `'openai'` ở Application & Client Consent:**
   - Hiện tại `execute-text.ts`, `execute-moderation.ts`, `execute-embedding.ts`, `execute-transcription.ts`, `check-ai-status.ts`, `handlers.ts` và `clients/web/src/modules/chat/services/aiService.real.ts` đang gán cứng chuỗi `'openai'`.
   - Nếu chuyển provider sang `'google'` mà không đồng bộ nguồn provider, client sẽ ghi consent cho `'openai'` nhưng backend kiểm tra consent cho `'google'` → gây lỗi `403 FORBIDDEN` lặp vô hạn.

---

## 2. Kiến trúc mục tiêu & Luồng dữ liệu

```mermaid
flowchart LR
  subgraph Client["clients/web"]
    UI["AiConsentDialog / Chat UI"] --> AIS["aiService.real.ts"]
  end

  subgraph ChatSvc["services/chat"]
    CH["POST /api/v1/ai/translate | summarize"]
  end

  subgraph AiSvc["services/ai"]
    IN["adapters/inbound/http/handlers.ts"]
    APP["application/execute-text | embed | moderate | check-ai-status"]
    DOM["domain/catalog.ts + pricing.ts + redact.ts"]
    PORTS["application/ports.ts (TextProviderPort, EmbeddingProviderPort, ModerationProviderPort)"]
    OAI["adapters/outbound/openai/* (fetch)"]
    GGL["adapters/outbound/google/* (@google/genai/web SDK)"]
    ENTRY["entrypoints/http/lambda.ts (AI_PROVIDER=openai|google)"]
  end

  AIS -->|"GET /ai/status, POST /ai/consent"| IN
  CH -->|"POST /api/v1/ai/generate (x-ott-service-token)"| IN
  IN --> APP
  APP --> DOM
  APP --> PORTS
  PORTS -.->|implements| OAI
  PORTS -.->|implements| GGL
  ENTRY -->|wires active provider| IN
```

---

## 3. Danh sách file cần thay đổi / tạo mới (Chi tiết từng bước)

### Bước 1: Mở rộng Contract (`services/ai/contract/api/ai.ts`)

1. **File:** `services/ai/contract/api/ai.ts`
2. **Thay đổi:**
   - Mở rộng `AI_PROVIDERS`:
     ```ts
     export const AI_PROVIDERS = ['openai', 'google'] as const;
     export type AiProvider = (typeof AI_PROVIDERS)[number];
     ```
   - Hàm `ssmAiApiKeyParam(env, provider)` hiện tại (`/ott-chat/${env}/ai-provider-${provider}-api-key`) sẽ tự động sinh `/ott-chat/${env}/ai-provider-google-api-key` khi `provider === 'google'`.
   - Bổ sung trường tuỳ chọn `readonly provider?: AiProvider` vào `AiStatusResponse` để `clients/web` biết provider đang active khi gọi `POST /api/v1/ai/consent`:
     ```ts
     export interface AiStatusResponse {
       readonly provider?: AiProvider;
       readonly summarize: AiFeatureStatusDto;
       readonly translate: AiFeatureStatusDto;
       readonly noticeVersion: string;
     }
     ```
   - Cập nhật `AI_PRIVACY_NOTICE_TEXT` (`en` và `vi`) nêu rõ dữ liệu được xử lý bởi nhà cung cấp AI bên thứ ba (OpenAI / Google Gemini).

---

### Bước 2: Cập nhật tầng Domain (`services/ai/internal/domain/`)

1. **`services/ai/internal/domain/feature.ts`**
   - Đồng bộ `export const AI_PROVIDERS = ['openai', 'google'] as const;`.

2. **`services/ai/internal/domain/catalog.ts`**
   - Thêm các model chuẩn của Google Gemini vào `KNOWN_MODELS`:
     ```ts
     'gemini-2.5-flash': {
       id: 'gemini-2.5-flash',
       provider: 'google',
       capability: 'text',
       pricing: { inputPer1MTokens: 150_000, outputPer1MTokens: 600_000 },
       contextWindowTokens: 1_048_576,
       defaultMaxOutputTokens: 256,
     },
     'gemini-2.5-flash-moderation': {
       id: 'gemini-2.5-flash',
       provider: 'google',
       capability: 'moderation',
       pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 }, // Rule 20: Moderation is free to caller quota
       contextWindowTokens: 1_048_576,
     },
     'text-embedding-004': {
       id: 'text-embedding-004',
       provider: 'google',
       capability: 'embedding',
       pricing: { inputPer1MTokens: 10_000, outputPer1MTokens: 0 },
       contextWindowTokens: 2_048,
     },
     ```
   - Mở rộng `defaultModelForFeature(feature: AiFeature, provider: AiProvider = 'openai'): ModelInfo`:
     - Khi `provider === 'openai'`: giữ nguyên 100% ánh xạ hiện tại (`omni-moderation-latest`, `gpt-4o-mini`, `text-embedding-3-small`, `whisper-1`).
     - Khi `provider === 'google'`:
       - `'moderation'` → `KNOWN_MODELS['gemini-2.5-flash-moderation']!`
       - `'smart_reply' | 'summarize' | 'translate'` → `KNOWN_MODELS['gemini-2.5-flash']!`
       - `'embedding'` → `KNOWN_MODELS['text-embedding-004']!`
       - `'transcription'` → `KNOWN_MODELS['whisper-1']!` (hoặc deferred theo Rule 10).

3. **`services/ai/internal/domain/pricing.ts`**
   - Cập nhật `estimateWorstCaseCost(feature: AiFeature, promptLengthChars: number, maxOutputTokens?: number, provider: AiProvider = 'openai'): number` để truyền `provider` vào `defaultModelForFeature(feature, provider)`.

4. **`services/ai/internal/domain/provider-error.ts`**
   - Mở rộng `classifyProviderError(status: number, bodyText?: string, retryAfterHeader?: string)` để nhận diện thêm mã lỗi đặc thù từ Google Gemini API:
     - `status === 429`: Nếu `bodyText` chứa `'insufficient_quota'`, `'quota_exceeded'`, hoặc (`'RESOURCE_EXHAUSTED'` kèm `'quota'` / `'billing'`) → `QuotaExceeded` (`isRetryable: false`, map sang `503 UNAVAILABLE`). Ngược lại → `RateLimited` (`isRetryable: true`).
     - `status === 400` kèm `API_KEY_INVALID` trong `bodyText` (Google đôi khi trả 400 cho API key sai định dạng) → `AuthenticationFailed` (`isRetryable: false`, map sang `503 UNAVAILABLE` thay vì `400 INVALID` để fail-closed theo D-142 §3).

5. **`services/ai/internal/domain/redact.ts` (Tạo mới & di chuyển từ `openai/redact.ts`)**
   - Chứa `createRedactor(knownSecrets)` thuần TypeScript (không I/O, tuân thủ Rule 1 & Rule 3).
   - Bổ sung regex nhận diện Google API Key và header vào `SECRET_PATTERNS`:
     - `/AIza[0-9A-Za-z_-]{35}/g` (Google Cloud / Gemini API key format)
     - `/"x-goog-api-key"\s*:\s*"([^"]+)"/gi`
   - Export `createRedactor` từ `services/ai/internal/domain/index.ts`.
   - Tại `services/ai/internal/adapters/outbound/openai/redact.ts`: giữ lại `export { createRedactor } from '@ai/domain/index.js';` để không làm gãy bất kỳ import hay unit test hiện hành nào.

---

### Bước 3: Cập nhật tầng Application (`services/ai/internal/application/`)

1. **Bổ sung `readonly provider?: AiProvider` vào Deps (mặc định `'openai'`):**
   - Cập nhật `ExecuteTextDeps` (`execute-text.ts`), `ExecuteModerationDeps` (`execute-moderation.ts`), `ExecuteEmbeddingDeps` (`execute-embedding.ts`), `ExecuteTranscriptionDeps` (`execute-transcription.ts`), `CheckAiStatusDeps` (`check-ai-status.ts`).
2. **Thay thế toàn bộ chuỗi `'openai'` gán cứng trong:**
   - `execute-text.ts`:
     - `const provider = deps.provider ?? 'openai';`
     - `const model = defaultModelForFeature(request.feature, provider);`
     - Dùng `model.provider` cho `checkFeatureAndConsent`, `checkAndReserve`, `resultCache.set`, và `TextGenerateResponse.provider`.
   - `execute-moderation.ts`:
     - `const provider = deps.provider ?? 'openai';`
     - `const model = defaultModelForFeature('moderation', provider);`
     - Dùng `model.provider` cho `checkFeatureAndConsent`, `checkAndReserve`, `resultCache.set`, và `ModerateResponse.provider`.
   - `execute-embedding.ts`:
     - `const provider = deps.provider ?? 'openai';`
     - `const model = defaultModelForFeature('embedding', provider);`
     - Dùng `model.provider` cho `checkAndReserve` và `EmbedResponse.provider`.
   - `execute-transcription.ts`:
     - `const provider = deps.provider ?? 'openai';`
     - Dùng `provider` cho `checkFeatureAndConsent` và `TranscribeResponse.provider`.
   - `check-ai-status.ts`:
     - `const provider = deps.provider ?? 'openai';`
     - Kiểm tra `findConsent(userId, 'summarize', provider)` và `findConsent(userId, 'translate', provider)`.
     - Trả về `provider` trong `AiStatusResponse`.

---

### Bước 4: Xây dựng Outbound Adapter cho Google (`services/ai/internal/adapters/outbound/google/`)

Tạo thư mục `services/ai/internal/adapters/outbound/google/` sử dụng SDK chính thức `@google/genai/web`:

1. **`services/ai/internal/adapters/outbound/google/executor.ts`**
   - Định nghĩa interface mỏng `GoogleGenAiSdkClient` (khớp với `GoogleGenAI` từ `@google/genai/web`) để dễ dàng inject fake/mock khi viết unit test mà không cần mở kết nối mạng:
     ```ts
     import { GoogleGenAI, ApiError } from '@google/genai/web';
     ```
   - `GoogleExecutorConfig`:
     - `apiKey: string | (() => Promise<string>)`
     - `timeoutMs?: number` (mặc định `7_000`)
     - `maxRetries?: number` (mặc định `1`)
     - `maxRetryWaitMs?: number` (mặc định `1_000` — tuân thủ `AGENTS.md` Rule 20)
     - `clientFactory?: (apiKey: string, timeoutMs: number) => GoogleGenAiSdkClient`
   - Khởi tạo SDK chuẩn:
     ```ts
     new GoogleGenAI({
       apiKey,
       httpOptions: {
         timeout: timeoutMs,
         retryOptions: { attempts: 1 }, // Tắt p-retry nội bộ của SDK, dùng bounded retry của executor
       },
     })
     ```
   - Hàm `execute<T>(operation: (client: GoogleGenAiSdkClient) => Promise<Result<T, AppError>>): Promise<Result<T, AppError>>`:
     - Lấy `apiKey` (nếu rỗng → trả `err(unavailable('AI provider is not configured'))`, fail-closed).
     - Thực thi `operation(client)` trong vòng lặp `attempts <= maxRetries`.
     - Bắt lỗi `ApiError` (hoặc error có `status: number`), phân loại qua `classifyProviderError(err.status, err.message)`:
       - Nếu `classified.isRetryable && attempts <= maxRetries` → chờ `calculateBackoffMs(attempts, classified.retryAfterSec)` (có trần `maxRetryWaitMs`) rồi thử lại.
       - Nếu hết lượt hoặc không retryable → ẩn secret qua `createRedactor([apiKey])` (two-pass redaction) và map sang `AppError` (`rateLimited`, `unavailable`, `invalid`, `Internal`).
     - Bắt lỗi timeout (`AbortError` / `TimeoutError` / message chứa `timed out` hoặc `aborted`) và lỗi mạng → retry tối đa `maxRetries`, sau đó trả `err(unavailable(redactor(message)))`.

2. **`services/ai/internal/adapters/outbound/google/text-adapter.ts`**
   - Implement `TextProviderPort` (`createGoogleTextAdapter(executor: GoogleGenAiExecutor, model = 'gemini-2.5-flash')`):
     - Gọi `client.models.generateContent`:
       ```ts
       const response = await client.models.generateContent({
         model,
         contents: params.prompt,
         config: {
           ...(params.systemPrompt !== undefined ? { systemInstruction: params.systemPrompt } : {}),
           maxOutputTokens: params.maxTokens ?? 256,
           temperature: params.temperature ?? 0.2,
         },
       });
       ```
     - Kiểm tra `response.text` (nếu `typeof response.text !== 'string'` hoặc chuỗi rỗng sau `.trim()` → trả `err(unavailable('Google GenAI returned empty text response'))`).
     - Lấy số lượng token từ `response.usageMetadata?.promptTokenCount ?? 0` và `response.usageMetadata?.candidatesTokenCount ?? 0`.
     - Trả về `ok({ text: response.text.trim(), inputTokens, outputTokens, model: response.modelVersion || model })`.

3. **`services/ai/internal/adapters/outbound/google/embedding-adapter.ts`**
   - Implement `EmbeddingProviderPort` (`createGoogleEmbeddingAdapter(executor: GoogleGenAiExecutor, model = 'text-embedding-004')`):
     - Gọi `client.models.embedContent`:
       ```ts
       const response = await client.models.embedContent({
         model,
         contents: [...texts],
       });
       ```
     - Kiểm tra `response.embeddings` là mảng có độ dài bằng `texts.length`, mỗi phần tử có `values` là mảng số hữu hạn (`number[]`) không rỗng.
     - Tính `totalTokens` từ `response.usageMetadata?.totalTokenCount` (nếu API không trả `usageMetadata`, ước lượng bảo thủ `Math.max(1, Math.ceil(totalChars / 3))`).
     - Trả về `ok({ embeddings, totalTokens, model })`.

4. **`services/ai/internal/adapters/outbound/google/moderation-adapter.ts`**
   - Implement `ModerationProviderPort` (`createGoogleModerationAdapter(executor: GoogleGenAiExecutor, model = 'gemini-2.5-flash')`):
     - Sử dụng `client.models.generateContent` với `responseMimeType: 'application/json'` để phân loại an toàn nội dung theo đúng schema `ModerationCategoryScores` (`sexual`, `hate`, `harassment`, `selfHarm`, `sexualMinors`, `hateThreatening`, `violenceGraphic`, `violence`, `illicit`, `illicitViolent`).
     - Nếu `response.promptFeedback?.blockReason` có mặt (bị bộ lọc phần cứng của Gemini chặn ngay từ prompt) → trả ngay `ok({ flagged: true, categories: ['safety_blocked'], categoryScores: {}, model })`.
     - Parse và kiểm tra kiểu dữ liệu JSON trả về bằng runtime type guards trước khi trả `ok(...)`.

5. **`services/ai/internal/adapters/outbound/google/index.ts`**
   - Barrel file export `createGoogleGenAiExecutor`, `createGoogleTextAdapter`, `createGoogleEmbeddingAdapter`, `createGoogleModerationAdapter` và các types liên quan.

---

### Bước 5: Cập nhật Inbound HTTP, Entrypoints & Dev Server

1. **`services/ai/internal/adapters/inbound/http/types.ts` & `handlers.ts`**
   - Thêm `readonly provider?: AiProvider | undefined;` vào `AiDeps` (`types.ts`).
   - Trong `handlers.ts` (`getConsent`, `postConsent`): lấy `const defaultProvider = deps.provider ?? 'openai';` làm giá trị mặc định khi query/body không truyền `provider`.

2. **`services/ai/internal/entrypoints/http/lambda.ts`**
   - Đọc `const activeProvider: AiProvider = process.env['AI_PROVIDER'] === 'google' ? 'google' : 'openai';`.
   - Đọc biến môi trường `GEMINI_API_KEY` (hoặc `OPENAI_API_KEY` tuỳ `activeProvider`), nếu trống thì đọc từ SSM Parameter Store qua `ssmAiApiKeyParam(env, activeProvider)` (`/ott-chat/${env}/ai-provider-google-api-key` hoặc `/ott-chat/${env}/ai-provider-openai-api-key`).
   - Khởi tạo bộ adapter tương ứng (`google` hoặc `openai`) ở top-level ngoài handler (tuân thủ `AGENTS.md` Rule 8) và truyền `provider: activeProvider` vào `createHandler(...)`.

3. **`tools/dev-server/main.ts` (`loadAiDeps`)**
   - Hỗ trợ chọn provider qua `process.env['AI_PROVIDER']` (hoặc tự động dùng `'google'` nếu `AI_PROVIDER=google`), nạp `@ai/adapters/outbound/google/index.js` với `process.env['GEMINI_API_KEY'] ?? ''`.

4. **`clients/web/src/modules/chat/services/aiService.real.ts` & `useAiStatus.ts`**
   - Trong `useAiStatus.ts`, truyền `provider: query.data?.provider ?? 'openai'` khi gọi `aiService.recordConsent(...)` để client luôn ghi consent khớp với provider đang bật ở backend.

5. **Biến môi trường & Scripts (`.env.example`, `scripts/write-local-env.sh`, `scripts/put-secrets.sh`)**
   - Thêm `AI_PROVIDER=openai` và `GEMINI_API_KEY=` vào `.env.example` và `scripts/write-local-env.sh`.
   - Thêm `put_optional ai-provider-google-api-key "${prefix}_GEMINI_API_KEY"` vào `scripts/put-secrets.sh`.
   - Lưu ý Terraform: `data "aws_iam_policy_document" "ai_ssm"` trong `terraform/live/dev/event-bus.tf` đã cấp quyền `ssm:GetParameter` cho `/ott-chat/${local.environment}/ai-*`, nên tự động bao phủ `/ott-chat/dev/ai-provider-google-api-key` mà không cần sửa IAM policy.

---

### Bước 6: Kế hoạch Kiểm thử (Unit Tests, Integration & Architecture Gates)

1. **Unit tests mới cần viết (`services/ai/tests/unit/`):**
   - `adapters/google-executor.test.ts`:
     - Kiểm tra fail-closed khi `apiKey` rỗng.
     - Kiểm tra bounded retry khi gặp lỗi 429 (`RateLimited`) và 503 (`ServerUnavailable`), tôn trọng trần `maxRetryWaitMs`.
     - Kiểm tra KHÔNG retry khi gặp 429 `RESOURCE_EXHAUSTED` do hết quota (`QuotaExceeded` → `503 UNAVAILABLE`) hoặc 401/403/400.
     - Kiểm tra two-pass redaction ẩn sạch `AIza...` key trong thông báo lỗi trả về.
   - `adapters/google-text-adapter.test.ts`:
     - Kiểm tra truyền đúng `model`, `contents`, `systemInstruction`, `maxOutputTokens`, `temperature` vào `models.generateContent`.
     - Kiểm tra trích xuất `promptTokenCount` và `candidatesTokenCount` từ `usageMetadata`.
     - Kiểm tra trả `503 UNAVAILABLE` khi `response.text` rỗng hoặc thiếu.
   - `adapters/google-embedding-adapter.test.ts`:
     - Kiểm tra gọi `models.embedContent` và validate mảng vector trả về.
   - `adapters/google-moderation-adapter.test.ts`:
     - Kiểm tra xử lý `promptFeedback.blockReason` và parse JSON classification.
   - Cập nhật `domain/catalog.test.ts`, `adapters/redact.test.ts`, `application/execute-text.test.ts`, `application/check-ai-status.test.ts` với `provider: 'google'`.

2. **Tài liệu & Ubiquitous Language (`AGENTS.md` Maintenance Rule 1):**
   - Cập nhật `GLOSSARY.md` mục `AI Gateway` và `docs/decisions.md` (`D-142`) ghi nhận hỗ trợ đa provider (`openai`, `google` qua `@google/genai/web`).

3. **Các lệnh kiểm chứng (Verification Gates) khi thực thi:**
   ```bash
   pnpm --filter @ott/ai typecheck
   pnpm vitest run services/ai
   ./scripts/bundle-service.sh ai
   make lint-arch
   make ci
   ```
   - Trong đó `./scripts/bundle-service.sh ai` là cổng kiểm chứng quan trọng nhất cho `@google/genai/web`: đầu ra phải in `→ dist/lambda/ai-http/function.zip (...)` và vượt qua `guard-files.sh` (không chứa `child_process`, `eval`, `new Function`).
