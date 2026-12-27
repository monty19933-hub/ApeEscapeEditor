// Takes pictures of one window, also while it is behind others: filmwindow <window id>
// For every path read from stdin, writes a JPEG there and prints "ok" (or the error).
import AppKit
import ScreenCaptureKit

_ = NSApplication.shared
let id = UInt32(CommandLine.arguments[1])!
Task {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        guard let window = content.windows.first(where: { $0.windowID == id }) else { print("no such window"); exit(1) }
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let config = SCStreamConfiguration()
        config.width = Int(window.frame.width) * 2
        config.height = Int(window.frame.height) * 2
        config.showsCursor = false
        print("ready"); fflush(stdout)
        while let path = readLine() {
            do {
                let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
                let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.92])!
                try jpeg.write(to: URL(fileURLWithPath: path))
                print("ok")
            } catch { print("error: \(error)") }
            fflush(stdout)
        }
        exit(0)
    } catch { print("error: \(error)"); exit(1) }
}
RunLoop.main.run()
