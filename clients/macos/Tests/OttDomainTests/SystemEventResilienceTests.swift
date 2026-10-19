import Foundation
import Testing
import OttDomain

/// Review finding 7: one malformed system event must not fail the whole page.
@Suite struct SystemEventResilienceTests {
    @Test func eventMissingTypeDecodesAsUnknown() throws {
        let event = try TestJSON.decoder().decode(SystemEventDto.self, from: Data(#"{"actorId":"a"}"#.utf8))
        #expect(event == .unknown(type: ""))
    }

    @Test func pageWithOneSystemMessageMissingTypeStillDecodes() throws {
        var page = try #require(try JSONSerialization.jsonObject(with: Fixture.data("messages")) as? [String: Any])
        var items = try #require(page["items"] as? [[String: Any]])
        let count = items.count
        items[0]["kind"] = "system"
        items[0]["system"] = ["actorId": "11111111-1111-4111-8111-111111111111"]
        page["items"] = items

        let decoded = try TestJSON.decoder().decode(MessagePageDto.self, from: JSONSerialization.data(withJSONObject: page))

        #expect(decoded.items.count == count)
        #expect(decoded.items[0].system == .unknown(type: ""))
    }
}
