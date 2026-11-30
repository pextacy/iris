import MessageUI
import SwiftUI
import UIKit

/// The system SMS composer. Iris only pre-fills the text; the user picks recipients and taps Send.
struct MessageComposeView: UIViewControllerRepresentable {
    let body: String
    var recipients: [String] = []
    let onFinish: (MessageComposeResult) -> Void

    static var canSendText: Bool { MFMessageComposeViewController.canSendText() }

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let vc = MFMessageComposeViewController()
        vc.body = body
        if !recipients.isEmpty { vc.recipients = recipients }
        vc.messageComposeDelegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: MFMessageComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMessageComposeViewControllerDelegate {
        let onFinish: (MessageComposeResult) -> Void
        init(onFinish: @escaping (MessageComposeResult) -> Void) { self.onFinish = onFinish }

        func messageComposeViewController(_ controller: MFMessageComposeViewController,
                                          didFinishWith result: MessageComposeResult) {
            onFinish(result)
        }
    }
}

enum SMSLink {
    /// `sms:&body=...` opens Messages with the body pre-filled (fallback when the in-app composer is unavailable).
    static func url(body: String) -> URL? {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+?#")
        guard let encoded = body.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        return URL(string: "sms:&body=\(encoded)")
    }
}

/// GSM 03.38 length accounting. After ASCII folding every character is GSM-7, but
/// `^ { } \ [ ] ~ |` use the extension table and count as two septets. A backtick is not GSM-7.
enum GSM7 {
    static let extended: Set<Character> = ["^", "{", "}", "\\", "[", "]", "~", "|"]

    static func septets(_ text: String) -> Int {
        text.reduce(0) { $0 + (extended.contains($1) ? 2 : 1) }
    }

    static func isGSM7(_ text: String) -> Bool {
        text.unicodeScalars.allSatisfy { ($0.value >= 0x20 && $0.value <= 0x7E && $0 != "`") || $0 == "\n" }
    }
}
