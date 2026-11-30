import XCTest
@testable import Iris

/// Prepare: local JSON persistence (temp file) and tolerant decoding of the household plan.
@MainActor
final class PrepareStoreTests: XCTestCase {
    private var dir: URL!

    override func setUpWithError() throws {
        dir = try TestSupport.tempDirectory()
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private var fileURL: URL { dir.appendingPathComponent("prepare.json") }

    func testStatePersistsAcrossStores() {
        let store = PrepareStore(fileURL: fileURL)
        store.updatePlan { plan in
            plan.members = [PlanMember(name: "Ayşe", phone: "+90 555 000 0000", notes: "insulin")]
            plan.setMeeting(MeetingPoint(kind: .nearHome, place: "Park gate", notes: ""))
            plan.outOfArea = PlanContact(name: "Mert", phone: "+90 555 111 1111", city: "Ankara")
        }
        store.addCustomItem("  Spare glasses  ")
        store.togglePacked("water:1")
        store.flush()
        XCTAssertNil(store.lastSaveError)

        let reloaded = PrepareStore(fileURL: fileURL)
        XCTAssertEqual(reloaded.state, store.state)
        XCTAssertEqual(reloaded.state.plan.members.first?.name, "Ayşe")
        XCTAssertEqual(reloaded.state.plan.meeting(.nearHome).place, "Park gate")
        XCTAssertEqual(reloaded.state.customItems.map(\.text), ["Spare glasses"])
        XCTAssertEqual(reloaded.state.packed, ["water:1"])
        XCTAssertNotNil(reloaded.state.plan.updatedAt, "plan edits are time-stamped for sync")
        XCTAssertEqual(reloaded.state.plan.filledParts, 3)
    }

    func testRemovingCustomItemAlsoClearsPackedMark() {
        let store = PrepareStore(fileURL: fileURL)
        store.addCustomItem("Whistle")
        let id = store.state.customItems[0].id
        store.togglePacked(id)
        store.removeCustomItems(at: IndexSet(integer: 0))
        XCTAssertTrue(store.state.customItems.isEmpty)
        XCTAssertFalse(store.state.packed.contains(id))
    }

    func testCorruptFileFallsBackToEmptyState() throws {
        try Data("not json".utf8).write(to: fileURL)
        let store = PrepareStore(fileURL: fileURL)
        XCTAssertEqual(store.state, PrepareState())
    }

    func testHouseholdPlanRoundTrip() throws {
        var plan = HouseholdPlan(members: [PlanMember(id: "m1", name: "Can", phone: "1", notes: "")],
                                 inCity: PlanContact(name: "Deniz", phone: "2", city: "Izmir"),
                                 updatedAt: "2026-11-20T08:30:00Z")
        plan.setMeeting(MeetingPoint(kind: .assemblyArea, place: "School yard", notes: "north side"))
        let data = try JSONEncoder().encode(plan)
        XCTAssertEqual(try JSONDecoder().decode(HouseholdPlan.self, from: data), plan)
    }

    func testHouseholdPlanTolerantDecoding() throws {
        // Missing keys, an unknown meeting kind and a wrongly typed field never discard the saved plan.
        let json = """
        {"members":[{"id":"m1","name":"Ayse","phone":"","notes":""}],
         "meetingPoints":[{"kind":"OUTSIDE_AREA","place":"Grandma's","notes":""}],
         "inCity":"not an object",
         "extra":42}
        """
        let plan = try JSONDecoder().decode(HouseholdPlan.self, from: Data(json.utf8))
        XCTAssertEqual(plan.members.map(\.name), ["Ayse"])
        XCTAssertEqual(plan.meetingPoints.map(\.kind), MeetingKind.allCases, "every meeting kind is present, in order")
        XCTAssertEqual(plan.meeting(.outsideArea).place, "Grandma's")
        XCTAssertTrue(plan.inCity.isEmpty)
        XCTAssertNil(plan.updatedAt)

        let empty = try JSONDecoder().decode(HouseholdPlan.self, from: Data("{}".utf8))
        XCTAssertTrue(empty.isEmpty)
        XCTAssertEqual(empty.meetingPoints.count, MeetingKind.allCases.count)
    }

    func testIncompleteItemsKeepTheirFields() throws {
        // Items missing a field keep the fields they have instead of discarding the whole array.
        let json = #"{"members":[{"id":"m1","name":"Ayse"}],"meetingPoints":[{"kind":"NEAR_HOME","place":"Gate"}],"outOfArea":{"phone":"+90"}}"#
        let plan = try JSONDecoder().decode(HouseholdPlan.self, from: Data(json.utf8))
        XCTAssertEqual(plan.members.first?.name, "Ayse")
        XCTAssertEqual(plan.members.first?.phone, "")
        XCTAssertEqual(plan.meetingPoints.map(\.kind), MeetingKind.allCases)
        XCTAssertEqual(plan.meeting(.nearHome).place, "Gate")
        XCTAssertEqual(plan.outOfArea.phone, "+90")
    }

    func testPrepareStateTolerantDecoding() throws {
        let state = try JSONDecoder().decode(PrepareState.self, from: Data(#"{"packed":["a"],"familyId":7}"#.utf8))
        XCTAssertEqual(state.packed, ["a"])
        XCTAssertEqual(state.familyId, "")
        XCTAssertTrue(state.plan.isEmpty)
    }
}
