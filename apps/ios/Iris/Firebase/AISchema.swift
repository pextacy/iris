import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif
#if canImport(FirebaseAILogic)
import FirebaseAILogic
#endif

/// An output schema in the OpenAPI style used by `spec/prompts/*.json` (`output_schema`):
/// single `type` + `nullable`, `enum`, `minimum`/`maximum`, `items`, `minItems`/`maxItems`,
/// `properties` + `required`.
///
/// It converts to:
/// - Apple Foundation Models `GenerationSchema` (guided generation, on-device), and
/// - Firebase AI Logic `Schema` (cloud `responseSchema`).
///
/// The model output must still be validated by the caller (IrisCore validator) before use.
struct AISchema: @unchecked Sendable {
    let json: [String: Any]

    init(json: [String: Any]) {
        self.json = json
    }

    /// Loads `output_schema` from the bundled `spec/prompts/<id>.json`, or nil if the prompt has none.
    init?(promptId: String) {
        guard let prompt = BundledResources.jsonObject(BundledResources.promptPath(id: promptId)),
              let schema = prompt["output_schema"] as? [String: Any] else { return nil }
        self.json = schema
    }

    enum SchemaError: Error, LocalizedError {
        case unsupported(String)
        var errorDescription: String? {
            switch self {
            case .unsupported(let what): return "Unsupported schema: \(what)"
            }
        }
    }

    // MARK: - Helpers

    fileprivate static func type(_ node: [String: Any]) -> String {
        if let t = node["type"] as? String { return t }
        if node["properties"] != nil { return "object" }
        if node["items"] != nil { return "array" }
        if node["enum"] != nil { return "string" }
        return "string"
    }

    fileprivate static func nullable(_ node: [String: Any]) -> Bool {
        (node["nullable"] as? Bool) ?? false
    }

    fileprivate static func int(_ value: Any?) -> Int? {
        if let n = value as? NSNumber { return n.intValue }
        if let i = value as? Int { return i }
        return nil
    }

    fileprivate static func double(_ value: Any?) -> Double? {
        if let n = value as? NSNumber { return n.doubleValue }
        if let d = value as? Double { return d }
        return nil
    }

    /// Property keys with required ones first (in their declared order), then the rest sorted.
    fileprivate static func orderedKeys(_ node: [String: Any]) -> [String] {
        let props = (node["properties"] as? [String: Any]) ?? [:]
        let required = ((node["required"] as? [String]) ?? []).filter { props[$0] != nil }
        if let ordering = node["propertyOrdering"] as? [String] {
            return ordering.filter { props[$0] != nil } + props.keys.filter { !ordering.contains($0) }.sorted()
        }
        return required + props.keys.filter { !required.contains($0) }.sorted()
    }
}

// MARK: - Apple Foundation Models

#if canImport(FoundationModels)
@available(iOS 26.0, macOS 26.0, *)
extension AISchema {
    /// Converts to a Foundation Models `GenerationSchema` for guided generation on-device.
    func generationSchema() throws -> GenerationSchema {
        let root = try Self.dynamic(json, name: "Output")
        return try GenerationSchema(root: root, dependencies: [])
    }

    private static func dynamic(_ node: [String: Any], name: String) throws -> DynamicGenerationSchema {
        let description = node["description"] as? String
        switch type(node) {
        case "object":
            let props = (node["properties"] as? [String: Any]) ?? [:]
            let required = Set((node["required"] as? [String]) ?? [])
            let properties: [DynamicGenerationSchema.Property] = try orderedKeys(node).compactMap { key in
                guard let child = props[key] as? [String: Any] else { return nil }
                return DynamicGenerationSchema.Property(
                    name: key,
                    description: child["description"] as? String,
                    schema: try dynamic(child, name: "\(name)_\(key)"),
                    isOptional: !required.contains(key) || nullable(child)
                )
            }
            return DynamicGenerationSchema(name: name, description: description, properties: properties)
        case "array":
            let items = (node["items"] as? [String: Any]) ?? ["type": "string"]
            return DynamicGenerationSchema(
                arrayOf: try dynamic(items, name: "\(name)_item"),
                minimumElements: int(node["minItems"]),
                maximumElements: int(node["maxItems"])
            )
        case "string":
            if let values = node["enum"] as? [String], !values.isEmpty {
                return DynamicGenerationSchema(name: name, description: description, anyOf: values)
            }
            return DynamicGenerationSchema(type: String.self)
        case "integer":
            var guides: [GenerationGuide<Int>] = []
            switch (int(node["minimum"]), int(node["maximum"])) {
            case let (lo?, hi?): guides.append(.range(lo...hi))
            case let (lo?, nil): guides.append(.minimum(lo))
            case let (nil, hi?): guides.append(.maximum(hi))
            default: break
            }
            return DynamicGenerationSchema(type: Int.self, guides: guides)
        case "number":
            var guides: [GenerationGuide<Double>] = []
            switch (double(node["minimum"]), double(node["maximum"])) {
            case let (lo?, hi?): guides.append(.range(lo...hi))
            case let (lo?, nil): guides.append(.minimum(lo))
            case let (nil, hi?): guides.append(.maximum(hi))
            default: break
            }
            return DynamicGenerationSchema(type: Double.self, guides: guides)
        case "boolean":
            return DynamicGenerationSchema(type: Bool.self)
        case let other:
            throw SchemaError.unsupported(other)
        }
    }
}
#endif

// MARK: - Firebase AI Logic

#if canImport(FirebaseAILogic)
extension AISchema {
    /// Converts to a Firebase AI Logic `Schema` for the cloud `responseSchema`.
    func firebaseSchema() throws -> Schema {
        try Self.firebase(json)
    }

    private static func firebase(_ node: [String: Any]) throws -> Schema {
        let description = node["description"] as? String
        let isNullable = nullable(node)
        switch type(node) {
        case "object":
            let props = (node["properties"] as? [String: Any]) ?? [:]
            let required = Set((node["required"] as? [String]) ?? [])
            var properties: [String: Schema] = [:]
            for (key, value) in props {
                guard let child = value as? [String: Any] else { continue }
                properties[key] = try firebase(child)
            }
            // Only keys that made it into `properties` (Schema.object traps on unknown optional keys).
            let keys = orderedKeys(node).filter { properties[$0] != nil }
            return Schema.object(
                properties: properties,
                optionalProperties: keys.filter { !required.contains($0) },
                propertyOrdering: keys,
                description: description,
                nullable: isNullable
            )
        case "array":
            let items = (node["items"] as? [String: Any]) ?? ["type": "string"]
            return Schema.array(
                items: try firebase(items),
                description: description,
                nullable: isNullable,
                minItems: int(node["minItems"]),
                maxItems: int(node["maxItems"])
            )
        case "string":
            if let values = node["enum"] as? [String], !values.isEmpty {
                return Schema.enumeration(values: values, description: description, nullable: isNullable)
            }
            return Schema.string(description: description, nullable: isNullable)
        case "integer":
            return Schema.integer(
                description: description,
                nullable: isNullable,
                minimum: int(node["minimum"]),
                maximum: int(node["maximum"])
            )
        case "number":
            return Schema.double(
                description: description,
                nullable: isNullable,
                minimum: double(node["minimum"]),
                maximum: double(node["maximum"])
            )
        case "boolean":
            return Schema.boolean(description: description, nullable: isNullable)
        case let other:
            throw SchemaError.unsupported(other)
        }
    }
}
#endif
