import Foundation
import Network
import Observation

/// Observes connectivity. Offline is the normal case for Iris, not an error.
@MainActor
@Observable
final class NetworkMonitor {
    static let shared = NetworkMonitor()

    private(set) var isOnline: Bool = true
    private(set) var isExpensive: Bool = false
    private(set) var isConstrained: Bool = false
    /// Incremented every time the path goes from offline to online.
    private(set) var reconnectCount: Int = 0

    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "app.iris.network-monitor")
    private var started = false

    func start() {
        guard !started else { return }
        started = true
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            let expensive = path.isExpensive
            let constrained = path.isConstrained
            Task { @MainActor [weak self] in
                guard let self else { return }
                if online && !self.isOnline { self.reconnectCount += 1 }
                self.isOnline = online
                self.isExpensive = expensive
                self.isConstrained = constrained
            }
        }
        monitor.start(queue: queue)
    }
}
