import SwiftUI

enum IrisTab: String, Hashable, CaseIterable {
    case compose, board, guide, prepare, settings
}

/// Tab shell. Each tab gets its own NavigationStack, the offline banner and a 112 toolbar button;
/// feature views only provide content (and their own `.navigationTitle`).
struct RootView: View {
    @SceneStorage("iris.selectedTab") private var selection: IrisTab = .compose
    @Environment(AppModel.self) private var model
    @Environment(NetworkMonitor.self) private var network
    @Environment(RemoteConfigService.self) private var remoteConfig

    var body: some View {
        TabView(selection: $selection) {
            Tab(L("tab.compose"), systemImage: "square.and.pencil", value: IrisTab.compose) {
                shell { ComposerView() }
            }
            Tab(L("tab.board"), systemImage: "person.3.fill", value: IrisTab.board) {
                shell(showDigest: true) { BoardView() }
            }
            Tab(L("tab.guide"), systemImage: "book.fill", value: IrisTab.guide) {
                shell { GuideView() }
            }
            Tab(L("tab.prepare"), systemImage: "checklist", value: IrisTab.prepare) {
                shell { PrepareView() }
            }
            Tab(L("tab.settings"), systemImage: "gearshape.fill", value: IrisTab.settings) {
                shell(showCall: false) { SettingsView() }
            }
        }
        .animation(.easeInOut, value: network.isOnline)
        .onOpenURL { url in
            // handle(url:) ignores repeats, so BoardView handling the same link too is harmless.
            if BoardStore.shared.handle(url: url) { selection = .board }
        }
        .onReceive(NotificationCenter.default.publisher(for: .irisSharedTextArrived)) { _ in
            // Text shared from Messages / a chat app was just added: show the board with its scan summary.
            selection = .board
        }
        .onChange(of: network.reconnectCount) {
            Task { await model.networkDidReconnect() }
        }
        .onChange(of: network.isOnline) {
            model.ai.refreshAvailability()
        }
    }

    /// - Parameter showDigest: adds the announcement digest entry (online feature, Remote Config `feature_digest`).
    private func shell<Content: View>(showCall: Bool = true, showDigest: Bool = false,
                                      @ViewBuilder _ content: () -> Content) -> some View {
        NavigationStack {
            content()
                .safeAreaInset(edge: .top, spacing: 0) { OfflineBanner() }
                .toolbar {
                    if showCall { Call112ToolbarItem() }
                    if showDigest && remoteConfig.featureDigest {
                        ToolbarItem(placement: .topBarLeading) {
                            NavigationLink {
                                DigestView()
                                    .safeAreaInset(edge: .top, spacing: 0) { OfflineBanner() }
                            } label: {
                                Label(L("entry", table: DigestView.table), systemImage: "newspaper")
                                    .labelStyle(.titleAndIcon)
                            }
                            .accessibilityLabel(L("entry.a11y", table: DigestView.table))
                        }
                    }
                }
        }
    }
}
