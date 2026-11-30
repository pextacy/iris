import Foundation
import Observation

/// Local persistence for Prepare: one JSON file in Application Support (included in device backups).
/// Works fully offline; the cloud is never needed.
@MainActor
@Observable
final class PrepareStore {
    static let shared = PrepareStore()

    /// Current state. Mutate through `update` / `updatePlan` so changes are saved.
    private(set) var state: PrepareState
    private(set) var lastSaveError: String?

    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored private let fileURL: URL?

    init(fileURL: URL? = PrepareStore.defaultFileURL()) {
        self.fileURL = fileURL
        self.state = Self.read(fileURL) ?? PrepareState()
    }

    /// Changes anything in the state (checklist, family id...). Does not touch the plan time.
    func update(_ change: (inout PrepareState) -> Void) {
        var next = state
        change(&next)
        guard next != state else { return }
        state = next
        scheduleSave()
    }

    /// Changes the household plan and stamps `updatedAt` (latest wins when syncing).
    func updatePlan(_ change: (inout HouseholdPlan) -> Void) {
        var plan = state.plan
        change(&plan)
        guard plan != state.plan else { return }
        plan.updatedAt = PlanTime.now()
        update { $0.plan = plan }
    }

    /// Replaces the plan with a copy from the family, keeping its time so both sides agree.
    func replacePlan(_ plan: HouseholdPlan) {
        update {
            $0.plan = plan
            $0.lastSyncedAt = PlanTime.now()
        }
    }

    func togglePacked(_ id: String) {
        update {
            if $0.packed.contains(id) { $0.packed.remove(id) } else { $0.packed.insert(id) }
        }
    }

    /// Clears packed marks (e.g. after the six-monthly review), keeps custom items.
    func clearPacked() {
        update { $0.packed.removeAll() }
    }

    func addCustomItem(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        update { $0.customItems.append(CustomItem(text: trimmed.prepareCapped(120))) }
    }

    func removeCustomItems(at offsets: IndexSet) {
        update { state in
            let removed = offsets.map { state.customItems[$0].id }
            state.customItems.remove(atOffsets: offsets)
            state.packed.subtract(removed)
        }
    }

    /// Writes immediately (called when the app goes to background).
    func flush() {
        saveTask?.cancel()
        saveTask = nil
        write()
    }

    // MARK: - File

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            self?.write()
        }
    }

    private func write() {
        guard let fileURL else { return }
        do {
            try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(),
                                                    withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            let data = try encoder.encode(state)
            try data.write(to: fileURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            lastSaveError = nil
        } catch {
            lastSaveError = error.localizedDescription
        }
    }

    private static func read(_ url: URL?) -> PrepareState? {
        guard let url, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(PrepareState.self, from: data)
    }

    nonisolated static func defaultFileURL() -> URL? {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
            return nil
        }
        return base.appendingPathComponent("Iris", isDirectory: true).appendingPathComponent("prepare.json")
    }
}
