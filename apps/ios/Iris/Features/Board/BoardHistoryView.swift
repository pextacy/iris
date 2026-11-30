import SwiftUI
import IrisCore

/// One person's status history: every distinct code received for them (kept on this phone, newest 20), decoded
/// with the IrisCore codec, newest first, with state, relative and UTC time, place and needs.
struct BoardHistoryView: View {
    let personKey: String
    let lang: Lang

    @State private var store = BoardStore.shared

    private var entry: BoardEntry? {
        store.entries.first { $0.personKey == personKey } ?? (store.myStatus?.personKey == personKey ? store.myStatus : nil)
    }

    private var items: [Board.HistoryItem] {
        Board.historyItems(codes: store.historyCodes(for: personKey), current: entry?.code)
    }

    var body: some View {
        let items = self.items
        let latest = items.first?.code
        List {
            Section {
                ForEach(items) { item in
                    HistoryRow(item: item, lang: lang, isLatest: item.code == latest)
                }
            } footer: {
                Text(BL(items.count <= 1 ? "history.single" : "history.footer"))
            }
        }
        .overlay {
            if items.isEmpty {
                ContentUnavailableView(BL("history.empty"), systemImage: "clock.arrow.circlepath")
            }
        }
        .navigationTitle(entry.map { Board.displayName(name: $0.name, code: $0.code, lang: lang) } ?? BL("history.title"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HistoryRow: View {
    let item: Board.HistoryItem
    let lang: Lang
    let isLatest: Bool

    private var f: StatusFields { item.fields }
    private var tint: Color { IrisTheme.stateColor(f.state.rawValue) }

    /// People, injured and building (state, needs and place are shown on their own lines).
    private var details: String {
        var g = f
        g.needs = []
        return Board.describe(g, lang: lang, location: false)
            .components(separatedBy: ", ").dropFirst().joined(separator: ", ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: IrisTheme.stateSymbol(f.state.rawValue))
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                Text(Board.stateLabels[lang]?[f.state] ?? f.state.rawValue)
                    .font(.headline)
                    .foregroundStyle(tint)
                Spacer(minLength: 4)
                if isLatest { Badge(text: BL("history.latest"), tint: IrisTheme.accent) }
            }
            TimelineView(.periodic(from: .now, by: 60)) { ctx in
                VStack(alignment: .leading, spacing: 2) {
                    Text(Board.formatTime(f.t, lang: lang, mode: .relative, now: ctx.date))
                        .font(.subheadline)
                    Text(Board.formatTime(f.t, lang: lang, mode: .utc))
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                }
            }
            if !details.isEmpty {
                Text(details)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            if let g = f.geohash, let box = Geohash.decode(g) {
                Label(String(format: "%.4f, %.4f (±150 m)", box.lat, box.lon), systemImage: "mappin.and.ellipse")
                    .font(.caption.monospaced())
                    .accessibilityLabel(String(format: BL("history.place.a11y"), box.lat, box.lon))
            }
            if !f.needs.isEmpty {
                Label((Board.needLabels[lang].map { labels in f.needs.map { labels[$0] ?? $0.rawValue } } ?? [])
                        .joined(separator: ", "),
                      systemImage: f.needs.contains(.rescue) ? "light.beacon.max.fill" : "shippingbox.fill")
                    .font(.caption)
                    .foregroundStyle(f.needs.contains(.rescue) ? IrisTheme.emergency : IrisTheme.accent)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
