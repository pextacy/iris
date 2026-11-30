import CoreLocation
import Foundation
import IrisCore

/// One location fix, only on an explicit user tap. No background or continuous tracking.
/// GPS works without a network connection; the fix is turned into a 7-char geohash (~150 m)
/// and is shared only inside the status the user sends.
@MainActor
final class OneShotLocation: NSObject, CLLocationManagerDelegate {
    enum LocationError: Error {
        case denied
        case failed
        case busy
    }

    struct Fix {
        let geohash: String
        let horizontalAccuracy: Double
        /// The user granted only approximate location (accuracy of several km).
        let isApproximate: Bool
    }

    private let manager = CLLocationManager()
    private var authContinuation: CheckedContinuation<CLAuthorizationStatus, Never>?
    private var locationContinuation: CheckedContinuation<CLLocation, Error>?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    func requestFix() async throws -> Fix {
        guard locationContinuation == nil, authContinuation == nil else { throw LocationError.busy }
        var status = manager.authorizationStatus
        if status == .notDetermined {
            status = await withCheckedContinuation { cont in
                authContinuation = cont
                manager.requestWhenInUseAuthorization()
            }
        }
        guard status == .authorizedWhenInUse || status == .authorizedAlways else { throw LocationError.denied }

        let location: CLLocation = try await withCheckedThrowingContinuation { cont in
            locationContinuation = cont
            manager.requestLocation()
        }
        guard let hash = Geohash.encode(lat: location.coordinate.latitude, lon: location.coordinate.longitude,
                                        precision: CodecConstants.geohashPrecision) else {
            throw LocationError.failed
        }
        return Fix(geohash: hash, horizontalAccuracy: location.horizontalAccuracy,
                   isApproximate: manager.accuracyAuthorization == .reducedAccuracy)
    }

    // MARK: CLLocationManagerDelegate (delivered on the main thread, where the manager was created)

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            guard status != .notDetermined, let cont = self.authContinuation else { return }
            self.authContinuation = nil
            cont.resume(returning: status)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last else { return }
        Task { @MainActor in
            guard let cont = self.locationContinuation else { return }
            self.locationContinuation = nil
            cont.resume(returning: location)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        let denied = (error as? CLError)?.code == .denied
        Task { @MainActor in
            guard let cont = self.locationContinuation else { return }
            self.locationContinuation = nil
            cont.resume(throwing: denied ? LocationError.denied : LocationError.failed)
        }
    }
}
