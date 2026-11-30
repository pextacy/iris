import SwiftUI
import UIKit
import VisionKit
import IrisCore

/// In-app QR scanner for the board (VisionKit DataScannerViewController, QR only, on device).
/// The scanned payload is DATA: it is only parsed as an iris:// link and scanned by the IrisCore codec, shown to
/// the user, and added to the board only after the user confirms.
struct QRScanSheet: View {
    let lang: Lang
    /// User confirmed status text from the QR (ingest with origin .qr).
    let onAddStatuses: (String) -> Void
    /// User confirmed an iris://family invite link (prefills the join field).
    let onFamilyInvite: (URL) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var result: BoardQR.Scanned?

    enum Availability: Equatable { case ready, unsupported, noPermissionText, unavailable }

    @MainActor
    static var availability: Availability {
        // Without a camera usage description the system would terminate the app on camera access.
        guard Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") != nil else { return .noPermissionText }
        guard DataScannerViewController.isSupported else { return .unsupported }
        guard DataScannerViewController.isAvailable else { return .unavailable }
        return .ready
    }

    var body: some View {
        NavigationStack {
            Group {
                if let result {
                    ScannedResultView(result: result, lang: lang,
                                      add: { text in onAddStatuses(text); dismiss() },
                                      join: { url in onFamilyInvite(url); dismiss() },
                                      again: { self.result = nil })
                } else {
                    switch Self.availability {
                    case .ready:
                        scanner
                    case .unsupported, .noPermissionText:
                        fallback(BL("qr.scan.unsupported"), symbol: "qrcode.viewfinder")
                    case .unavailable:
                        fallback(BL("qr.scan.unavailable"), symbol: "camera.fill")
                    }
                }
            }
            .background(IrisTheme.background)
            .navigationTitle(BL("qr.scan.title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(BL("qr.cancel")) { dismiss() }
                }
            }
        }
    }

    private var scanner: some View {
        ZStack(alignment: .bottom) {
            QRDataScanner { payload in
                // First QR wins; the scanner stops until the user scans again.
                if result == nil { result = BoardQR.classify(payload) }
            }
            .ignoresSafeArea(edges: .bottom)
            .accessibilityLabel(BL("qr.scan.camera.a11y"))
            Text(BL("qr.scan.hint"))
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(.regularMaterial, in: Capsule())
                .padding(.bottom, 32)
        }
    }

    private func fallback(_ text: String, symbol: String) -> some View {
        VStack(spacing: IrisTheme.spacing) {
            Image(systemName: symbol)
                .font(.largeTitle)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text(text)
                .multilineTextAlignment(.center)
            Text(BL("qr.scan.pasteInstead"))
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .padding(IrisTheme.padding * 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// What was in the QR, shown for confirmation. Payload text is fenced (monospaced box) and never acted on.
private struct ScannedResultView: View {
    let result: BoardQR.Scanned
    let lang: Lang
    let add: (String) -> Void
    let join: (URL) -> Void
    let again: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: IrisTheme.spacing * 1.5) {
                switch result {
                case let .statuses(text, found):
                    Label(String(format: BL(found.count == 1 ? "qr.found.one" : "qr.found.n"), found.count),
                          systemImage: "checkmark.circle.fill")
                        .font(.headline)
                        .foregroundStyle(IrisTheme.onDevice)
                    ForEach(Array(found.enumerated()), id: \.offset) { _, d in
                        let e = Board.entry(from: d.fields, code: d.code, origin: .qr)
                        fenced(Board.line(e, lang: lang, time: .utc))
                    }
                    Text(BL("qr.confirm.body"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Button { add(text) } label: {
                        Label(BL("qr.confirm.add"), systemImage: "plus.circle.fill")
                    }
                    .buttonStyle(.irisPrimary)
                case let .familyInvite(link):
                    Label(BL("qr.invite.title"), systemImage: "house.and.flag.fill")
                        .font(.headline)
                    fenced(link)
                    Text(BL("qr.invite.body"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    if let url = URL(string: link) {
                        Button { join(url) } label: {
                            Label(BL("qr.invite.action"), systemImage: "person.3.fill")
                        }
                        .buttonStyle(.irisPrimary)
                    }
                case let .nothing(snippet):
                    Label(BL("qr.nothing.title"), systemImage: "exclamationmark.triangle.fill")
                        .font(.headline)
                        .foregroundStyle(IrisTheme.offline)
                    if !snippet.isEmpty { fenced(snippet) }
                    Text(BL("qr.nothing.body"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Button(action: again) {
                    Label(BL("qr.again"), systemImage: "qrcode.viewfinder")
                        .frame(maxWidth: .infinity, minHeight: IrisTheme.minTapSize)
                }
                .buttonStyle(.bordered)
            }
            .padding(IrisTheme.padding)
        }
    }

    /// Untrusted text from the QR, shown as data.
    private func fenced(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(BL("qr.fence.label"))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(verbatim: text)
                .font(.callout.monospaced())
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(10)
        .background(IrisTheme.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// UIKit bridge for VisionKit's DataScannerViewController, recognising QR codes only.
struct QRDataScanner: UIViewControllerRepresentable {
    let onPayload: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onPayload: onPayload) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isPinchToZoomEnabled: true,
            isGuidanceEnabled: true,
            isHighlightingEnabled: true
        )
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {
        context.coordinator.onPayload = onPayload
        if !vc.isScanning { try? vc.startScanning() }
    }

    static func dismantleUIViewController(_ vc: DataScannerViewController, coordinator: Coordinator) {
        vc.stopScanning()
    }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var onPayload: (String) -> Void
        init(onPayload: @escaping (String) -> Void) { self.onPayload = onPayload }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            report(addedItems, from: dataScanner)
        }

        func dataScanner(_ dataScanner: DataScannerViewController, didTapOn item: RecognizedItem) {
            report([item], from: dataScanner)
        }

        private func report(_ items: [RecognizedItem], from scanner: DataScannerViewController) {
            for item in items {
                if case let .barcode(code) = item, let s = code.payloadStringValue, !s.isEmpty {
                    scanner.stopScanning()
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    onPayload(s)
                    return
                }
            }
        }
    }
}
