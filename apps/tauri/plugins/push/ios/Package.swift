// swift-tools-version:5.5

import PackageDescription

let package = Package(
    name: "tauri-plugin-antre-push",
    platforms: [
        .macOS(.v10_15),
        .iOS(.v15),
    ],
    products: [
        .library(
            name: "tauri-plugin-antre-push",
            type: .static,
            targets: ["tauri-plugin-antre-push"]),
    ],
    dependencies: [
        .package(name: "Tauri", path: "../.tauri/tauri-api")
    ],
    targets: [
        .target(
            name: "tauri-plugin-antre-push",
            dependencies: [
                .byName(name: "Tauri")
            ],
            path: "Sources")
    ]
)
