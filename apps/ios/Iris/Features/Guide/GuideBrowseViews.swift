import SwiftUI
import IrisCore

private func G(_ key: String) -> String { L(key, table: GuideModel.table) }

/// One stored passage, quoted verbatim with its source.
struct GuidePassageCard: View {
    let passage: Passage
    let source: GuideSource?
    var quoted = false
    var showSection = true

    var body: some View {
        IrisCard {
            if showSection || quoted {
                HStack(alignment: .firstTextBaseline) {
                    if showSection {
                        Text(passage.section)
                            .font(.subheadline.weight(.semibold))
                    }
                    Spacer()
                    if quoted {
                        Badge(text: G("badge.quoted"), systemImage: "quote.opening", tint: IrisTheme.onDevice)
                    }
                }
            }
            Text(passage.text)
                .font(.body)
                .textSelection(.enabled)
            GuideSourceLine(source: source, passageId: passage.id)
        }
    }
}

/// "Publisher · Title · date" with a link to the public document.
struct GuideSourceLine: View {
    let source: GuideSource?
    let passageId: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let source {
                Text("\(source.publisher) · \(source.title) · \(source.date)")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let url = URL(string: source.url) {
                    Link(destination: url) {
                        Label(G("source.open"), systemImage: "arrow.up.right.square")
                            .font(.caption)
                    }
                    .accessibilityHint(G("source.open.hint"))
                }
            }
            Text(passageId)
                .font(.caption2.monospaced())
                .foregroundStyle(.tertiary)
        }
    }
}

/// Section browser for the selected guide pack, with a local text filter.
struct GuideSectionsView: View {
    let model: GuideModel
    @State private var filter = ""

    private var filtered: [(name: String, passages: [Passage])] {
        let q = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return model.sections }
        return model.sections.filter { section in
            section.name.localizedStandardContains(q) || section.passages.contains { $0.text.localizedStandardContains(q) }
        }
    }

    var body: some View {
        List {
            ForEach(filtered, id: \.name) { section in
                NavigationLink {
                    GuideSectionDetailView(name: section.name, passages: section.passages, model: model)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(section.name)
                        Text(String(format: G("section.passages.count"), section.passages.count))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .frame(minHeight: IrisTheme.minTapSize - 8)
                }
            }
        }
        .overlay {
            if filtered.isEmpty {
                ContentUnavailableView.search(text: filter)
            }
        }
        .searchable(text: $filter, prompt: G("sections.filter"))
        .navigationTitle(G("browse.sections"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct GuideSectionDetailView: View {
    let name: String
    let passages: [Passage]
    let model: GuideModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: IrisTheme.spacing) {
                ForEach(passages) { passage in
                    GuidePassageCard(passage: passage, source: model.source(for: passage), showSection: false)
                }
                Call112Button()
                    .padding(.top, 4)
            }
            .padding(IrisTheme.padding)
        }
        .background(IrisTheme.background)
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Public documents the pack is built from. No affiliation is implied.
struct GuidePackSourcesView: View {
    let pack: GuidePack

    var body: some View {
        List {
            Section {
                ForEach(pack.sources) { source in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(source.title).font(.subheadline.weight(.semibold))
                        Text(source.publisher).font(.caption)
                        Text("\(source.date) · \(source.licence)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        if let url = URL(string: source.url) {
                            Link(destination: url) {
                                Text(source.url).font(.caption2).lineLimit(1).truncationMode(.middle)
                            }
                        }
                    }
                    .padding(.vertical, 2)
                }
            } footer: {
                Text(G("sources.note"))
            }
        }
        .navigationTitle(G("browse.sources"))
        .navigationBarTitleDisplayMode(.inline)
    }
}
