import Foundation
import OttApplication
import OttDomain

/// Fixed sample data. "Now" is 2026-10-19 12:00 UTC so the dates in every PNG are stable.
enum Fixtures {
    static let now = Date(timeIntervalSince1970: 1_792_411_200) // 2026-10-19T12:00:00Z

    static let me = AdminMeDto(userId: "u-admin", email: "linh.tran@phufamily.vn", displayName: "Linh Tran")

    static let tokens = AuthTokens(
        accessToken: "a", refreshToken: "r", expiresAt: now.addingTimeInterval(3600),
        user: AuthUser(id: me.userId, email: me.email)
    )

    /// A wavy series of `days` points ending at "now" (UTC days, oldest first).
    static func series(base: Int, swing: Int, days: Int, seed: Int) -> DailySeriesDto {
        let labels = UtcDays.days(days, endingAt: now)
        let points = labels.enumerated().map { index, day in
            let wave = sin(Double(index + seed) / 3.1) * Double(swing) / 2
            let weekly = (index % 7 == 5 || index % 7 == 6) ? -Double(swing) / 3 : 0
            return DailyCountDto(day: day, count: max(Int(Double(base) + wave + weekly + Double((index * seed) % 7)), 0))
        }
        return DailySeriesDto(points: points)
    }

    static func zeroSeries(days: Int) -> DailySeriesDto {
        DailySeriesDto(points: UtcDays.days(days, endingAt: now).map { DailyCountDto(day: $0, count: 0) })
    }

    static let byKind = ByKindDto(kinds: [
        ContentKindCountDto(kind: .text, count: 11_482), ContentKindCountDto(kind: .image, count: 2_310),
        ContentKindCountDto(kind: .reaction, count: 1_904), ContentKindCountDto(kind: .document, count: 388),
        ContentKindCountDto(kind: .video, count: 121),
    ])

    static let reactions = ReactionsDto(reactions: [
        ReactionCountDto(code: "heart", count: 812), ReactionCountDto(code: "like", count: 640),
        ReactionCountDto(code: "haha", count: 233), ReactionCountDto(code: "wow", count: 41),
        ReactionCountDto(code: "heart-01a0e446-cda7-769f-b003-b174e6227fae", count: 3),
    ])

    static let topGroups = TopGroupsDto(groups: [
        TopGroupDto(conversationId: "g1", name: "Gia đình Phú", messageCount: 3_204),
        TopGroupDto(conversationId: "g2", name: "Team vận hành cửa hàng bánh lọc", messageCount: 1_988),
        TopGroupDto(conversationId: "g3", name: "Hàng xóm", messageCount: 1_120),
        TopGroupDto(conversationId: "g4", name: "Cựu sinh viên K15 (nhóm rất dài để kiểm tra việc cắt chữ ở cuối dòng)", messageCount: 640),
        TopGroupDto(conversationId: "g5", name: "Bóng đá chiều thứ bảy", messageCount: 212),
    ])

    private static let names: [(String, String)] = [
        ("Nguyễn Thị Lan", "lan.nguyen@example.com"), ("Trần Văn Minh", "minh.tran@example.com"),
        ("Phạm Quốc Huy", "huy.pham@example.com"), ("Lê Thu Hà", "ha.le@example.com"),
        ("Võ Hoàng Nam", "nam.vo@example.com"), ("Đặng Mỹ Linh", "linh.dang@example.com"),
        ("Bùi Anh Tuấn", "tuan.bui@example.com"), ("Hồ Ngọc Diệp", "diep.ho@example.com"),
        ("Dương Khánh An", "an.duong@example.com"), ("", "no.name.person@example.com"),
        ("Alexander Maximilian von Hohenzollern-Sigmaringen", "alexander.maximilian.von.hohenzollern@a-very-long-company-domain.example.com"),
        ("Ngô Bảo Châu", "chau.ngo@example.com"),
    ]

    static func activityPage(cursor: String?) -> AdminUserActivityPageDto {
        let offset = cursor == nil ? 0 : 12
        let items = names.enumerated().map { index, person in
            AdminUserActivityDto(
                userId: "a\(offset + index)", displayName: person.0, email: person.1,
                messagesSent: 1_480 - (offset + index) * 61, reactionsGiven: 320 - (offset + index) * 11, activeDays: 30 - (index % 9)
            )
        }
        return AdminUserActivityPageDto(items: items, nextCursor: cursor == nil ? "p2" : nil)
    }

    static func account(
        _ id: String, _ name: String, _ email: String, created: String = "2026-03-14T08:30:00.000Z",
        lockedUntil: String? = nil, deleted: Bool = false, admin: Bool = false
    ) -> AdminUserDto {
        AdminUserDto(userId: id, email: email, displayName: name, createdAt: created, lockedUntil: lockedUntil, deleted: deleted, isAdmin: admin)
    }

    static let accounts: [AdminUserDto] = [
        account("u-admin", "Linh Tran", "linh.tran@phufamily.vn", created: "2026-01-02T03:00:00.000Z", admin: true),
        account("u-admin2", "Phú Nguyễn", "phu.nguyen@phufamily.vn", created: "2026-01-02T03:05:00.000Z", admin: true),
        account("u1", "Nguyễn Thị Lan", "lan.nguyen@example.com"),
        account("u2", "Trần Văn Minh", "minh.tran@example.com", lockedUntil: "2026-10-22T09:00:00.000Z"),
        account("u3", "Phạm Quốc Huy", "huy.pham@example.com", created: "2026-05-30T21:12:00.000Z", deleted: true),
        account("u4", "", "no.name.person@example.com", created: "2026-08-08T10:00:00.000Z"),
        account("u5", "Alexander Maximilian von Hohenzollern-Sigmaringen", "alexander.maximilian.von.hohenzollern@a-very-long-company-domain.example.com"),
        account("u6", "Lê Thu Hà", "ha.le@example.com", lockedUntil: "2026-10-01T09:00:00.000Z"),
        account("u7", "Võ Hoàng Nam", "nam.vo@example.com", created: "2026-09-21T17:45:00.000Z"),
    ]

    static func accountsPage(cursor: String?) -> AdminUserPageDto {
        if cursor == nil { return AdminUserPageDto(items: accounts, nextCursor: "p2") }
        return AdminUserPageDto(items: [account("u8", "Đặng Mỹ Linh", "linh.dang@example.com"), account("u9", "Bùi Anh Tuấn", "tuan.bui@example.com")], nextCursor: nil)
    }

    static func entry(
        _ id: String, group: String?, sender: String, body: String?, reason: String, at: String = "2026-10-18T14:05:00.000Z"
    ) -> ModerationEntryDto {
        ModerationEntryDto(
            messageId: id, conversationId: "c-\(id)", conversationName: group, senderId: "s-\(id)", senderName: sender,
            body: body, reason: reason, sentAt: "2026-10-18T14:00:00.000Z", retractedAt: at
        )
    }

    static let longBody = "Mua ngay để nhận ưu đãi cực lớn, chỉ hôm nay! Bấm vào đường dẫn bên dưới để nhận quà tặng miễn phí và đừng quên chia sẻ cho bạn bè của bạn nhé. Số lượng có hạn, nhanh tay kẻo lỡ. Liên hệ ngay để được tư vấn chi tiết về chương trình khuyến mãi lần này."

    static func moderationPage(cursor: String?) -> ModerationPageDto {
        if cursor != nil {
            return ModerationPageDto(items: [entry("m6", group: "Hàng xóm", sender: "Võ Hoàng Nam", body: "Tin nhắn cũ hơn", reason: "Harassment")], nextCursor: nil)
        }
        return ModerationPageDto(items: [
            entry("m1", group: "Gia đình Phú", sender: "Nguyễn Thị Lan", body: "Link lạ: http://spam.example/win", reason: "Spam link"),
            entry("m2", group: nil, sender: "Trần Văn Minh", body: "Một tin nhắn trực tiếp bị gỡ bỏ", reason: "Harassment", at: "2026-10-18T09:20:00.000Z"),
            entry("m3", group: "Team vận hành cửa hàng bánh lọc", sender: "Phạm Quốc Huy", body: longBody, reason: "Spam: unsolicited promotion sent to many people in the group", at: "2026-10-17T22:40:00.000Z"),
            entry("m4", group: "Cựu sinh viên K15 (nhóm rất dài để kiểm tra việc cắt chữ)", sender: "Alexander Maximilian von Hohenzollern", body: nil, reason: "Image removed", at: "2026-10-17T11:00:00.000Z"),
            entry("m5", group: nil, sender: "Lê Thu Hà", body: "Dòng một\nDòng hai\nDòng ba\nDòng bốn", reason: "Abuse", at: "2026-10-16T08:00:00.000Z"),
        ], nextCursor: "p2")
    }
}
