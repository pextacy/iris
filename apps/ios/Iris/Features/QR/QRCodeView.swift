import SwiftUI
import UIKit
import CoreImage
import CoreImage.CIFilterBuiltins
import IrisCore

/// Renders a QR code on device with CoreImage (CIQRCodeGenerator). Offline, no dependency.
enum QRCodeRenderer {
    /// A crisp QR image for `payload` (error correction "M"), scaled by whole pixels; nil if it does not fit.
    static func image(for payload: String, scale: CGFloat = 10) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(payload.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let context = CIContext(options: [.useSoftwareRenderer: false])
        guard let cg = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}

/// A QR code image with a VoiceOver label. Always black on white (scanners need the contrast, also in dark mode).
struct QRCodeView: View {
    let payload: String
    let accessibilityLabel: String

    var body: some View {
        Group {
            if let img = QRCodeRenderer.image(for: payload) {
                Image(uiImage: img)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .padding(16)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            } else {
                Label(BL("qr.renderFailed"), systemImage: "qrcode")
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityAddTraits(.isImage)
    }
}

/// Sheet showing the user's own status as a QR (`iris://board?code=<code>`) at full screen brightness, so a
/// family member can scan it into their board with no network. Brightness is restored on close.
struct StatusQRSheet: View {
    let entry: BoardEntry
    let lang: Lang

    @Environment(\.dismiss) private var dismiss
    @State private var savedBrightness: CGFloat?

    private var payload: String { BoardQR.payload(for: entry.code) }
    private var name: String { Board.displayName(name: entry.name, code: entry.code, lang: lang) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: IrisTheme.spacing * 1.5) {
                    QRCodeView(payload: payload,
                               accessibilityLabel: String(format: BL("qr.show.a11y"), Board.line(entry, lang: lang)))
                        .frame(maxWidth: 360)
                    Text(Board.line(entry, lang: lang))
                        .font(.headline)
                        .multilineTextAlignment(.center)
                    Text(BL("qr.show.body"))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    if entry.geohash != nil {
                        Label(BL("qr.show.location"), systemImage: "mappin.and.ellipse")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Text(entry.code)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .accessibilityLabel(BL("card.code.a11y"))
                }
                .padding(IrisTheme.padding)
                .frame(maxWidth: .infinity)
            }
            .background(IrisTheme.background)
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(BL("action.done")) { dismiss() }
                }
            }
        }
        .onAppear(perform: brighten)
        .onDisappear(perform: restore)
    }

    private var screen: UIScreen? {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.screen }.first
    }

    private func brighten() {
        guard let screen, savedBrightness == nil else { return }
        savedBrightness = screen.brightness
        screen.brightness = 1.0
    }

    private func restore() {
        guard let screen, let b = savedBrightness else { return }
        screen.brightness = b
        savedBrightness = nil
    }
}
