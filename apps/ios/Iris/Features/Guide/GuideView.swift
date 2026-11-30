import SwiftUI
import IrisCore

/// Guide Q&A. Answers come only from the bundled official guide passages: BM25 retrieval, then
/// guide_answer (prefer on-device) checked by the quote guard; otherwise passages are shown as they are,
/// or "not in the guide, call 112". RootView adds the NavigationStack, offline banner and 112 button.
struct GuideView: View {
    @State private var model = GuideModel()
    @Environment(AIService.self) private var ai
    @FocusState private var questionFocused: Bool

    private func G(_ key: String) -> String { L(key, table: GuideModel.table) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: IrisTheme.spacing + 4) {
                guidesVersionNotice
                askCard
                result
                browseCard
                footer
            }
            .padding(IrisTheme.padding)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(IrisTheme.background)
        .navigationTitle(G("title"))
    }

    // MARK: Ask

    private var askCard: some View {
        IrisCard {
            Text(G("intro"))
                .font(.subheadline)
                .foregroundStyle(.secondary)

            Picker(G("lang.label"), selection: $model.lang) {
                Text("Türkçe").tag(Lang.tr)
                Text("English").tag(Lang.en)
            }
            .pickerStyle(.segmented)
            .accessibilityLabel(G("lang.label"))

            TextField(G("question.placeholder"), text: $model.question, axis: .vertical)
                .lineLimit(1...4)
                .textFieldStyle(.roundedBorder)
                .submitLabel(.search)
                .focused($questionFocused)
                .onSubmit(ask)
                .accessibilityLabel(G("question.a11y"))

            Button(action: ask) {
                if model.isBusy {
                    ProgressView().tint(.white)
                } else {
                    Label(G("ask"), systemImage: "text.magnifyingglass")
                }
            }
            .buttonStyle(.irisPrimary)
            .disabled(model.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.isBusy)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(model.examples, id: \.self) { example in
                        Button(example) {
                            questionFocused = false
                            model.ask(example)
                        }
                        .font(.footnote)
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                    }
                }
            }
            .accessibilityLabel(G("examples.a11y"))

            if !ai.isAnyAvailable {
                Label(G("ai.none"), systemImage: "text.quote")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func ask() {
        questionFocused = false
        model.ask()
    }

    // MARK: Result

    @ViewBuilder
    private var result: some View {
        switch model.phase {
        case .idle:
            EmptyView()
        case let .generating(_, hits):
            IrisCard {
                HStack(spacing: 8) {
                    ProgressView()
                    Text(G("generating")).font(.subheadline)
                }
                Text(G("generating.note")).font(.caption).foregroundStyle(.secondary)
            }
            passages(hits, title: G("passages.found"))
        case let .done(outcome):
            outcomeView(outcome)
            explainSection(outcome)
        }
    }

    // MARK: Guides version notice (non-blocking)

    @ViewBuilder
    private var guidesVersionNotice: some View {
        if case let .differs(bundled, latest) = model.guidesVersionStatus {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "info.circle")
                    .foregroundStyle(IrisTheme.offline)
                    .accessibilityHidden(true)
                Text(String(format: G("version.differs"), bundled, latest))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(10)
            .background(IrisTheme.offline.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .combine)
        }
    }

    // MARK: Longer explanation (online only)

    @ViewBuilder
    private func explainSection(_ outcome: GuideOutcome) -> some View {
        switch model.explain {
        case .idle:
            if model.canExplain { explainButton }
        case .generating:
            IrisCard {
                HStack(spacing: 8) {
                    ProgressView()
                    Text(G("explain.generating")).font(.subheadline)
                    Spacer()
                    SourceBadge(source: .cloud)
                }
            }
        case let .answered(segments, quotedIds, source):
            IrisCard {
                HStack(spacing: 6) {
                    Text(G("explain.title")).font(.headline)
                    Spacer()
                    Badge(text: G("badge.verified"), systemImage: "checkmark.seal.fill", tint: IrisTheme.onDevice)
                    SourceBadge(source: source)
                }
                Text(QuoteHighlighter.attributed(segments))
                    .font(.body)
                    .textSelection(.enabled)
                    .accessibilityHint(G("answer.hint.a11y"))
                Text(G("answer.legend"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            let quoted = outcome.hits.filter { quotedIds.contains($0.passage.id) }
            passages(quoted.isEmpty ? outcome.hits : quoted, title: G("explain.sources"), quotedIds: Set(quotedIds))
        case let .fallback(reason, source):
            IrisCard {
                HStack {
                    Text(G("explain.title")).font(.headline)
                    Spacer()
                    Badge(text: G("badge.passagesOnly"), systemImage: "text.quote")
                    if let source { SourceBadge(source: source) }
                }
                Text(G(reason.messageKey))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            // The retrieved passages are already shown above as the answer; nothing unverified is displayed.
            if model.canExplain { explainButton }
        }
    }

    private var explainButton: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {
                model.requestExplanation()
            } label: {
                Label(G("explain.button"), systemImage: "text.append")
            }
            .buttonStyle(.bordered)
            Text(G("explain.note"))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private func outcomeView(_ outcome: GuideOutcome) -> some View {
        switch outcome.kind {
        case .medical:
            medicalCard
            if !outcome.hits.isEmpty {
                DisclosureGroup(G("medical.browse")) {
                    VStack(spacing: IrisTheme.spacing) {
                        ForEach(outcome.hits, id: \.passage.id) { hit in
                            GuidePassageCard(passage: hit.passage, source: model.source(for: hit.passage))
                        }
                    }
                    .padding(.top, 8)
                }
            }

        case .notInGuide:
            notInGuideCard(lang: outcome.lang, source: nil)

        case let .modelNotInGuide(source):
            notInGuideCard(lang: outcome.lang, source: source)
            DisclosureGroup(G("passages.related")) {
                VStack(spacing: IrisTheme.spacing) {
                    ForEach(outcome.hits, id: \.passage.id) { hit in
                        GuidePassageCard(passage: hit.passage, source: model.source(for: hit.passage))
                    }
                }
                .padding(.top, 8)
            }
            .font(.subheadline)

        case let .answer(segments, cited, source):
            IrisCard {
                HStack(spacing: 6) {
                    Text(G("answer.title")).font(.headline)
                    Spacer()
                    Badge(text: G("badge.verified"), systemImage: "checkmark.seal.fill", tint: IrisTheme.onDevice)
                    SourceBadge(source: source)
                }
                Text(QuoteHighlighter.attributed(segments))
                    .font(.body)
                    .textSelection(.enabled)
                    .accessibilityHint(G("answer.hint.a11y"))
                Text(G("answer.legend"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            let citedHits = outcome.hits.filter { cited.contains($0.passage.id) }
            passages(citedHits, title: G("passages.cited"), quotedIds: Set(segments.compactMap(\.passageId)))
            let others = outcome.hits.filter { !cited.contains($0.passage.id) }
            if !others.isEmpty {
                DisclosureGroup(G("passages.other")) {
                    VStack(spacing: IrisTheme.spacing) {
                        ForEach(others, id: \.passage.id) { hit in
                            GuidePassageCard(passage: hit.passage, source: model.source(for: hit.passage))
                        }
                    }
                    .padding(.top, 8)
                }
                .font(.subheadline)
            }

        case let .passagesOnly(reason):
            IrisCard {
                HStack {
                    Text(G("passagesOnly.title")).font(.headline)
                    Spacer()
                    Badge(text: G("badge.passagesOnly"), systemImage: "text.quote")
                    if let source = reason.source { SourceBadge(source: source) }
                }
                Text(G(reason.messageKey))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            passages(outcome.hits, title: G("passages.found"))
        }
    }

    private var medicalCard: some View {
        IrisCard {
            Image(systemName: "cross.case.fill")
                .foregroundStyle(IrisTheme.emergency)
                .accessibilityHidden(true)
            Text(G("medical.title"))
                .font(.title3.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            Text(G("medical.body"))
                .font(.subheadline)
            Call112Button()
        }
        .accessibilityElement(children: .contain)
    }

    private func notInGuideCard(lang: Lang, source: AISource?) -> some View {
        IrisCard {
            HStack {
                Image(systemName: "exclamationmark.bubble.fill")
                    .foregroundStyle(IrisTheme.emergency)
                    .accessibilityHidden(true)
                Spacer()
                if let source { SourceBadge(source: source) }
            }
            Text(AnswerGuard.notInGuideText(lang))
                .font(.title3.weight(.semibold))
            Text(G("notInGuide.note"))
                .font(.caption)
                .foregroundStyle(.secondary)
            Call112Button()
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private func passages(_ hits: [RetrievalHit], title: String, quotedIds: Set<String> = []) -> some View {
        if !hits.isEmpty {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
                .padding(.top, 4)
            ForEach(hits, id: \.passage.id) { hit in
                GuidePassageCard(
                    passage: hit.passage,
                    source: model.source(for: hit.passage),
                    quoted: quotedIds.contains(hit.passage.id)
                )
            }
        }
    }

    // MARK: Browse

    private var browseCard: some View {
        IrisCard {
            Text(G("browse.title")).font(.headline)
            if let pack = model.pack {
                NavigationLink {
                    GuideSectionsView(model: model)
                } label: {
                    row(G("browse.sections"), detail: String(format: G("browse.sections.count"), model.sections.count), icon: "list.bullet.rectangle")
                }
                Divider()
                NavigationLink {
                    GuidePackSourcesView(pack: pack)
                } label: {
                    row(G("browse.sources"), detail: String(format: G("browse.sources.count"), pack.sources.count), icon: "building.columns")
                }
                Text(String(format: G("browse.version"), pack.version))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                Label(G("pack.missing"), systemImage: "exclamationmark.triangle")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func row(_ title: String, detail: String, icon: String) -> some View {
        HStack {
            Label(title, systemImage: icon)
            Spacer()
            Text(detail).foregroundStyle(.secondary)
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .frame(minHeight: IrisTheme.minTapSize)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var footer: some View {
        Text(G("disclaimer"))
            .font(.caption)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension GuideExplainFallback {
    var messageKey: String {
        switch self {
        case .notInGuide: return "explain.fallback.notInGuide"
        case .invalidOutput: return "explain.fallback.invalid"
        case .notQuoted: return "explain.fallback.unverified"
        case .failed: return "explain.fallback.failed"
        }
    }
}

extension GuideOutcome.PassagesReason {
    var source: AISource? {
        switch self {
        case let .unverified(s), let .invalidOutput(s): return s
        case .noAI, .failed: return nil
        }
    }

    var messageKey: String {
        switch self {
        case .noAI: return "passagesOnly.noAI"
        case .unverified: return "passagesOnly.unverified"
        case .invalidOutput: return "passagesOnly.invalid"
        case .failed: return "passagesOnly.failed"
        }
    }
}

#Preview {
    NavigationStack { GuideView() }
        .environment(NetworkMonitor.shared)
        .environment(AIService.shared)
}
