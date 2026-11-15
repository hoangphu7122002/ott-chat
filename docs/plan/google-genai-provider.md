# Kế hoạch tích hợp Google Generative AI (`@google/genai`) vào `services/ai`

**Trạng thái:** Plan (đã cập nhật theo Architecture Review, chưa triển khai code) · **Ngày lập:** 2026-11-15 · **Liên quan:** `D-142`, `D-143`, `FR-7.1`, `FR-10.1`–`FR-10.3`, `AGENTS.md` Rule 8, 14, 17, 20.

---

## 1. Bối cảnh & Phát hiện kỹ thuật quan trọng từ Codebase

1. **SDK chính thức trong dependencies & đồng bộ `node_modules`:**
   - `services/ai/package.json` đã khai báo `"@google/genai": "^3.3.0"` và `pnpm-lock.yaml` đã khoá bản `3.3.0` (yêu cầu `node >= 22.0.0`).
   - Trên bất kỳ máy/worktree nào vừa pull nhánh về, cần chạy `pnpm install --frozen-lockfile` (hoặc `make install`) ở Bước 0 để `node_modules/.pnpm` và `services/ai/node_modules/@google/genai` được ánh xạ đầy đủ trước khi chạy typecheck hay bundle.

2. **Bẫy Supply-Chain Guard (`scripts/bundle-service.sh` + `scripts/guard-files.sh`) — CỰC KỲ QUAN TRỌNG:**
   - Khi bundle Lambda bằng `esbuild --platform=node` (`scripts/bundle-service.sh`), nếu import từ root `@google/genai`, `esbuild` sẽ nạp `dist/node/index.mjs`.
   - `dist/node/index.mjs` import `GoogleAuth` từ `google-auth-library` (phục vụ Vertex AI), mà `google-auth-library` gọi `require("child_process")` tại `googleauth.js:17` và `pluggable-auth-handler.js:18`.
   - `scripts/guard-files.sh` quét `dist/lambda/ai-http/function.zip` (`index.mjs`) với regex:
     `DYNAMIC_CODE='(^|[^A-Za-z0-9_$.])eval\(|new Function\(|child_process|execSync\(|spawnSync\('`
     → Bản build Lambda **sẽ bị chặn đứng** nếu kéo `child_process` vào bundle.
   - **Giải pháp chuẩn:** Import từ subpath chính thức `@google/genai/web` (`import { GoogleGenAI, ApiError } from '@google/genai/web'`). Subpath này (`dist/web/index.mjs` + `dist/web/web.d.ts`) là client Gemini Developer API dùng `fetch` chuẩn của Node 22, chỉ phụ thuộc `p-retry`, **hoàn toàn không chứa `google-auth-library` hay `child_process`**, vượt qua `guard-files.sh` 100% mà không cần xin ngoại lệ.

3. **Bẫy Retry mặc định của `@google/genai` vs `AGENTS.md` Rule 20:**
   - SDK `@google/genai` dùng `p-retry` bên trong với mặc định `attempts: 5`, `maxDelay: 60.0` giây. Nếu để mặc định, một lỗi 429/503 từ Google sẽ làm treo Lambda quá timeout 20s (`terraform/live/dev/services.tf:124`).
   - **Giải pháp chuẩn:** Khởi tạo `new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } } })` để tắt retry ngầm của SDK, và đặt vòng lặp bounded retry + exponential backoff + trần `maxRetryWaitMs = 1_000ms` ở tầng `GoogleGenAiExecutor` của chúng ta (đồng nhất với `openai/executor.ts` và `AGENTS.md` Rule 20).

4. **Bẫy Architecture Rule 3 (`.dependency-cruiser.cjs`) đối với `redact.ts` và `guards.ts`:**
   - `rule-3-adapters-never-import-each-other` cấm `services/ai/internal/adapters/outbound/google/*` import từ `services/ai/internal/adapters/outbound/openai/*`.
   - Cả `redact.ts` (bộ lọc secret 2 lớp) và `guards.ts` (runtime type guards kiểm tra dữ liệu JSON/response) đều là các hàm thuần TypeScript, không I/O, không phụ thuộc thư viện ngoài.
   - **Giải pháp chuẩn:** Chuyển cả hai vào `services/ai/internal/domain/redact.ts` và `services/ai/internal/domain/guards.ts`, export qua `services/ai/internal/domain/index.ts`, đồng thời giữ re-export tại `openai/redact.ts` và `openai/guards.ts` để tương thích ngược 100% với các unit test hiện hành. Cả `openai` và `google` adapter sẽ import từ `@ai/domain/index.js`.

5. **Bẫy Hardcoded `'openai'` ở Application, `check-and-reserve.ts` & Client Consent:**
   - Hiện tại `execute-text.ts`, `execute-moderation.ts`, `execute-embedding.ts`, `execute-transcription.ts`, `check-ai-status.ts`, `handlers.ts` đang gán cứng `'openai'`, và `check-and-reserve.ts:79-83` gọi `estimateWorstCaseCost(...)` mà chưa truyền `params.provider`.
   - Ở phía client, `clients/web/src/modules/chat/services/aiService.real.ts:9` đang gán mặc định `provider = 'openai'` khi gọi `POST /api/v1/ai/consent`. Nếu chỉ đổi `AI_PROVIDER=google` ở backend mà client vẫn gửi `provider: 'openai'`, user đồng ý consent xong vẫn bị chặn `403 FORBIDDEN`.
   - **Giải pháp chuẩn (không phá vỡ shape `AiStatusResponse`):** Cho phép `provider?: AiProvider` là optional trong `ClientConsentRequest` (`aiService.ts:10`), bỏ gán mặc định `provider = 'openai'` ở `aiService.real.ts:9` (chỉ gửi trường `provider` nếu caller truyền tường minh), và để `postConsent` (`handlers.ts:229`) lấy `provider = deps.provider ?? 'openai'` làm mặc định phía server. Cách này giữ nguyên hoàn toàn cấu trúc `AiStatusResponse` và không làm gãy bất kỳ test `toEqual` nào của `GET /api/v1/ai/status`.

---

## 2. Kiến trúc mục tiêu & Luồng dữ liệu

```mermaid
flowchart LR
  subgraph Client["clients/web"]
    UI["AiConsentDialog / Chat UI"] --> AIS["aiService.real.ts (provider omitted -> server default)"]
  end

  subgraph ChatSvc["services/chat"]
    CH["POST /api/v1/ai/translate | summarize"]
  end

  subgraph AiSvc["services/ai"]
    IN["adapters/inbound/http/handlers.ts"]
    APP["application/execute-* | check-and-reserve | check-ai-status"]
    DOM["domain/catalog.ts + pricing.ts + redact.ts + guards.ts"]
    PORTS["application/ports.ts (TextProviderPort, EmbeddingProviderPort, ModerationProviderPort)"]
    OAI["adapters/outbound/openai/* (fetch)"]
    GGL["adapters/outbound/google/* (@google/genai/web SDK)"]
    ENTRY["entrypoints/http/lambda.ts (AI_PROVIDER=openai|google)"]
  end

  AIS -->|"GET /ai/status, POST /ai/consent"| IN
  CH -->|"POST /ai/generate (x-ott-service-token)"| IN
  IN --> APP
  APP --> DOM
  APP --> PORTS
  PORTS -.->|implements| OAI
  PORTS -.->|implements| GGL
  ENTRY -->|wires active provider| IN
```

---

## 3. Danh sách file cần thay đổi / tạo mới (Chi tiết từng bước)

### Bước 0: Chuẩn bị môi trường trước khi code

```bash
pnpm install --frozen-lockfile
```
- Đảm bảo `@google/genai@3.3.0` đã có mặt trong `services/ai/node_modules/@google/genai` (đặc biệt trên các máy/worktree vừa pull nhánh `feat/google-genai-provider`).
- Kiểm tra nhanh bằng lệnh:
  ```bash
  node -e "import('@google/genai/web').then(m => console.log(typeof m.GoogleGenAI, typeof m.ApiError))"
  ```
  Kết quả phải in ra: `function function`.

---

### Bước 1: Mở rộng Contract & Privacy Notice (`services/ai/contract/api/ai.ts`)

1. **File:** `services/ai/contract/api/ai.ts`
2. **Thay đổi:**
   - Mở rộng `AI_PROVIDERS` (tự động cập nhật `z.enum(AI_PROVIDERS)` tại `services/chat/internal/adapters/outbound/ai/ai-http-client.ts:4-16`):
     ```ts
     export const AI_PROVIDERS = ['openai', 'google'] as const;
     export type AiProvider = (typeof AI_PROVIDERS)[number];
     ```
   - Hàm `ssmAiApiKeyParam(env, provider)` hiện tại (`/ott-chat/${env}/ai-provider-${provider}-api-key`) sẽ tự động sinh `/ott-chat/${env}/ai-provider-google-api-key` khi `provider === 'google'`.
   - Bump `AI_PRIVACY_NOTICE_VERSION` từ `'2026-11-10'` lên `'2026-11-15'` (**đồng bộ bắt buộc** với `CURRENT_PRIVACY_NOTICE_VERSION` trong `services/ai/internal/domain/consent.ts:4`, được kiểm tra bởi `services/ai/tests/unit/domain/consent.test.ts:8`) và cập nhật `AI_PRIVACY_NOTICE_TEXT` (`en`, `vi`) để nêu rõ dữ liệu được xử lý bởi nhà cung cấp AI bên thứ ba (OpenAI hoặc Google Gemini, bên ngoài khu vực Singapore).
   - **Giữ nguyên** `AiStatusResponse` (`{ summarize, translate, noticeVersion }`) để không phá vỡ contract hay các unit test hiện tại.

---

### Bước 2: Cập nhật tầng Domain (`services/ai/internal/domain/`)

1. **`services/ai/internal/domain/feature.ts`**
   - Đồng bộ `export const AI_PROVIDERS = ['openai', 'google'] as const;`.

2. **`services/ai/internal/domain/consent.ts`**
   - Cập nhật dòng 4: `export const CURRENT_PRIVACY_NOTICE_VERSION = '2026-11-15';` (khớp với `AI_PRIVACY_NOTICE_VERSION` ở `contract/api/ai.ts:108`).

3. **`services/ai/internal/domain/catalog.ts`**
   - Thêm các model chuẩn của Google Gemini vào `KNOWN_MODELS` với đơn giá paid-tier chính thức của Google (tính bằng micro-USD / 1M tokens, trong đó `1 USD = 1_000_000 micro-USD`) để `estimateWorstCaseCost` không bao giờ ước tính thấp hơn chi phí thực tế (Rule 20, D-142):
     ```ts
     'gemini-2.5-flash': {
       id: 'gemini-2.5-flash',
       provider: 'google',
       capability: 'text',
       // Google Gemini 2.5 Flash paid tier: $0.30 / 1M input, $2.50 / 1M output
       pricing: { inputPer1MTokens: 300_000, outputPer1MTokens: 2_500_000 },
       contextWindowTokens: 1_048_576,
       defaultMaxOutputTokens: 256,
     },
     'gemini-2.5-flash-moderation': {
       id: 'gemini-2.5-flash',
       provider: 'google',
       capability: 'moderation',
       // Rule 20: Moderation is free to user quota
       pricing: { inputPer1MTokens: 0, outputPer1MTokens: 0 },
       contextWindowTokens: 1_048_576,
     },
     'text-embedding-004': {
       id: 'text-embedding-004',
       provider: 'google',
       capability: 'embedding',
       // Conservative ceiling: $0.025 / 1M input tokens
       pricing: { inputPer1MTokens: 25_000, outputPer1MTokens: 0 },
       contextWindowTokens: 2_048,
     },
     'gemini-2.5-flash-transcription': {
       id: 'gemini-2.5-flash',
       provider: 'google',
       capability: 'transcription',
       // Stand-in (execution deferred per AGENTS.md Rule 10)
       pricing: { inputPer1MTokens: 300_000, outputPer1MTokens: 2_500_000 },
       contextWindowTokens: 1_048_576,
     },
     ```
   - Mở rộng `defaultModelForFeature(feature: AiFeature, provider: AiProvider = 'openai'): ModelInfo` sao cho bất biến `defaultModelForFeature(feature, provider).provider === provider` luôn đúng với mọi `AiFeature`:
     - Khi `provider === 'openai'`: giữ nguyên 100% ánh xạ hiện tại (`omni-moderation-latest`, `gpt-4o-mini`, `text-embedding-3-small`, `whisper-1`).
     - Khi `provider === 'google'`:
       - `'moderation'` → `KNOWN_MODELS['gemini-2.5-flash-moderation']!`
       - `'smart_reply' | 'summarize' | 'translate'` → `KNOWN_MODELS['gemini-2.5-flash']!`
       - `'embedding'` → `KNOWN_MODELS['text-embedding-004']!`
       - `'transcription'` → `KNOWN_MODELS['gemini-2.5-flash-transcription']!`

4. **`services/ai/internal/domain/pricing.ts`**
   - Cập nhật `estimateWorstCaseCost`:
     ```ts
     export function estimateWorstCaseCost(
       feature: AiFeature,
       promptLengthChars: number,
       maxOutputTokens?: number,
       provider: AiProvider = 'openai',
     ): number {
       const model = defaultModelForFeature(feature, provider);
       // ... giữ nguyên công thức tính ceiling micro-USD * 1.1
     ```

5. **`services/ai/internal/domain/provider-error.ts`**
   - Mở rộng `classifyProviderError(status: number, bodyText?: string, retryAfterHeader?: string)`:
     - `status === 429`: Nếu `bodyText` chứa `'insufficient_quota'`, `'quota_exceeded'`, hoặc (`'RESOURCE_EXHAUSTED'` kèm `'quota'` / `'billing'` không phân biệt hoa thường) → `QuotaExceeded` (`isRetryable: false`, map sang `503 UNAVAILABLE`). Ngược lại → `RateLimited` (`isRetryable: true`).
     - `status === 400` kèm `'API_KEY_INVALID'` trong `bodyText` → `AuthenticationFailed` (`isRetryable: false`, map sang `503 UNAVAILABLE` để fail-closed theo D-142 §3).

6. **`services/ai/internal/domain/redact.ts` (Di chuyển từ `openai/redact.ts`)**
   - Chứa `createRedactor(knownSecrets)` thuần TypeScript (tuân thủ `rule-1-domain-is-pure` và `rule-3-adapters-never-import-each-other`).
   - Bổ sung 3 pattern cho Google API vào `SECRET_PATTERNS`:
     - `/AIza[0-9A-Za-z_-]{35}/g` → `'[REDACTED]'` (Google API key)
     - `/"x-goog-api-key"\s*:\s*"([^"]+)"/gi` → `'"x-goog-api-key": "[REDACTED]"'`
     - `/([?&](?:api_)?key=)[^&\s"']+/gi` → `'$1[REDACTED]'` (ẩn API key nếu rò rỉ trên query string URL lỗi)
   - Re-export tại `services/ai/internal/adapters/outbound/openai/redact.ts` (`export { createRedactor } from '@ai/domain/index.js';`).

7. **`services/ai/internal/domain/guards.ts` (Di chuyển từ `openai/guards.ts`)**
   - Chuyển các hàm pure runtime type guards (`isRecord`, `isFiniteNumber`, `parseOptionalModel`, `parseBooleanRecord`, `parseNumberRecord`) sang `services/ai/internal/domain/guards.ts` và export qua `services/ai/internal/domain/index.ts`.
   - Re-export tại `services/ai/internal/adapters/outbound/openai/guards.ts` (`export * from '@ai/domain/guards.js';`) để cả `outbound/openai` và `outbound/google` đều dùng chung được mà không vi phạm `rule-3-adapters-never-import-each-other`.

---

### Bước 3: Cập nhật tầng Application (`services/ai/internal/application/`)

1. **`services/ai/internal/application/check-and-reserve.ts` (Sửa dòng 79–83):**
   - Truyền `params.provider` vào `estimateWorstCaseCost`:
     ```ts
     // 3. Worst-case cost estimation
     const worstCaseCost = estimateWorstCaseCost(
       params.feature,
       params.promptLengthChars,
       params.maxOutputTokens,
       params.provider,
     );
     ```
2. **Bổ sung `readonly provider?: AiProvider` vào Deps (mặc định `'openai'`):**
   - Cập nhật `ExecuteTextDeps` (`execute-text.ts`), `ExecuteModerationDeps` (`execute-moderation.ts`), `ExecuteEmbeddingDeps` (`execute-embedding.ts`), `ExecuteTranscriptionDeps` (`execute-transcription.ts`), `CheckAiStatusDeps` (`check-ai-status.ts`).
3. **Thay thế toàn bộ chuỗi `'openai'` gán cứng trong:**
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
     - Giữ nguyên cấu trúc trả về `{ summarize, translate, noticeVersion }`.

---

### Bước 4: Xây dựng Outbound Adapter cho Google (`services/ai/internal/adapters/outbound/google/`)

Tạo thư mục `services/ai/internal/adapters/outbound/google/` sử dụng SDK chính thức `@google/genai/web`:

1. **`services/ai/internal/adapters/outbound/google/executor.ts`**
   - Import từ `@google/genai/web` và `@ai/domain/index.js`:
     ```ts
     import { GoogleGenAI, ApiError } from '@google/genai/web';
     import { classifyProviderError, createRedactor, ProviderErrorClassification } from '@ai/domain/index.js';
     ```
   - Định nghĩa interface mỏng `GoogleGenAiSdkClient` (chứa `models.generateContent` và `models.embedContent`) để unit test có thể truyền fake client qua `clientFactory` mà không cần gọi mạng.
   - `GoogleExecutorConfig`:
     - `apiKey: string | (() => Promise<string>)`
     - `timeoutMs?: number` (mặc định `7_000`)
     - `maxRetries?: number` (mặc định `1`)
     - `maxRetryWaitMs?: number` (mặc định `1_000` — tuân thủ `AGENTS.md` Rule 20)
     - `clientFactory?: (apiKey: string, timeoutMs: number) => GoogleGenAiSdkClient`
   - Khởi tạo SDK chuẩn (cache client theo `apiKey` đã resolve):
     ```ts
     new GoogleGenAI({
       apiKey,
       httpOptions: {
         timeout: timeoutMs,
         retryOptions: { attempts: 1 }, // Tắt p-retry nội bộ của SDK (mặc định 5 lần / 60s)
       },
     })
     ```
   - Hàm `execute<T>(operation: (client: GoogleGenAiSdkClient) => Promise<Result<T, AppError>>): Promise<Result<T, AppError>>`:
     - Lấy `apiKey` (nếu rỗng → trả `err(unavailable('AI provider is not configured'))`, fail-closed).
     - Thực thi `operation(client)` trong vòng lặp `attempts <= maxRetries`.
     - Khi bắt được `ApiError` (hoặc error object có `typeof status === 'number'`), phân loại qua `classifyProviderError(status, error.message)`:
       - Nếu `classified.isRetryable && attempts <= maxRetries` → chờ `calculateBackoffMs(attempts, classified.retryAfterSec)` (có trần `maxRetryWaitMs`) rồi thử lại.
       - Nếu hết lượt hoặc không retryable → ẩn secret qua `createRedactor([apiKey])` (two-pass redaction) và map sang `AppError` (`rateLimited`, `unavailable`, `invalid`, `Internal`).
     - Khi bắt được lỗi timeout (`AbortError` / `TimeoutError` / message chứa `timed out` hoặc `aborted`) hoặc lỗi mạng → retry tối đa `maxRetries`, sau đó trả `err(unavailable(redactor(message)))`.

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
     - Gọi `client.models.embedContent({ model, contents: [...texts] })`.
     - Dùng `isFiniteNumber` từ `@ai/domain/index.js` kiểm tra `response.embeddings` là mảng có độ dài bằng `texts.length`, mỗi phần tử có `values` là mảng số hữu hạn (`number[]`) không rỗng.
     - Tính `totalTokens` từ `response.usageMetadata?.totalTokenCount` (nếu API không trả `usageMetadata`, ước lượng bảo thủ `Math.max(1, Math.ceil(totalChars / 3))`).
     - Trả về `ok({ embeddings, totalTokens, model })`.

4. **`services/ai/internal/adapters/outbound/google/moderation-adapter.ts`**
   - Implement `ModerationProviderPort` (`createGoogleModerationAdapter(executor: GoogleGenAiExecutor, model = 'gemini-2.5-flash')`):
     - Sử dụng `client.models.generateContent` với `config: { responseMimeType: 'application/json', temperature: 0 }` để phân loại an toàn nội dung theo đúng schema `ModerationCategoryScores`.
     - Nếu `response.promptFeedback?.blockReason` có mặt → trả ngay `ok({ flagged: true, categories: ['safety_blocked'], categoryScores: {}, model })`.
     - Parse JSON và kiểm tra kiểu dữ liệu bằng runtime type guards (`isRecord`, `parseNumberRecord` từ `@ai/domain/index.js`) trước khi trả `ok(...)`.

5. **`services/ai/internal/adapters/outbound/google/index.ts`**
   - Barrel file export `createGoogleGenAiExecutor`, `createGoogleTextAdapter`, `createGoogleEmbeddingAdapter`, `createGoogleModerationAdapter` và các types liên quan.

---

### Bước 5: Cập nhật Inbound HTTP, Entrypoints, Client Seam, Dev Server & Terraform

1. **`services/ai/internal/adapters/inbound/http/types.ts` & `handlers.ts`**
   - Thêm `readonly provider?: AiProvider | undefined;` vào `AiDeps` (`types.ts`).
   - Trong `handlers.ts`:
     - Tại `getConsent` (dòng 203): `const provider = request.query['provider'] ?? deps.provider ?? 'openai';`
     - Tại `postConsent` (dòng 229): `const { feature, provider = deps.provider ?? 'openai', noticeVersion = AI_PRIVACY_NOTICE_VERSION, consented } = request.body;`

2. **`clients/web/src/modules/chat/services/aiService.ts` & `aiService.real.ts`**
   - Tại `clients/web/src/modules/chat/services/aiService.ts:10`:
     ```ts
     export type ClientConsentRequest = Omit<RecordConsentRequest, 'userId' | 'provider'> & {
       readonly provider?: AiProvider;
     };
     ```
   - Tại `clients/web/src/modules/chat/services/aiService.real.ts:9-17`:
     ```ts
     recordConsent: ({ feature, noticeVersion, consented, provider }) =>
       apiCall(() =>
         httpClient.post<RecordConsentResponse>('/ai/consent', {
           feature,
           ...(provider !== undefined ? { provider } : {}),
           noticeVersion,
           consented,
         } satisfies ClientConsentRequest),
       ),
     ```
   - Nhờ vậy khi `useAiStatus.ts` gọi `aiService.recordConsent({ feature, noticeVersion, consented: true })` (không truyền `provider`), server `postConsent` sẽ tự động dùng `deps.provider ?? 'openai'` — khớp 100% với provider mà `checkAiStatus` và `executeText` kiểm tra, đồng thời không làm thay đổi `AiStatusResponse`.

3. **`services/ai/internal/entrypoints/http/lambda.ts`**
   - Đọc `const activeProvider: AiProvider = process.env['AI_PROVIDER'] === 'google' ? 'google' : 'openai';`.
   - Đọc biến môi trường `GEMINI_API_KEY` (khi `activeProvider === 'google'`) hoặc `OPENAI_API_KEY` (khi `activeProvider === 'openai'`); nếu trống thì đọc từ SSM Parameter Store qua `ssmAiApiKeyParam(env, activeProvider)` (`/ott-chat/${env}/ai-provider-google-api-key` hoặc `/ott-chat/${env}/ai-provider-openai-api-key`).
   - Khởi tạo bộ adapter tương ứng (`google` hoặc `openai`) ở module top-level ngoài handler (`AGENTS.md` Rule 8) và truyền `provider: activeProvider` vào `createHandler(...)`.

4. **`tools/dev-server/main.ts` (`loadAiDeps`, dòng 535–578)**
   - Đọc `const activeProvider = process.env['AI_PROVIDER'] === 'google' ? 'google' : 'openai';`.
   - Nếu `activeProvider === 'google'`, nạp `@ai/adapters/outbound/google/index.js` với `apiKey: process.env['GEMINI_API_KEY'] ?? ''`; ngược lại dùng `@ai/adapters/outbound/openai/index.js` với `process.env['OPENAI_API_KEY'] ?? ''`, và truyền `provider: activeProvider` vào `AiDeps`.

5. **`terraform/live/dev/services.tf` (Dòng 163)**
   - Khai báo `ai_provider = "openai"` (hoặc `"google"` khi chuyển môi trường dev sang Google) trong `locals` của `terraform/live/dev/services.tf` và truyền vào environment của `ai` Lambda tại dòng 163:
     ```hcl
     each.value.reads_ai_ssm ? {
       OTT_ENV     = local.environment
       AI_PROVIDER = local.ai_provider
     } : {},
     ```
   - IAM policy `data "aws_iam_policy_document" "ai_ssm"` trong `terraform/live/dev/event-bus.tf:90-97` đã cấp quyền `ssm:GetParameter` cho `parameter/ott-chat/${local.environment}/ai-*`, nên tự động bao phủ `/ott-chat/dev/ai-provider-google-api-key`.

6. **Biến môi trường & Scripts (`.env.example`, `scripts/write-local-env.sh`, `scripts/put-secrets.sh`)**
   - Thêm `AI_PROVIDER=openai` và `GEMINI_API_KEY=` vào `.env.example` (dòng 43) và `scripts/write-local-env.sh` (dòng 54).
   - Thêm `put_optional ai-provider-google-api-key "${prefix}_GEMINI_API_KEY"` vào `scripts/put-secrets.sh` (dòng 63).

---

### Bước 6: Kế hoạch Kiểm thử (Unit Tests, Integration & Architecture Gates)

1. **Unit tests mới cần viết (`services/ai/tests/unit/`):**
   - `adapters/google-executor.test.ts`:
     - Kiểm tra fail-closed khi `apiKey` rỗng (`503 UNAVAILABLE`).
     - Kiểm tra truyền `retryOptions: { attempts: 1 }` vào SDK và thực thi bounded retry khi gặp lỗi 429 (`RateLimited`) / 503 (`ServerUnavailable`), tôn trọng trần `maxRetryWaitMs = 1_000`.
     - Kiểm tra KHÔNG retry khi gặp 429 `RESOURCE_EXHAUSTED` kèm `quota`/`billing` (`QuotaExceeded` → `503 UNAVAILABLE`), 400 `API_KEY_INVALID` (`AuthenticationFailed` → `503 UNAVAILABLE`), hoặc 401/403/400 thông thường.
     - Kiểm tra two-pass redaction ẩn sạch `AIza...`, `"x-goog-api-key"`, và `?key=...` trong thông báo lỗi trả về.
   - `adapters/google-text-adapter.test.ts`:
     - Kiểm tra truyền đúng `model`, `contents`, `systemInstruction`, `maxOutputTokens`, `temperature` vào `models.generateContent`.
     - Kiểm tra trích xuất `promptTokenCount` và `candidatesTokenCount` từ `usageMetadata`.
     - Kiểm tra trả `503 UNAVAILABLE` khi `response.text` rỗng hoặc thiếu.
   - `adapters/google-embedding-adapter.test.ts`:
     - Kiểm tra gọi `models.embedContent` với batch `contents: string[]` và validate mảng vector trả về.
   - `adapters/google-moderation-adapter.test.ts`:
     - Kiểm tra xử lý `promptFeedback.blockReason` và parse JSON classification.

2. **Unit tests hiện có cần cập nhật / mở rộng:**
   - `services/ai/tests/unit/domain/catalog.test.ts`: Thêm test cho `gemini-2.5-flash` (`300_000` / `2_500_000`), `text-embedding-004` (`25_000`), `gemini-2.5-flash-moderation` (`0` / `0`), `gemini-2.5-flash-transcription`, và `defaultModelForFeature(feature, 'google')` cho cả 6 `AiFeature`.
   - `services/ai/tests/unit/domain/pricing.test.ts`: Thêm test `estimateWorstCaseCost('summarize', 3000, undefined, 'google')` để xác minh tính đúng đơn giá của `gemini-2.5-flash`.
   - `services/ai/tests/unit/adapters/redact.test.ts`: Thêm test redact key `AIza...`, header `x-goog-api-key`, và query `?key=AIza...`.
   - `services/ai/tests/unit/application/check-and-reserve.test.ts`: Thêm test xác nhận `checkAndReserve` với `provider: 'google'` đặt giữ chỗ (`reservedCostMicroUsd`) theo đơn giá của `gemini-2.5-flash` chứ không phải `gpt-4o-mini`.
   - `services/ai/tests/unit/application/execute-text.test.ts` & `check-ai-status.test.ts`: Thêm test case chạy với `provider: 'google'`.
   - `services/ai/tests/unit/adapters/http-handlers.test.ts`: Thêm test `POST /api/v1/ai/consent` khi không gửi `provider` trong body mà `deps.provider === 'google'` thì lưu consent dưới `provider: 'google'`.

3. **Tài liệu & Ubiquitous Language (`AGENTS.md` Maintenance Rule 1):**
   - Cập nhật `GLOSSARY.md` mục `AI Gateway` và `docs/decisions.md` (`D-142`) ghi nhận hỗ trợ đa provider (`openai`, `google` qua `@google/genai/web`) và phiên bản privacy notice `2026-11-15`.

4. **Các lệnh kiểm chứng (Verification Gates) khi thực thi:**
   ```bash
   pnpm install --frozen-lockfile
   pnpm --filter @ott/ai typecheck
   pnpm --filter @ott/web typecheck
   pnpm vitest run services/ai clients/web/src/modules/chat/hooks/useAiStatus.test.ts
   ./scripts/bundle-service.sh ai
   make lint-arch
   make ci
   ```
   - Trong đó `./scripts/bundle-service.sh ai` xác nhận `dist/lambda/ai-http/function.zip` vượt qua `scripts/guard-files.sh` (không chứa `child_process`, `eval`, `new Function`).
