// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "JanParakeet",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "jan-parakeet", targets: ["JanParakeet"])],
    dependencies: [
        .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.17.7", traits: [])
    ],
    targets: [
        .executableTarget(name: "JanParakeet", dependencies: [
            .product(name: "FluidAudio", package: "FluidAudio")
        ])
    ]
)
