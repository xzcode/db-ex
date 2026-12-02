import AppKit
import Foundation

let arguments = CommandLine.arguments
guard arguments.count == 3 else { exit(2) }
let icon = NSWorkspace.shared.icon(forFile: arguments[1])
icon.size = NSSize(width: 512, height: 512)
guard let tiff = icon.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:]) else {
    fputs("Cannot export resolved application icon\n", stderr)
    exit(1)
}
try png.write(to: URL(fileURLWithPath: arguments[2]))
print("Exported system-resolved application icon: \(bitmap.pixelsWide)x\(bitmap.pixelsHigh)")
