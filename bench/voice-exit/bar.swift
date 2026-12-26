// Watches the on-screen windows of one process (the OpenSkydive test copy) and whether that process records from the microphone,
// printing one JSON line whenever either changes: {"t": epoch ms, "windows": [{layer, w, h}], "mic": bool}.
// The command bar is a floating panel (layer 3); RunBadge's capsule and the output card float too, so "no floating
// window" means the bar is collapsed with nothing left on screen. Usage: swift bar.swift <pid> <seconds>
import AppKit
import CoreAudio

let args = CommandLine.arguments
guard args.count >= 3, let pid = Int32(args[1]), let seconds = Double(args[2]) else {
    FileHandle.standardError.write("usage: swift bar.swift <pid> <seconds>\n".data(using: .utf8)!)
    exit(2)
}

/// True while the given process records from any input (macOS 14 process objects); falls back to the default
/// input device running for anyone when the process list is not available.
func micRunning(for pid: Int32) -> Bool {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList,
                                             mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size = UInt32(0)
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr else { return false }
    var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &objects) == noErr else { return false }
    for object in objects {
        var p = pid_t(0)
        var psize = UInt32(MemoryLayout<pid_t>.size)
        address.mSelector = kAudioProcessPropertyPID
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &psize, &p) == noErr, p == pid else { continue }
        var running = UInt32(0)
        var rsize = UInt32(MemoryLayout<UInt32>.size)
        address.mSelector = kAudioProcessPropertyIsRunningInput
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &rsize, &running) == noErr else { return false }
        return running != 0
    }
    return false
}

func windows() -> [[String: Int]] {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    return list.compactMap { w in
        guard (w[kCGWindowOwnerPID as String] as? Int32) == pid, let layer = w[kCGWindowLayer as String] as? Int, layer > 0,
              let b = w[kCGWindowBounds as String] as? [String: Double] else { return nil }
        return ["layer": layer, "w": Int(b["Width"] ?? 0), "h": Int(b["Height"] ?? 0)]
    }
}

var last = ""
let end = Date().addingTimeInterval(seconds)
while Date() < end {
    let line: [String: Any] = ["windows": windows(), "mic": micRunning(for: pid)]
    let data = try! JSONSerialization.data(withJSONObject: line, options: [.sortedKeys])
    let s = String(data: data, encoding: .utf8)!
    if s != last {
        last = s
        print("{\"t\":\(Int(Date().timeIntervalSince1970 * 1000)),\(s.dropFirst())")
        fflush(stdout)
    }
    Thread.sleep(forTimeInterval: 0.05)
}
