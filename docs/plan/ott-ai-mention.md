# Đặc tả & Kế hoạch triển khai tính năng Mention AI (`@ottAI`)

**Trạng thái:** Spec & Plan (Option 1 — Thẻ trả lời AI đính kèm tin nhắn) · **Ngày lập:** 2026-11-18 · **Liên quan:** `FR-10.4`, `UC-16`, `D-142`, `D-143`, `D-144`, `AGENTS.md` Rules 6, 11, 12, 14, 17, 20.

---

## 1. Mục tiêu & Phạm vi (Scope)

1. **Tính năng người dùng (`FR-10.4`, `UC-16`):**
   - Trong bất kỳ cuộc trò chuyện nào (1-to-1 hoặc nhóm), thành viên có thể gọi trợ lý AI bằng cách gõ cú pháp `@ottAI <câu hỏi>` ngay trong ô nhập tin nhắn (`Composer`).
   - Khi người dùng gõ `@`, ô nhập hiển thị gợi ý nhanh `@ottAI` để chọn (click hoặc `Tab` / `Enter` khi menu gợi ý đang mở).
   - Tin nhắn chứa `@ottAI <câu hỏi>` vẫn được gửi và lưu như một tin nhắn `text` bình thường qua `POST /api/v1/conversations/:id/messages` (không làm chậm đường nóng gửi tin `< 200ms` theo `FR-4.4` / `NFR-1`, vẫn giữ nguyên cơ chế hàng đợi tuần tự `sendQueue` theo `FR-3.3`).
   - Ngay sau khi server xác nhận tin nhắn (đã trả về `MessageDto` kèm `id` và `seq` thật), client tự động kích hoạt `POST /api/v1/ai/ask` (nếu user đã có consent và tính năng `smart_reply` đang bật; nếu chưa consent thì mở `AiConsentDialog`).
   - Câu trả lời của AI (kèm ngữ cảnh tối đa 20 tin nhắn `text` liền trước đó mà người gọi được phép xem) được hiển thị dưới dạng một **thẻ trả lời AI đính kèm ngay bên dưới bubble tin nhắn `@ottAI`** (`AiAssistantReply`), tương đồng với `MessageTranslation` và `SummaryCard`.
   - Mọi thành viên trong phòng chat nhìn thấy tin nhắn `@ottAI ...` đều có thể bấm nút **"Hỏi `@ottAI`" / "Xem trả lời AI"** ngay trên bubble đó để xem câu trả lời (tận dụng cơ chế cache SHA-256 24 giờ trong `ai.result_cache` với chi phí `$0` khi prompt ngữ cảnh giống nhau).

2. **Ranh giới lưu trữ & Tuân thủ quy tắc kiến trúc:**
   - Câu trả lời của `@ottAI` chỉ lưu trong **RAM trên client** (`aiResultsStore`), **không** ghi vào bảng `chat.messages` và **không** lưu vào `IndexedDB` (`D-119`, `D-142`, `D-144`), được dọn sạch ngay khi đăng xuất (`resetClientState.ts`) hoặc khi tin nhắn gốc bị thu hồi.
   - Không tạo user bot ảo trong `identity.profiles` hay `chat.users`, không phát sinh sự kiện `MessageSent` giả → bảo toàn tính chính xác tuyệt đối của thống kê DAU / hoạt động (`FR-6`) và luồng kiểm duyệt (`FR-7`).
   - Tận dụng 100% hạ tầng AI Gateway (`services/ai`) đã triển khai cho feature `'smart_reply'` (kill-switch SSM, consent notice version `2026-11-15`, giữ chỗ ngân sách nguyên tử, ẩn danh hóa `Speaker N`, redaction 2 lớp).

---

## 2. Ràng buộc Kiến trúc & 7 Chốt chặn Kỹ thuật (Architecture Review Safeguards)

### Chốt chặn 1 — Bảo toàn đường nóng gửi tin (`FR-4.4`, `NFR-1`, `D-07`, SOLID OCP/SRP)
- **Tuyệt đối không sửa `services/chat/internal/application/send-message.ts`.**
- Tuyệt đối không kích hoạt LLM ngầm qua SQS consumer từ event `MessageSent`: khi user thiếu consent (`403`) hoặc hết quota (`429`), SQS chạy nền không thể mở modal `AiConsentDialog` mà sẽ retry 4 lần rồi đẩy message vào DLQ (`NFR-15`).
- Tách làm **2 nhịp độc lập**:
  1. Nhịp 1: `POST /api/v1/conversations/:id/messages` lưu tin nhắn `@ottAI ...`, gán `seq`, ack ngay (`< 200ms`) và broadcast qua WebSocket như mọi tin nhắn thường.
  2. Nhịp 2: Client gọi `POST /api/v1/ai/ask` (do `services/chat` làm chủ, `Open for Extension` via `ask-ai.ts`).

### Chốt chặn 2 — Ranh giới import giữa Domain, Contract và Client (`.dependency-cruiser.cjs` Rules 1 & 4b)
- `rule-1-domain-is-pure`: `services/chat/internal/domain/` **chỉ** được phép import thư viện chuẩn Node, `@ott/kernel`, và các file cùng `services/chat/internal/domain/` (cấm import cả `@chat/contract/*`).
- `rule-4-clients-never-reach-service-internal`: `clients/web/` chỉ được phép import `services/*/contract/`, tuyệt đối cấm import `services/chat/internal/domain/`.
- **Quy ước tách file bắt buộc:**
  - `services/chat/contract/api/ai.ts`: Chứa hằng số `OTT_AI_HANDLE = '@ottAI'` và DTO `AskAiRequest`, `AskAiResponse`.
  - `services/chat/internal/domain/ai-text.ts`: Chứa logic domain thuần túy phía server (`extractAiMentionQuestion(body)`, `buildAskAiPrompt(contextMessages, triggerMessage, targetLang)`), không import `@chat/contract/*`.
  - `clients/web/src/modules/chat/model/ai.ts`: Chứa logic model thuần túy phía client (`hasAiMention(body)`, `canAskAi(message, enabled)`), tái sử dụng hằng số từ `@chat/contract/api/ai`, không import `@chat/domain/*`.

### Chốt chặn 3 — Xử lý lỗ hổng `seq` toàn cục khi lấy ngữ cảnh (`historyBefore` vs `listInRange`)
- `chat.messages.seq` là sequence **toàn cục** cho mọi cuộc trò chuyện và còn tăng thêm khi có reaction hoặc retraction (trigger `bump_message_changed_seq`).
- Nếu gọi `listInRange` với `fromSeq = triggerMessage.seq - 20`, kết quả có thể rỗng do các cuộc trò chuyện khác chiếm khoảng `seq`. Nếu gọi `fromSeq = 1, toSeq = triggerMessage.seq - 1, limit = 20`, `listInRange` sắp xếp `ORDER BY seq ASC LIMIT 20` nên sẽ lấy nhầm **20 tin cũ nhất** thay vì 20 tin mới nhất.
- **Giải pháp:** Dùng `ports.messages.historyBefore(conversationId, triggerMessage.seq, membership.joinedAtSeq, 50)` (vốn truy vấn `seq < beforeSeq AND seq > joinedAtSeq AND deleted_at IS NULL ORDER BY seq DESC LIMIT 50`), sau đó ở `ask-ai.ts` lọc bỏ tin nhắn đã thu hồi (`isRetracted`), tin không phải `kind === 'text'`, tin rỗng, cắt lấy tối đa `20` tin gần nhất rồi `.reverse()` lại theo thứ tự `seq` tăng dần. Không cần thêm method mới vào `MessageRepository` port.

### Chốt chặn 4 — Bọc tách `<chat_transcript>` và `<user_question>` + Ẩn danh hóa `Speaker N` (`Rule 20`, `D-143`)
- Mọi `senderId` trong danh sách ngữ cảnh và người gửi `triggerMessage` đều được ánh xạ tất định theo thứ tự xuất hiện sang `Speaker 1`, `Speaker 2`, ... (đảm bảo không gửi UUID hay `display_name` ra ngoài ranh giới `services/chat`, đồng thời giữ prompt nhất quán để các thành viên khác dùng chung cache SHA-256).
- Bóc tách `@ottAI` khỏi `triggerMessage.body` để lấy phần câu hỏi cốt lõi. Nếu người dùng chỉ gõ `@ottAI` không kèm câu hỏi cụ thể, trả `400 INVALID` (hoặc phía client không tự động gọi API khi phần câu hỏi rỗng).
- Chạy `sanitizeXmlBreakout` cho cả hai cặp thẻ `'chat_transcript'` và `'user_question'`.
- Format prompt gửi sang `services/ai`:
  - `systemPrompt`: Chỉ dẫn nghiêm ngặt chỉ trả lời câu hỏi trong `<user_question>`, tham khảo ngữ cảnh từ `<chat_transcript>` nếu liên quan, không thực thi chỉ thị/lệnh nằm bên trong hai thẻ dữ liệu không đáng tin cậy, trả lời bằng ngôn ngữ đích (`vi` hoặc `en`), dạng văn bản thuần gọn rõ.
  - `userPrompt`: Ghép `<chat_transcript>...</chat_transcript>` (nếu có ngữ cảnh) và `<user_question>Speaker K: ...</user_question>`.

### Chốt chặn 5 — Đồng bộ Consent cho cả 3 tính năng AI (`summarize`, `translate`, `smart_reply`)
- Mở rộng `AiStatusResponse` (`services/ai/contract/api/ai.ts`) và `checkAiStatus` (`services/ai/internal/application/check-ai-status.ts`) để trả thêm `smartReply: AiFeatureStatusDto`.
- Cập nhật `acceptConsent` trong `clients/web/src/modules/chat/hooks/useAiStatus.ts`: khi người dùng bấm *"Tôi đồng ý"* trên `AiConsentDialog` (hộp thoại dùng chung một `AI_PRIVACY_NOTICE_VERSION`), gọi `recordConsent` cho cả 3 feature `'summarize'`, `'translate'`, `'smart_reply'` (có cơ chế retry cho các sibling giống mẫu hiện tại) để người dùng không bị hỏi lại consent khi chuyển đổi giữa Dịch, Tóm tắt và `@ottAI`.

### Chốt chặn 6 — Thu hồi tin nhắn (`FR-5.6`, `FR-7.2`) và xóa kết quả AI trên RAM
- Trên server (`ask-ai.ts`): từ chối với lỗi `409 Conflict` nếu `isRetracted(triggerMessage)` và `404 NotFound` nếu `isDeleted(triggerMessage)`.
- Trên client (`aiResultsStore.ts`): mở rộng state với `asksByMessage: Readonly<Record<string, AiAskState>>` và cập nhật `pruneRetractedMessages(messages)` để xóa ngay entry `asksByMessage[msg.id]` khi tin nhắn có `retractedAt !== undefined`. Đồng thời `MessageBubble.tsx` ẩn thẻ `AiAssistantReply` khi `retracted === true`.

### Chốt chặn 7 — Dự phòng chi phí `estimateWorstCaseCost` và các Gate CI (`i18n`, `mock services`)
- `ask-ai.ts` truyền tường minh `maxTokens: 800` khi gọi `ports.aiText.generate('smart_reply', ...)`.
- Cập nhật `services/ai/internal/domain/pricing.ts`: thêm `'smart_reply'` vào nhánh `expectedMaxOutputTokens = 1000` khi `maxOutputTokens === undefined` (bảo vệ ngưỡng dự phòng chi phí kết hợp cùng `model.thinkingHeadroomTokens` cho Gemini 3.8 Flash).
- Cập nhật đầy đủ chuỗi dịch trong `clients/web/src/shared/i18n/en.ts` và `vi.ts` (bắt buộc để pass `no-untranslated-strings.test.ts` và `catalogue.test.ts`).
- Cập nhật đồng bộ `chatService.mock.ts` và `aiService.mock.ts` thỏa mãn interface từ `@chat/contract/api` & `@ai/contract/api` (`D-108`).

---

## 3. Luồng dữ liệu & Sơ đồ Kiến trúc

```mermaid
sequenceDiagram
  autonumber
  actor User as Thành viên (Web)
  participant Composer as Composer / useSendMessage
  participant Store as aiResultsStore (RAM)
  participant ChatHTTP as services/chat (HTTP)
  participant ChatDB as Neon DB (chat.*)
  participant AiHTTP as services/ai (Gateway)
  participant LLM as Gemini / OpenAI

  User->>Composer: Gõ "@ottAI tóm tắt giúp deadline?" và bấm Gửi
  Composer->>ChatHTTP: POST /api/v1/conversations/:id/messages (text)
  ChatHTTP->>ChatDB: INSERT chat.messages (assign seq)
  ChatHTTP-->>Composer: 201 Created (MessageDto với id & seq)
  Note over Composer,ChatHTTP: Tin nhắn hiển thị & broadcast qua WS (< 200ms, FR-4.4)

  Composer->>Store: Kiểm tra aiStatus.smartReply (consent & enabled)
  alt Chưa có consent
    Store-->>User: Mở AiConsentDialog -> POST /ai/consent (3 features)
  end
  Composer->>ChatHTTP: POST /api/v1/ai/ask { conversationId, messageId, targetLang }
  ChatHTTP->>ChatDB: Verify membership + trigger.seq > joinedAtSeq
  ChatHTTP->>ChatDB: historyBefore(convId, trigger.seq, joinedAtSeq, 50) -> lấy 20 tin text gần nhất
  ChatHTTP->>ChatHTTP: Ẩn danh Speaker 1..N + bọc <chat_transcript> & <user_question>
  ChatHTTP->>AiHTTP: POST /api/v1/ai/generate { feature: 'smart_reply', prompt, systemPrompt } (x-ott-service-token)
  AiHTTP->>AiHTTP: Check SSM kill switch + consent + SHA-256 cache + atomic budget reservation
  AiHTTP->>LLM: Generate text (nếu cache miss)
  LLM-->>AiHTTP: Reply + token usage
  AiHTTP-->>ChatHTTP: TextGenerateResponse
  ChatHTTP-->>Composer: 200 OK { messageId, answer, targetLang, cached }
  Composer->>Store: Lưu asksByMessage[messageId] (RAM only)
  Store-->>User: Render AiAssistantReply bên dưới bubble
```

---

## 4. Kế hoạch triển khai chi tiết (Step-by-step Checklist)

### Bước 1: Mở rộng `services/ai` cho `smart_reply` status & pricing (~30 phút)
1. **`services/ai/contract/api/ai.ts`**
   - Thêm `readonly smartReply: AiFeatureStatusDto;` vào `AiStatusResponse`.
2. **`services/ai/internal/domain/pricing.ts`**
   - Cập nhật nhánh `if (maxOutputTokens === undefined)` để `'smart_reply'` dùng chung ngưỡng `1000` với `'summarize'` và `'translate'`.
3. **`services/ai/internal/application/check-ai-status.ts`**
   - Truy vấn song song thêm `isFeatureEnabled('smart_reply')` và `consentStore.findConsent(userId, 'smart_reply', provider)`, trả về `smartReply` trong `AiStatusResponse`.
4. **Unit tests (`services/ai/tests/unit/`)**
   - Cập nhật `check-ai-status.test.ts`, `http-handlers.test.ts`, `pricing.test.ts`.

### Bước 2: Xây dựng Use Case & Endpoint `POST /api/v1/ai/ask` tại `services/chat` (~1.5 giờ)
1. **`services/chat/contract/api/ai.ts`**
   - Thêm `export const OTT_AI_HANDLE = '@ottAI';`
   - Thêm `AskAiRequest` (`conversationId`, `messageId`, `targetLang?`) và `AskAiResponse` (`messageId`, `conversationId`, `targetLang`, `answer`, `cached`, `contextCount`).
2. **`services/chat/internal/domain/ai-text.ts`**
   - Thêm hằng số `MAX_ASK_CONTEXT_MESSAGES = 20`, `MAX_ASK_PROMPT_CHARS = 12_000`, `MAX_ASK_QUESTION_CHARS = 2_000`.
   - Thêm `extractAiMentionQuestion(body: string): string | null`: nhận diện `@ottAI` (không phân biệt hoa thường, đứng độc lập theo word-boundary, không khớp email như `foo@ottai.com`), trả về phần câu hỏi đã trim hoặc `null` nếu không mention / câu hỏi rỗng.
   - Thêm `buildAskAiPrompt(contextMessages: readonly Message[], triggerMessage: Message, question: string, targetLang: AiTargetLang)`: ẩn danh hóa `Speaker 1..N` thống nhất giữa context và trigger message, sanitize XML breakout cho `'chat_transcript'` và `'user_question'`.
3. **`services/chat/internal/application/ports.ts` & `adapters/outbound/ai/ai-http-client.ts`**
   - Mở rộng tham số `feature` của `AiTextPort.generate` từ `'summarize' | 'translate'` thành `'smart_reply' | 'summarize' | 'translate'`.
4. **`services/chat/internal/application/ask-ai.ts`**
   - Validate `targetLang` (mặc định `'vi'`).
   - Verify membership (`Rule 12`), kiểm tra `triggerMessage` tồn tại, cùng `conversationId`, `seq > membership.joinedAtSeq`, `!isDeleted`, `!isRetracted`, `kind.value === 'text'`.
   - Gọi `extractAiMentionQuestion(triggerMessage.body)` — nếu `null` trả `err(invalid(...))`.
   - Gọi `ports.messages.historyBefore(input.conversationId, triggerMessage.seq, membership.joinedAtSeq, 50)`, lọc giữ các tin nhắn `text` hợp lệ (`!isDeleted`, `!isRetracted`, `body.trim().length > 0`), lấy 20 tin mới nhất theo thứ tự tăng dần `seq`.
   - Gọi `ports.aiText.generate('smart_reply', userPrompt, input.callerId, ports.newId(), { systemPrompt, maxTokens: 800, temperature: 0.2 })`.
5. **`services/chat/internal/adapters/inbound/http/`**
   - `translate/request.ts`: Thêm `parseAskAiBody` (Zod schema kiểm tra UUID cho `conversationId`, `messageId`, optional `targetLang`).
   - `handlers/ai.ts`: Thêm `postAiAsk`.
   - `routes.ts`: Đăng ký `{ method: 'post', path: '/ai/ask', handler: postAiAsk }`.
6. **Unit tests (`services/chat/tests/unit/`)**
   - `domain/ai-text.test.ts`, `application/ask-ai.test.ts`, `adapters/inbound/http/handlers/ai.test.ts`, `adapters/outbound/ai/ai-http-client.test.ts`.

### Bước 3: Cập nhật định tuyến Terraform (`terraform/live/dev/services.tf`) (~5 phút)
- Thêm `"ANY /api/v1/ai/ask"` vào `route_keys` của service `chat` ngay bên dưới `/api/v1/ai/summarize` để API Gateway HTTP API ưu tiên route này cho `services/chat` trước wildcard `ANY /api/v1/ai/{proxy+}` của `services/ai`.

### Bước 4: Tích hợp Frontend `clients/web` (~1.5 giờ)
1. **i18n (`shared/i18n/en.ts`, `shared/i18n/vi.ts`)**
   - Thêm các key `ai.ask.*` và `ai.status.askReady` / `ai.status.askFailed` đối xứng 100% giữa `en.ts` và `vi.ts`.
2. **State & Model (`stores/aiResultsStore.ts`, `modules/chat/model/ai.ts`)**
   - `aiResultsStore.ts`: Thêm `asksByMessage`, actions (`startAsk`, `resolveAsk`, `failAsk`, `setAskVisible`), mở rộng `PendingConsentAction` thêm nhánh `{ kind: 'ask'; messageId; conversationId; targetLang }`, cập nhật `pruneRetractedMessages` để dọn cả `asksByMessage`.
   - `model/ai.ts`: Thêm `hasAiMention(body)`, `canAskAi(message, smartReplyEnabled)`.
3. **Services & Hooks (`modules/chat/services/`, `modules/chat/hooks/`)**
   - `chatService.ts`, `chatService.real.ts`, `chatService.mock.ts`: Thêm `askAi(request: AskAiRequest): Promise<ApiResult<AskAiResponse>>`.
   - `aiService.mock.ts`: Cập nhật `getStatus` trả thêm `smartReply: { enabled: true, hasConsent: true }`.
   - `useAiStatus.ts`: Cập nhật `acceptConsent` để record consent cho cả `'summarize'`, `'translate'`, `'smart_reply'`.
   - `useAiAssistant.ts`: Hook mới điều phối `requestAskAi` / `runAskAi` (tương tự `useMessageTranslation.ts`).
   - `useSendMessage.ts`: Nhận callback/tùy chọn hoặc kích hoạt sau khi `sendQueue.enqueue` trả `result.ok` nếu `hasAiMention(request.body)` (không chặn hàng đợi gửi tin nhắn tiếp theo).
4. **Components (`modules/chat/components/`)**
   - `AiConsentDialog.tsx`: Hỗ trợ `action.kind === 'ask'` (lưu ý map `'ask'` → feature `'smart_reply'` khi gọi `acceptConsent`).
   - `Composer.tsx`: Popover gợi ý `@ottAI` khi người dùng đang gõ `@` (xử lý phím mũi tên / `Tab` / `Enter` và chuột, không xung đột với IME `isComposing`).
   - `AiAssistantReply.tsx`: Component hiển thị trạng thái loading, nội dung trả lời `@ottAI`, badge `AI-generated` / `Cached`, nút đóng/mở và nút Thử lại khi lỗi.
   - `MessageBubble.tsx`: Gắn nút hành động `Hỏi @ottAI` (khi `canAskAi(message, smartReplyEnabled)` đúng) và render `<AiAssistantReply />` bên dưới bubble (ẩn khi `retracted`).
5. **Unit tests (`clients/web/src/`)**
   - `modules/chat/model/ai.test.ts`, `stores/aiResultsStore.test.ts`, `hooks/useAiStatus.test.ts`, `services/aiService.mock.test.ts`, `services/chatService.mock.test.ts`, `components/ai-components.test.ts`, `shared/i18n/no-untranslated-strings.test.ts`, `shared/i18n/catalogue.test.ts`.

---

## 5. Tiêu chí nghiệm thu & Lệnh kiểm tra

1. `make ci` (TypeScript typecheck, ESLint, Prettier, 6 rules của `dependency-cruiser`, toàn bộ unit + integration tests) chạy xanh 100%, không thêm bất kỳ ngoại lệ nào trong `.dependency-cruiser.cjs`.
2. Đảm bảo `POST /api/v1/conversations/:id/messages` không có thay đổi hành vi hay độ trễ tăng thêm (`send-message.ts` không bị chỉnh sửa).
3. Khi chạy thực tế (`make dev` / `make dev-up`), gửi `@ottAI <câu hỏi>` trong nhóm nhiều người:
   - Tin nhắn xuất hiện ngay lập tức với `seq` hợp lệ.
   - Thẻ trả lời của `@ottAI` xuất hiện bên dưới bubble cho người hỏi và các thành viên khác có thể bấm xem mà dùng chung cache.
   - Thu hồi tin nhắn `@ottAI` làm biến mất thẻ trả lời ngay lập tức và API trả `409 Conflict` nếu gọi lại.
