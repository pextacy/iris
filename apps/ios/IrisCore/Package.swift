// swift-tools-version:5.9
// IrisCore: pure Swift shared logic for the Iris iOS app (no Firebase).
// Status codec (spec/codec), validator, BM25 retrieval, answer guard, family board, guide pack models.
import PackageDescription

let package = Package(
    name: "IrisCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "IrisCore", targets: ["IrisCore"]),
    ],
    targets: [
        .target(name: "IrisCore", path: "Sources/IrisCore"),
        .testTarget(name: "IrisCoreTests", dependencies: ["IrisCore"], path: "Tests/IrisCoreTests"),
    ]
)
