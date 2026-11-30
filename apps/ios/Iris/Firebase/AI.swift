import Foundation
import Observation
import IrisCore
#if canImport(FoundationModels)
import FoundationModels
#endif
#if canImport(FirebaseAILogic)
import FirebaseAILogic
#endif

// Hybrid inference for Iris on iOS.
//
// On-device: Apple Foundation Models, offline, private.
// Cloud: Gemini through Firebase AI Logic (`FirebaseAI.firebaseAI(backend: .googleAI())`),
// protected by App Check (limited-use tokens).
//
// Two compile-time paths, same `AIResult` / `AISource` contract:
// - `#if compiler(>=6.4) && canImport(FirebaseAILogic)`: the Firebase AI Logic hybrid session
//   (`ai.generativeModelSession(model: .hybridModel(primary:secondary:))` with
//   `FirebaseAI.SystemLanguageModel.default` and `ai.geminiModel(name:)`), ordered by the task's preference
//   (prefer on-device, then cloud). The inference source is read from `response.rawResponse.modelVersion`.
// - `#else` (the current toolchain / firebase-ios-sdk 13.2.0, which has no hybrid session): direct
//   `SystemLanguageModel` on-device and `generativeModel` in the cloud, routed here with fallback.
// Every result reports its source.

/// The Iris AI tasks (ids match `spec/prompts/<id>.json`).
enum AITask: String, CaseIterable, Sendable {
    case statusExtract = "status_extract"
    case guideAnswer = "guide_answer"
    case triage = "triage"
    case digest = "digest"
    case translate = "translate"
    /// Online-only "longer explanation" from the same retrieved guide passages.
    case guideExplain = "guide_explain"

    /// Routing from PLAN.md section 2.
    var preference: InferencePreference {
        switch self {
        case .statusExtract, .guideAnswer, .triage: return .preferOnDevice
        // guide_explain is offered only when online with cloud available (GuideModel.canExplain) and prefers the
        // cloud (Android GUIDE_EXPLAIN preferOnDevice = false); its reply goes through IrisCore ExplainGuard.
        case .digest, .translate, .guideExplain: return .preferInCloud
        }
    }

    /// Output budget. On-device outputs above ~256 tokens are discouraged.
    var maxOutputTokens: Int {
        switch self {
        case .statusExtract: return 200
        case .triage: return 200
        case .guideAnswer: return 256
        case .digest: return 400
        case .translate: return 400
        case .guideExplain: return 700
        }
    }
}

enum InferencePreference: String, Sendable {
    case preferOnDevice = "prefer_on_device"
    case preferInCloud = "prefer_in_cloud"
    case onlyOnDevice = "only_on_device"
    case onlyInCloud = "only_in_cloud"
}

/// Where an AI result came from. Raw values match the web/Android badge strings.
enum AISource: String, Sendable, Codable {
    case onDevice = "on-device"
    case cloud = "cloud"
}

struct AIResult: Sendable {
    /// Raw model text. For schema'd calls this is a JSON string; validate it before use.
    let text: String
    let source: AISource
    /// "apple-foundation-models-system-language-model" on-device, else the cloud model name.
    let model: String
}

enum OnDeviceAvailability: Equatable, Sendable {
    case available
    case deviceNotEligible
    case appleIntelligenceNotEnabled
    case modelNotReady
    case unsupported
    case other(String)

    var isAvailable: Bool { self == .available }
}

enum CloudAvailability: Equatable, Sendable {
    case available
    /// GoogleService-Info.plist not bundled.
    case notConfigured
    case offline
    /// The user turned off cloud fallback in Settings.
    case disabledByUser

    var isAvailable: Bool { self == .available }
}

enum AIError: Error, LocalizedError {
    /// Neither on-device nor cloud can run this request. Callers fall back to deterministic behaviour
    /// (manual status form, passages-only guide, keyword triage).
    case noModelAvailable
    case emptyResponse
    case underlying(source: AISource, message: String)

    var errorDescription: String? {
        switch self {
        case .noModelAvailable: return "No AI model is available."
        case .emptyResponse: return "The model returned no text."
        case let .underlying(source, message): return "\(source.rawValue): \(message)"
        }
    }
}

@MainActor
@Observable
final class AIService {
    static let shared = AIService()

    static let onDeviceModelName = "apple-foundation-models-system-language-model"
    static let allowCloudKey = "iris.ai.allowCloud"

    private(set) var onDevice: OnDeviceAvailability = .unsupported
    private(set) var cloud: CloudAvailability = .notConfigured
    /// Whether the on-device model supports Turkish for the current OS/model version.
    private(set) var onDeviceSupportsTurkish = false
    /// Last source used, for a global indicator if a view wants one.
    private(set) var lastSource: AISource?

    /// User setting: allow cloud fallback. Default on. Off = strictly on-device/offline.
    var allowCloud: Bool {
        didSet {
            UserDefaults.standard.set(allowCloud, forKey: Self.allowCloudKey)
            refreshAvailability()
        }
    }

    var isAnyAvailable: Bool { onDevice.isAvailable || cloud.isAvailable }

    private init() {
        allowCloud = (UserDefaults.standard.object(forKey: Self.allowCloudKey) as? Bool) ?? true
        refreshAvailability()
    }

    // MARK: Availability

    func refreshAvailability() {
        onDevice = Self.currentOnDeviceAvailability()
        onDeviceSupportsTurkish = Self.onDeviceSupports(languageCode: "tr")
        if !FirebaseBootstrap.shared.isConfigured {
            cloud = .notConfigured
        } else if !allowCloud {
            cloud = .disabledByUser
        } else if !NetworkMonitor.shared.isOnline {
            cloud = .offline
        } else {
            cloud = .available
        }
    }

    /// Loads the on-device model into memory ahead of the first request.
    func prewarmOnDevice() {
        #if canImport(FoundationModels)
        guard Self.currentOnDeviceAvailability() == .available else { return }
        LanguageModelSession(model: SystemLanguageModel.default).prewarm()
        #endif
    }

    private static func currentOnDeviceAvailability() -> OnDeviceAvailability {
        #if canImport(FoundationModels)
        switch SystemLanguageModel.default.availability {
        case .available:
            return .available
        case .unavailable(let reason):
            switch reason {
            case .deviceNotEligible: return .deviceNotEligible
            case .appleIntelligenceNotEnabled: return .appleIntelligenceNotEnabled
            case .modelNotReady: return .modelNotReady
            @unknown default: return .other(String(describing: reason))
            }
        @unknown default:
            return .other("unknown")
        }
        #else
        return .unsupported
        #endif
    }

    private static func onDeviceSupports(languageCode: String) -> Bool {
        #if canImport(FoundationModels)
        return SystemLanguageModel.default.supportsLocale(Locale(identifier: languageCode))
        #else
        return false
        #endif
    }

    // MARK: Generate

    /// Runs one single-turn request with hybrid routing.
    /// - Parameters:
    ///   - task: decides the routing preference (unless `preference` overrides it) and output budget.
    ///   - system: system instructions (from `spec/prompts/<id>.json`, rendered by IrisCore).
    ///   - prompt: the rendered user prompt. Untrusted data must already be inside fenced DATA blocks.
    ///   - schema: optional output schema; enables guided generation on-device and JSON mode in cloud.
    /// - Throws: `AIError.noModelAvailable` if nothing can run it; callers then use deterministic fallbacks.
    func generate(
        task: AITask,
        system: String? = nil,
        prompt: String,
        schema: AISchema? = nil,
        preference: InferencePreference? = nil
    ) async throws -> AIResult {
        refreshAvailability()
        let pref = preference ?? task.preference
        let order = HybridInference.order(
            preferOnDevice: pref == .preferOnDevice || pref == .onlyOnDevice,
            allowOnDevice: pref != .onlyInCloud,
            allowCloud: pref != .onlyOnDevice,
            onDeviceAvailable: onDevice.isAvailable,
            cloudAvailable: cloud.isAvailable
        )
        guard !order.isEmpty else { throw AIError.noModelAvailable }

        #if compiler(>=6.4) && canImport(FirebaseAILogic)
        // The hybrid session needs a configured Firebase app; without one only the on-device side is available
        // and the direct Foundation Models call below serves it.
        if FirebaseBootstrap.shared.isConfigured {
            let result = try await runHybrid(order: order, system: system, prompt: prompt, schema: schema, maxTokens: task.maxOutputTokens)
            lastSource = result.source
            return result
        }
        #endif
        return try await runRouted(order: order, system: system, prompt: prompt, schema: schema, maxTokens: task.maxOutputTokens)
    }

    /// Direct routing: each side in `order` is tried once, the first success wins.
    private func runRouted(order: [HybridInference.Side], system: String?, prompt: String, schema: AISchema?, maxTokens: Int) async throws -> AIResult {
        var lastError: Error?
        for side in order {
            switch side {
            case .onDevice:
                do {
                    let text = try await runOnDevice(system: system, prompt: prompt, schema: schema, maxTokens: maxTokens)
                    lastSource = .onDevice
                    return AIResult(text: text, source: .onDevice, model: Self.onDeviceModelName)
                } catch {
                    lastError = AIError.underlying(source: .onDevice, message: error.localizedDescription)
                }
            case .cloud:
                do {
                    let (text, model) = try await runCloud(system: system, prompt: prompt, schema: schema, maxTokens: maxTokens)
                    lastSource = .cloud
                    return AIResult(text: text, source: .cloud, model: model)
                } catch {
                    lastError = AIError.underlying(source: .cloud, message: error.localizedDescription)
                }
            }
        }
        throw lastError ?? AIError.noModelAvailable
    }

    #if compiler(>=6.4) && canImport(FirebaseAILogic)
    // MARK: Hybrid (Firebase AI Logic hybrid session)

    /// One request through the Firebase AI Logic hybrid session: `order` decides primary and secondary
    /// (or a single model when only one side can run). App Check limited-use tokens, as for the cloud call.
    private func runHybrid(order: [HybridInference.Side], system: String?, prompt: String, schema: AISchema?, maxTokens: Int) async throws -> AIResult {
        let modelName = RemoteConfigService.shared.cloudModel
        let ai = FirebaseAI.firebaseAI(backend: .googleAI(), useLimitedUseAppCheckTokens: true)
        let cloudModel = ai.geminiModel(name: modelName)
        let systemModel = FirebaseAI.SystemLanguageModel.default
        // A fresh session per call keeps every request single-turn.
        let session = switch (order.first, order.dropFirst().first) {
        case (.onDevice?, .cloud?): ai.generativeModelSession(model: .hybridModel(primary: systemModel, secondary: cloudModel))
        case (.cloud?, .onDevice?): ai.generativeModelSession(model: .hybridModel(primary: cloudModel, secondary: systemModel))
        case (.onDevice?, _): ai.generativeModelSession(model: systemModel)
        default: ai.generativeModelSession(model: cloudModel)
        }
        // No temperature/topK on the Gemini side: deprecated and unsupported for Gemini 3.x models.
        let fullPrompt = Self.hybridPrompt(system: system, prompt: prompt, schema: schema)
        do {
            let response = try await session.respond(
                to: fullPrompt,
                options: .hybrid(
                    gemini: GenerationConfig(
                        maxOutputTokens: maxTokens,
                        responseMIMEType: schema == nil ? nil : "application/json",
                        responseSchema: try schema?.firebaseSchema()
                    ),
                    foundationModels: FirebaseAI.GenerationOptions(sampling: .greedy, maximumResponseTokens: maxTokens)
                )
            )
            let text = response.content.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { throw AIError.emptyResponse }
            let modelVersion = response.rawResponse.modelVersion
            let cloudServed = HybridInference.servedByCloud(
                modelVersion: modelVersion,
                cloudModel: modelName,
                cloudInSession: order.contains(.cloud),
                onDeviceInSession: order.contains(.onDevice)
            )
            return AIResult(
                text: text,
                source: cloudServed ? .cloud : .onDevice,
                model: cloudServed ? modelName : Self.onDeviceModelName
            )
        } catch let error as AIError {
            throw error
        } catch {
            throw AIError.underlying(source: order.first == .cloud ? .cloud : .onDevice, message: error.localizedDescription)
        }
    }

    #endif

    /// The hybrid session takes one prompt: system instructions first, then the output schema (when there is
    /// one), then the rendered user prompt whose untrusted parts are already in fenced DATA blocks.
    static func hybridPrompt(system: String?, prompt: String, schema: AISchema?) -> String {
        var parts: [String] = []
        if let system, !system.isEmpty { parts.append(system) }
        if let schema, let data = try? JSONSerialization.data(withJSONObject: schema.json, options: [.sortedKeys]),
           let json = String(data: data, encoding: .utf8) {
            parts.append("Output ONLY one JSON object matching this JSON schema:\n" + json)
        }
        parts.append(prompt)
        return parts.joined(separator: "\n\n")
    }

    /// Convenience: loads the output schema from `spec/prompts/<task>.json`.
    func generate(task: AITask, system: String? = nil, prompt: String, useSpecSchema: Bool) async throws -> AIResult {
        try await generate(task: task, system: system, prompt: prompt, schema: useSpecSchema ? AISchema(promptId: task.rawValue) : nil)
    }

    // MARK: On-device (Apple Foundation Models)

    private func runOnDevice(system: String?, prompt: String, schema: AISchema?, maxTokens: Int) async throws -> String {
        #if canImport(FoundationModels)
        // Sessions keep history; a fresh session per call keeps every request single-turn.
        let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: system)
        let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: maxTokens)
        if let schema {
            let generationSchema = try schema.generationSchema()
            let response = try await session.respond(to: prompt, schema: generationSchema, includeSchemaInPrompt: true, options: options)
            return response.content.jsonString
        }
        let response = try await session.respond(to: prompt, options: options)
        let text = response.content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw AIError.emptyResponse }
        return text
        #else
        throw AIError.noModelAvailable
        #endif
    }

    // MARK: Cloud (Firebase AI Logic)

    private func runCloud(system: String?, prompt: String, schema: AISchema?, maxTokens: Int) async throws -> (String, String) {
        #if canImport(FirebaseAILogic)
        guard FirebaseBootstrap.shared.isConfigured else { throw AIError.noModelAvailable }
        let modelName = RemoteConfigService.shared.cloudModel
        let ai = FirebaseAI.firebaseAI(backend: .googleAI(), useLimitedUseAppCheckTokens: true)
        // No temperature/topK: deprecated and unsupported for Gemini 3.x models.
        let config = GenerationConfig(
            maxOutputTokens: maxTokens,
            responseMIMEType: schema == nil ? nil : "application/json",
            responseSchema: try schema?.firebaseSchema()
        )
        let model = ai.generativeModel(
            modelName: modelName,
            generationConfig: config,
            systemInstruction: system.map { ModelContent(role: "system", parts: $0) }
        )
        let response = try await model.generateContent(prompt)
        guard let text = response.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
            throw AIError.emptyResponse
        }
        return (text, modelName)
        #else
        throw AIError.noModelAvailable
        #endif
    }
}
