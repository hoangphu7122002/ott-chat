import type { MessageKey } from './en';

/**
 * Vietnamese as a person would write it, not as a translator would.
 *
 * The target is how Zalo words things — `Nhắn tin`, `Gửi`, `Tìm kiếm`,
 * `Đăng xuất`, `Thành viên`, `Đã xem`, `Thu hồi` — which is terse. `Đang gửi…`,
 * never `Đang gửi tin nhắn…`.
 *
 * The annotation is the point: `Record<MessageKey, string>` makes a missing
 * string a **compile error** and an extra one an excess-property error, so this
 * file cannot drift from `en.ts` in either direction.
 */
export const vi: Record<MessageKey, string> = {
  /* Shell — the nav rail, the tab bar, and the frame every screen sits in. */
  'nav.chats': 'Tin nhắn',
  'nav.contacts': 'Danh bạ',
  'nav.statistics': 'Thống kê',
  'nav.profile': 'Cá nhân',
  'nav.signOut': 'Đăng xuất',
  'nav.signedInAs': 'Đang đăng nhập với tên {name}',
  'nav.landmark': 'Điều hướng chính',
  'nav.skipToContent': 'Đến nội dung chính',
  'nav.noConversationSelected': 'Chọn một cuộc trò chuyện để bắt đầu',

  /* The language switch. The two language names are endonyms and are NOT
     translated: someone looking for their own language looks for its own name,
     and it is what lets one e2e selector find the control in either language. */
  'settings.language': 'Ngôn ngữ',
  'settings.languageVi': 'Tiếng Việt',
  'settings.languageEn': 'English',

  /* The one wording for a person identity has no profile row for (D-104).
     Not "deleted": a soft-deleted profile still resolves and keeps its name. */
  'person.unknown': 'Người dùng không xác định',

  /* The conversation list pane. `list.landmark` is the accessible name of
     BOTH the shell's <aside> and this pane's <nav> — `tests/e2e/support/fixtures.ts`
     tells them apart by role, and they must not drift apart by name. */
  'list.landmark': 'Danh sách trò chuyện',
  'list.title': 'Tin nhắn',
  'list.newMessage': 'Tin nhắn mới',
  'list.startConversation': 'Bắt đầu trò chuyện',
  'list.loading': 'Đang tải cuộc trò chuyện…',
  'list.empty': 'Chưa có cuộc trò chuyện nào.',
  'list.noMatch': 'Không có cuộc trò chuyện nào khớp với “{query}”.',
  'list.search': 'Tìm kiếm cuộc trò chuyện',
  'list.clearSearch': 'Xoá tìm kiếm',

  /* One row in that list. `row.yesterday` is the only WORD in the row's
     time column; the numeric forms stay hand-formatted — see `formatRowTime`. */
  'row.yesterday': 'Hôm qua',
  'row.noMessages': 'Chưa có tin nhắn',
  'row.unnamedGroup': 'Nhóm chưa đặt tên',
  'row.directMessage': 'Tin nhắn riêng',
  'row.previewFromYou': 'Bạn: {text}',
  'row.previewFromSender': '{name}: {text}',
  'row.unread': '{count} chưa đọc',

  /* The thread: its header, its landmarks, its day separators, its empty and error states. */
  'thread.landmark': 'Cuộc trò chuyện',
  'thread.history': 'Nội dung trò chuyện',
  'thread.back': 'Quay lại danh sách trò chuyện',
  'thread.opening': 'Đang mở cuộc trò chuyện',
  'thread.skipToComposer': 'Đến ô soạn tin nhắn',
  'thread.today': 'Hôm nay',
  'thread.yesterday': 'Hôm qua',
  'thread.members_one': '{count} thành viên',
  'thread.members_other': '{count} thành viên',
  'thread.emptyTitle': 'Chưa có tin nhắn nào',
  'thread.emptyGroup': 'Hãy gửi tin nhắn đầu tiên cho cả nhóm.',
  'thread.emptyDirect': 'Hãy gửi lời chào để bắt đầu cuộc trò chuyện.',
  'thread.emptyDirectNamed': 'Hãy gửi lời chào tới {name} để bắt đầu cuộc trò chuyện.',
  'thread.loadOlder': 'Xem tin nhắn cũ hơn',
  'thread.loadingOlder': 'Đang tải tin nhắn cũ hơn…',
  'thread.notFound': 'Cuộc trò chuyện này không tồn tại.',
  'thread.notMember': 'Bạn không phải thành viên của cuộc trò chuyện này.',

  /* What the thread's live region says when a message arrives. Screen-reader
     only, so it is a sentence rather than a label. */
  'announce.someone': 'Tin nhắn mới',
  'announce.body': '{who}: {body}',
  'announce.retracted': '{who}: đã thu hồi một tin nhắn',
  'announce.attachment': '{who}: đã gửi một tệp đính kèm',

  /* One bubble, and the receipt under it. */
  'bubble.sending': 'Đang gửi…',
  'bubble.retracted': 'Tin nhắn đã thu hồi',
  'bubble.failed': 'Gửi không thành công',
  'bubble.retry': 'Thử lại',
  'read.seenBy': 'Đã xem bởi {who}',
  'read.seenByLabel': 'đã xem bởi {count}',

  /* Reactions. `reaction.pick` and `reaction.chip` are accessible names built
     from a reaction CODE (`like`, `heart`) — the code is domain vocabulary and
     is never translated, only the words around it. */
  'reaction.add': 'Thêm cảm xúc',
  'reaction.group': 'Bày tỏ cảm xúc với tin nhắn này',
  'reaction.pick': 'bày tỏ {code}',
  'reaction.chip': '{code} {count}',
  'reaction.chipMine': '{code} {count}, cảm xúc của bạn',
  'reaction.retract': 'Thu hồi',
  'reaction.retracting': 'Đang thu hồi…',
  'reaction.retractLabel': 'thu hồi tin nhắn',

  /* The composer, and what the attach strip says when a file will not go. */
  'composer.placeholder': 'Nhắn tin',
  'composer.label': 'Tin nhắn',
  'composer.send': 'Gửi',
  'composer.attach': 'Đính kèm tệp',
  'composer.dismiss': 'Bỏ qua',
  'composer.uploadStarting': 'đang bắt đầu…',
  'attach.unsupportedType': 'Không hỗ trợ loại tệp này.',
  'attach.tooLarge': 'Tệp quá lớn — giới hạn là {limit} MB.',
  'attach.posterFailed': 'Không đọc được video này để tạo ảnh xem trước.',
  'attach.uploadFailed': 'Tải lên không thành công — hãy kiểm tra kết nối và thử lại.',

  /* An attachment inside a bubble. */
  'attachment.image': 'Hình ảnh',
  'attachment.imageUnavailable': 'Không tải được hình ảnh',
  'attachment.loadingImage': 'Đang tải hình ảnh…',
  'attachment.loading': 'Đang tải tệp đính kèm…',
  'attachment.file': 'Tệp đính kèm',
  'attachment.alt': 'tệp đính kèm',

  /* Typing. Two keys rather than a plural pair: English changes the whole
     sentence, not the noun's ending — "Someone is typing" has no number in it. */
  'typing.one': 'Ai đó đang soạn tin…',
  'typing.many': '{count} người đang soạn tin…',

  /* Sign in and register. `auth.appName` is the product's name and is the
     same word in both catalogues — it is here so that nothing on this screen is
     a bare literal, not because it is translated. */
  'auth.appName': 'ott chat',
  'auth.email': 'Email',
  'auth.password': 'Mật khẩu',
  'auth.emailPlaceholder': 'ban@vidu.com',
  'auth.signIn': 'Đăng nhập',
  'auth.signingIn': 'Đang đăng nhập…',
  'auth.createAccount': 'Tạo tài khoản',
  'auth.creatingAccount': 'Đang tạo tài khoản…',
  'auth.signInTagline': 'Đăng nhập để tiếp tục các cuộc trò chuyện của bạn.',
  'auth.signUpTagline': 'Tạo tài khoản để bắt đầu trò chuyện.',
  'auth.haveAccount': 'Đã có tài khoản?',
  'auth.newHere': 'Bạn mới dùng lần đầu?',
  'auth.createAnAccount': 'Tạo tài khoản mới',
  'auth.checkYourEmail': 'Đã tạo tài khoản. Hãy kiểm tra email để xác nhận, sau đó đăng nhập.',

  /* Contacts. */
  'contacts.findPeople': 'Tìm người',
  'contacts.searchPlaceholder': 'Tìm theo tên hoặc email',
  'contacts.searchFailed': 'Tìm kiếm không thành công.',
  'contacts.noMatches': 'Không tìm thấy ai.',
  'contacts.yours': 'Danh bạ của bạn',
  'contacts.loading': 'Đang tải danh bạ…',
  'contacts.loadFailed': 'Không tải được danh bạ.',
  'contacts.empty': 'Chưa có liên hệ nào.',
  'contacts.message': 'Nhắn tin',
  'contacts.messageLabel': 'nhắn tin cho {name}',
  'contacts.add': 'Thêm',
  'contacts.remove': 'Xoá',
  'contacts.openFailed': 'Không mở được cuộc trò chuyện: {reason}',
  'contacts.actionFailed': 'Không thực hiện được — hãy thử lại.',

  /* Your own profile. */
  'profile.loading': 'Đang tải trang cá nhân…',
  'profile.loadFailed': 'Không tải được trang cá nhân.',
  'profile.displayName': 'Tên hiển thị',
  'profile.avatarUrl': 'Đường dẫn ảnh đại diện',
  'profile.avatarLabel': 'Ảnh đại diện của bạn',
  'profile.avatarPlaceholder': 'https://…',
  'profile.saveFailed': 'Không lưu được trang cá nhân: {reason}',
  'profile.save': 'Lưu',
  'profile.saving': 'Đang lưu…',

  /* Statistics (the caller's own figures; system-wide ones moved to the admin app, D-125). */
  'chart.loading': 'Đang tải…',
  'chart.loadFailed': 'Không tải được số liệu này.',
  'chart.empty': 'Chưa có dữ liệu.',
  'chart.lineLabel': 'biểu đồ đường',
  'chart.range': '{from} – {to} (UTC)',

  /* Thống kê, phần hai (T28). Xem ghi chú trong `en.ts`: `chart.range` được giữ
     lại nhưng không còn được dùng — `chart.rangeUtc` viết ngày theo cách người
     đọc viết và nói rõ bằng lời rằng dữ liệu tính theo ngày UTC. */
  'stats.window.label': 'Khoảng thời gian',
  'stats.windowDays': '{days} ngày',
  'stats.vsPrevious': 'so với {days} ngày trước đó',
  'stats.delta.none': 'Không đổi',
  'stats.delta.increase': 'tăng',
  'stats.delta.decrease': 'giảm',
  'stats.kind.text': 'Văn bản',
  'stats.kind.image': 'Ảnh',
  'stats.kind.video': 'Video',
  'stats.kind.document': 'Tệp',
  'stats.kind.reaction': 'Cảm xúc',
  'stats.reaction.like': 'Thích',
  'stats.reaction.heart': 'Yêu thích',
  'stats.reaction.haha': 'Haha',
  'stats.reaction.wow': 'Wow',
  'stats.reaction.sad': 'Buồn',
  'stats.reaction.angry': 'Phẫn nộ',
  'chart.rangeUtc': '{from} – {to}, ngày tính theo giờ UTC',
  'chart.noActivity': 'Không có hoạt động nào trong khoảng này.',
  'chart.summary': '{title}: cao nhất {peak} ngày {peakDay}, {last} ngày {lastDay}.',
  'chart.summaryQuiet': '{title}: không có hoạt động nào từ {from} đến {to}.',

  /* The two sentences THIS CLIENT invents when the server said nothing.
     Anything the server did say is its own words and is quoted, not translated
     — see `FailureText` in `translate.ts`. */
  'error.network': 'Không kết nối được máy chủ.',
  'error.unknown': 'Đã có lỗi xảy ra.',
  // Release #11 (T0b): one reserved prefix per ticket. Append your keys directly
  // under your own line, so en.ts / vi.ts merges stay append-only.

  // group.* — C1
  'group.you': 'Bạn',
  'group.youObject': 'bạn',
  'group.someone': 'một người',
  'group.list.two': '{a} và {b}',
  'group.list.more_one': '{a}, {b} và {count} người khác',
  'group.list.more_other': '{a}, {b} và {count} người khác',
  'group.system.created': '{actor} đã tạo nhóm “{name}”',
  'group.system.added': '{actor} đã thêm {people} vào nhóm',
  'group.system.removed': '{actor} đã mời {person} ra khỏi nhóm',
  'group.system.left': '{actor} đã rời nhóm',
  'group.system.renamed': '{actor} đã đổi tên nhóm thành “{name}”',
  'group.system.avatarChanged': '{actor} đã đổi ảnh nhóm',
  'group.system.ownerTransferred': '{actor} đã chuyển quyền trưởng nhóm cho {person}',
  'group.new': 'Tạo nhóm',
  'group.cancel': 'Hủy',
  'group.confirm': 'Xác nhận',
  'group.save': 'Lưu',
  'group.actionFailed': 'Không thực hiện được: {reason}',
  'group.create.title': 'Tạo nhóm mới',
  'group.create.nameLabel': 'Tên nhóm',
  'group.create.namePlaceholder': 'Đặt tên nhóm',
  'group.create.nameInvalid': 'Tên nhóm dài từ 1 đến 60 ký tự.',
  'group.create.pickFriends': 'Thêm bạn bè',
  'group.create.pickAtLeastOne': 'Chọn ít nhất một người bạn.',
  'group.create.selected_one': 'Đã chọn {count}',
  'group.create.selected_other': 'Đã chọn {count}',
  'group.create.submit': 'Tạo nhóm',
  'group.create.creating': 'Đang tạo…',
  'group.create.failed': 'Không tạo được nhóm: {reason}',
  'group.friends.search': 'Tìm bạn bè',
  'group.friends.loading': 'Đang tải bạn bè…',
  'group.friends.loadFailed': 'Không tải được danh sách bạn bè.',
  'group.friends.empty': 'Chưa có bạn bè để thêm. Hãy kết bạn trong Danh bạ trước.',
  'group.friends.noMatch': 'Không có bạn bè nào khớp với “{query}”.',
  'group.friends.noneLeft': 'Tất cả bạn bè của bạn đã ở trong nhóm.',
  'group.info.open': 'Thông tin hội thoại',
  'group.info.title': 'Thông tin hội thoại',
  'group.info.back': 'Quay lại cuộc trò chuyện',
  'group.info.loading': 'Đang tải…',
  'group.members.title': 'Thành viên',
  'group.members.owner': 'Trưởng nhóm',
  'group.members.add': 'Thêm thành viên',
  'group.members.actionsFor': 'Tùy chọn cho {name}',
  'group.members.remove': 'Mời ra khỏi nhóm',
  'group.members.makeOwner': 'Chuyển trưởng nhóm',
  'group.members.confirmRemove': 'Mời {name} ra khỏi nhóm?',
  'group.members.confirmMakeOwner':
    'Chuyển quyền trưởng nhóm cho {name}? Bạn sẽ trở thành thành viên thường.',
  'group.add.title': 'Thêm thành viên',
  'group.add.submit_one': 'Thêm {count} người',
  'group.add.submit_other': 'Thêm {count} người',
  'group.add.adding': 'Đang thêm…',
  'group.add.partial': 'Đã thêm {added}/{total} người. {reason}',
  'group.rename.action': 'Đổi tên nhóm',
  'group.leave.action': 'Rời nhóm',
  'group.leave.confirm': 'Rời nhóm này? Bạn sẽ không nhận tin nhắn của nhóm nữa.',
  'group.leave.ownerMustTransfer':
    'Bạn là trưởng nhóm. Hãy chuyển quyền trưởng nhóm cho người khác trước khi rời nhóm.',
  'group.leave.ownerAlone':
    'Bạn là thành viên duy nhất. Hãy thêm một người và chuyển quyền trưởng nhóm cho họ trước khi rời nhóm.',
  'group.members.loading': 'Đang tải thành viên…',

  // avatar.* — C2
  'avatar.change': 'Đổi ảnh',
  'avatar.choose': 'Chọn ảnh',
  'avatar.cropTitle': 'Căn chỉnh ảnh',
  'avatar.cropArea': 'Xem trước ảnh',
  'avatar.cropHint': 'Kéo để di chuyển, hoặc dùng phím mũi tên.',
  'avatar.use': 'Dùng ảnh này',
  'avatar.saving': 'Đang lưu ảnh…',
  'avatar.cancel': 'Hủy',
  'avatar.saved': 'Đã cập nhật ảnh.',
  'avatar.remove': 'Gỡ ảnh',
  'avatar.removing': 'Đang gỡ…',
  'avatar.removeFailed': 'Không gỡ được ảnh: {reason}',
  'avatar.groupTitle': 'Ảnh nhóm',
  'avatar.error.wrongType': 'Hãy chọn ảnh JPEG, PNG, WebP hoặc GIF.',
  'avatar.error.inputTooLarge': 'Tệp quá lớn. Hãy chọn tệp dưới 20 MB.',
  'avatar.error.unreadable': 'Không đọc được ảnh này. Hãy thử ảnh khác.',
  'avatar.error.tooLarge': 'Ảnh vẫn quá lớn sau khi thu nhỏ. Hãy thử ảnh khác.',
  'avatar.error.expired': 'Liên kết tải lên đã hết hạn. Hãy thử lại.',
  'avatar.error.network': 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.',
  'avatar.error.failed': 'Không lưu được ảnh.',
  'avatar.error.failedReason': 'Không lưu được ảnh: {reason}',

  // people.* — C3
  'people.profileTitle': 'Trang cá nhân',
  'people.loading': 'Đang tải trang cá nhân…',
  'people.loadFailed': 'Không tải được trang cá nhân này.',
  'people.notFound': 'Người này không tồn tại.',
  'people.isYou': 'Đây là bạn.',
  'people.editProfile': 'Sửa trang cá nhân',
  'people.viewProfile': 'xem trang cá nhân của {name}',
  'people.groupsInCommon': 'Nhóm chung',
  'people.noGroupsInCommon': 'Không có nhóm chung.',
  'people.groupsLoadFailed': 'Không tải được nhóm chung.',
  'people.addFriend': 'Kết bạn',
  'people.cancelRequest': 'Hủy lời mời',
  'people.accept': 'Đồng ý',
  'people.decline': 'Từ chối',
  'people.message': 'Nhắn tin',
  'people.unfriend': 'Hủy kết bạn',
  'people.block': 'Chặn',
  'people.unblock': 'Bỏ chặn',
  'people.blockConfirmTitle': 'Chặn {name}?',
  'people.blockConfirmBody':
    'Hai bạn sẽ không còn là bạn bè và không thể nhắn tin trực tiếp cho nhau. Nhóm chung không bị ảnh hưởng.',
  'people.dialogCancel': 'Hủy',
  'people.stateOutgoing': 'Đã gửi lời mời kết bạn',
  'people.stateIncoming': 'Đã gửi cho bạn lời mời kết bạn',
  'people.stateFriends': 'Bạn bè',
  'people.stateBlocked': 'Bạn đã chặn người này',
  'people.actionFailed': 'Không thực hiện được — hãy thử lại.',
  'people.blockedNotice': 'Hiện không thể nhắn tin với người này.',
  'people.requestsTitle': 'Lời mời kết bạn',
  'people.requestsEntry': 'Lời mời kết bạn',
  'people.requestsNew_one': '{count} lời mời kết bạn mới',
  'people.requestsNew_other': '{count} lời mời kết bạn mới',
  'people.incoming': 'Đã nhận',
  'people.outgoing': 'Đã gửi',
  'people.noIncoming': 'Không có lời mời kết bạn nào.',
  'people.noOutgoing': 'Không có lời mời nào đang chờ.',
  'people.blockedList': 'Đã chặn',
  'people.noBlocked': 'Bạn chưa chặn ai.',
  'people.requestsLoading': 'Đang tải…',
  'people.requestsLoadFailed': 'Không tải được lời mời kết bạn.',
  'people.requestSent': 'Đã gửi lời mời',
  'people.nowFriends': 'Bạn bè',

  // browse.* — C4
  'browse.tabs': 'Đã chia sẻ trong cuộc trò chuyện',
  'browse.tab.media': 'Ảnh/Video',
  'browse.tab.files': 'File',
  'browse.media.empty': 'Chưa có ảnh hoặc video nào được chia sẻ.',
  'browse.files.empty': 'Chưa có file nào được chia sẻ.',
  'browse.media.failed': 'Không tải được nội dung đã chia sẻ.',
  'browse.media.photo': 'Ảnh, {date}',
  'browse.media.video': 'Video, {date}',
  'browse.loading': 'Đang tải…',
  'browse.loadMore': 'Tải thêm',
  'browse.retry': 'Thử lại',
  'browse.search.title': 'Tìm trong cuộc trò chuyện',
  'browse.search.label': 'Tìm tin nhắn trong cuộc trò chuyện này',
  'browse.search.placeholder': 'Tìm tin nhắn',
  'browse.search.clear': 'Xoá tìm kiếm',
  'browse.search.hint': 'Không cần gõ dấu: “tran” sẽ tìm thấy “Trần”.',
  'browse.search.searching': 'Đang tìm…',
  'browse.search.noResults': 'Không có tin nhắn nào khớp với “{query}”.',
  'browse.search.failed': 'Tìm kiếm thất bại.',
  'browse.search.loadMore': 'Xem thêm kết quả',
  'browse.search.result': 'Tin nhắn của {name}, {date}. Xem trong cuộc trò chuyện',

  // stats.me.* — release #12 W1 (D-124).
  'stats.me.tile.messages': 'Tin nhắn đã gửi',
  'stats.me.tile.reactions': 'Cảm xúc đã thả',
  'stats.me.tile.activeDays': 'Ngày hoạt động',
  'stats.me.messagesPerDay': 'Tin nhắn của bạn mỗi ngày',
  'stats.me.byKind': 'Hoạt động của bạn theo loại nội dung',
  'stats.me.empty': 'Không có hoạt động nào trong khoảng thời gian này',

  // auth.* / profile.* — OAuth, Email OTP & validators (FR-1.1, FR-1.2, FR-1.3).
  'auth.displayNamePlaceholder': 'Tên của bạn (không bắt buộc)',
  'auth.continueWithGoogle': 'Tiếp tục với Google',
  'auth.redirectingToGoogle': 'Đang chuyển tới Google…',
  'auth.useEmailCode': 'Nhận mã đăng nhập qua email',
  'auth.usePasswordInstead': 'Dùng mật khẩu',
  'auth.otpTagline': 'Nhập email để nhận mã đăng nhập gồm 6 chữ số.',
  'auth.otpVerifyTagline': 'Nhập mã 6 chữ số đã gửi tới {email}.',
  'auth.sendCode': 'Gửi mã',
  'auth.sendingCode': 'Đang gửi mã…',
  'auth.otpCode': 'Mã xác nhận',
  'auth.otpCodePlaceholder': '123456',
  'auth.verifyCode': 'Xác nhận mã',
  'auth.verifyingCode': 'Đang xác nhận…',
  'auth.codeSentNotice': 'Nếu địa chỉ hợp lệ, mã gồm 6 chữ số đã được gửi.',
  'auth.resendCode': 'Gửi lại mã',
  'auth.error.invalidEmail': 'Hãy nhập địa chỉ email hợp lệ.',
  'auth.error.passwordRequired': 'Hãy nhập mật khẩu.',
  'auth.error.passwordTooShort': 'Mật khẩu phải có ít nhất 8 ký tự.',
  'auth.error.passwordTooLong': 'Mật khẩu tối đa 72 ký tự.',
  'auth.error.passwordMissingLetter': 'Mật khẩu phải có ít nhất một chữ cái.',
  'auth.error.passwordMissingDigit': 'Mật khẩu phải có ít nhất một chữ số.',
  'auth.error.invalidDisplayName': 'Tên hiển thị phải từ 1 đến 50 ký tự.',
  'auth.error.invalidOtpCode': 'Hãy nhập mã 6 chữ số từ email của bạn.',
  'auth.error.invalidCredentials': 'Email hoặc mật khẩu không đúng.',
  'profile.displayNameInvalid': 'Tên hiển thị phải từ 1 đến 50 ký tự.',
};
