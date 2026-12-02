import AppKit
import Foundation
import CoreServices

func fail(_ message: String) -> Never {
    fputs(message + "\n", stderr)
    exit(1)
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { exit(2) }
let appURL = URL(fileURLWithPath: arguments[1], isDirectory: true)
    .standardizedFileURL.resolvingSymlinksInPath()
guard appURL.pathExtension == "app",
      FileManager.default.fileExists(atPath: appURL.path),
      let bundle = Bundle(url: appURL),
      let bundleID = bundle.bundleIdentifier,
      bundle.executableURL != nil else {
    fail("Expected a complete application bundle at \(appURL.path)")
}

// Register this particular signed bundle in Launch Services before asking
// AppKit for its icon. Never resolve the relative build path as a file type.
let status = LSRegisterURL(appURL as CFURL, true)
guard status == noErr else {
    fail("Launch Services registration failed: \(status) for \(bundleID)")
}
print("Resolving installed application icon: \(appURL.path) (\(bundleID))")

let icon = NSWorkspace.shared.icon(forFile: appURL.path)
icon.size = NSSize(width: 512, height: 512)
guard let tiff = icon.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:]) else {
    fail("Cannot export resolved application icon")
}
try png.write(to: URL(fileURLWithPath: arguments[2]))

// A successful PNG export does not mean the app icon was found. A generic
// white document icon is also a valid NSImage. Require meaningful chromatic
// content, since the locked EX DB artwork is colored, not grayscale.
let strideX = max(1, bitmap.pixelsWide / 64)
let strideY = max(1, bitmap.pixelsHigh / 64)
var visible = 0
var chromatic = 0
for y in stride(from: 0, to: bitmap.pixelsHigh, by: strideY) {
    for x in stride(from: 0, to: bitmap.pixelsWide, by: strideX) {
        guard let color = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB),
              color.alphaComponent >= 0.75 else { continue }
        visible += 1
        let hi = max(color.redComponent, max(color.greenComponent, color.blueComponent))
        let lo = min(color.redComponent, min(color.greenComponent, color.blueComponent))
        if hi - lo >= 0.10 { chromatic += 1 }
    }
}
guard visible > 0, Double(chromatic) / Double(visible) >= 0.05 else {
    fail("System-resolved icon is unexpectedly monochrome (possible generic fallback): \(chromatic)/\(visible) chromatic samples. Inspect the exported PNG.")
}
print("Exported system-resolved application icon: \(bitmap.pixelsWide)x\(bitmap.pixelsHigh); \(chromatic)/\(visible) chromatic samples")
