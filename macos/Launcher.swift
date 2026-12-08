import AppKit
import Darwin
import OSLog

let logger = Logger(subsystem: "io.github.theoutdoorprogrammer.slackmoji", category: "launcher")
let slackPath = "/Applications/Slack.app"
let executable = slackPath + "/Contents/MacOS/Slack"

func fail(_ message: String) -> Never {
    logger.error("Slack emoji launcher failed")
    NSApplication.shared.setActivationPolicy(.regular)
    let alert = NSAlert()
    alert.messageText = "Could not open Slack with emojis"
    alert.informativeText = message
    alert.addButton(withTitle: "OK")
    alert.runModal()
    exit(1)
}

guard let node = Bundle.main.object(forInfoDictionaryKey: "SlackmojiNodePath") as? String,
      let cli = Bundle.main.object(forInfoDictionaryKey: "SlackmojiCLIPath") as? String,
      FileManager.default.isExecutableFile(atPath: node),
      FileManager.default.fileExists(atPath: cli) else {
    fail("Reinstall this launcher from the slackmoji folder. Its Node or overlay installation has moved.")
}
guard FileManager.default.isExecutableFile(atPath: executable) else {
    fail("Slack must be installed in /Applications/Slack.app.")
}

let alreadyRunning = NSWorkspace.shared.runningApplications.contains {
    $0.bundleURL?.path == slackPath && $0.processIdentifier != getpid()
}
let setup = Process()
setup.executableURL = URL(fileURLWithPath: node)
setup.arguments = [cli, alreadyRunning ? "start" : "prepare"]
let logDirectory = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/slackmoji", isDirectory: true)
do {
    try FileManager.default.createDirectory(at: logDirectory, withIntermediateDirectories: true,
                                          attributes: [.posixPermissions: 0o700])
    let logURL = logDirectory.appendingPathComponent("launcher.log")
    if !FileManager.default.fileExists(atPath: logURL.path) {
        FileManager.default.createFile(atPath: logURL.path, contents: nil, attributes: [.posixPermissions: 0o600])
    }
    let log = try FileHandle(forWritingTo: logURL)
    try log.seekToEnd()
    setup.standardOutput = log
    setup.standardError = log
    try setup.run()
    setup.waitUntilExit()
    try log.close()
} catch {
    fail("The overlay could not start. Check ~/Library/Application Support/slackmoji/launcher.log.")
}
guard setup.terminationStatus == 0 else {
    fail("The overlay could not start. Check ~/Library/Application Support/slackmoji/launcher.log.")
}
if alreadyRunning {
    NSWorkspace.shared.runningApplications.first { $0.bundleURL?.path == slackPath }?
        .activate(options: [.activateAllWindows])
    exit(0)
}

logger.info("Replacing launcher process with Slack")
// Replacing this process avoids a second running Dock app.
let arguments = [executable, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=9237"]
let pointers = arguments.map { strdup($0) }
var argv = pointers + [nil]
execv(executable, &argv)
pointers.forEach { free($0) }
fail("Slack's executable could not be started. Try opening the original Slack app.")
