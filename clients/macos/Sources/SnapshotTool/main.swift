import AppKit
import Foundation
import OttAppUI
import SwiftUI

// Renders every view state to PNG with ImageRenderer (plan L7). Run from clients/macos:
//   swift run SnapshotTool            -> build/snapshots/*.png
// Agents cannot see the screen, so they open these files instead.

@MainActor
func run() async -> Int32 {
    _ = NSApplication.shared
    let directory = ProcessInfo.processInfo.environment["OTT_SNAPSHOT_DIR"]
        ?? FileManager.default.currentDirectoryPath + "/build/snapshots"
    do {
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
    } catch {
        print("cannot create \(directory): \(error)")
        return 1
    }

    var failures = 0
    for scene in await SnapshotCatalog.scenes() {
        let renderer = ImageRenderer(content: scene.view)
        renderer.scale = 2
        renderer.proposedSize = ProposedViewSize(scene.size)
        guard let image = renderer.nsImage,
              let tiff = image.tiffRepresentation,
              let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
            print("FAILED \(scene.name)")
            failures += 1
            continue
        }
        let path = "\(directory)/\(scene.name).png"
        do {
            try png.write(to: URL(fileURLWithPath: path))
            print("wrote \(path) (\(Int(scene.size.width))x\(Int(scene.size.height)))")
        } catch {
            print("FAILED \(scene.name): \(error)")
            failures += 1
        }
    }
    return failures == 0 ? 0 : 1
}

exit(await run())
