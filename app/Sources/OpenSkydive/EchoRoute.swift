// When the microphone gets the system's echo cancellation (voice processing, SpeechInput.echoCancelled). Realtime
// audio always had it: the planner must not hear itself. Every other engine had none, so with spoken feedback on the
// microphone heard the computer's voice from the speakers, and only the word filter (src/agent/voicecmd.js) kept
// it from coming back as a task; a misheard word let it through (a Windows user, 2026-12-26: "开开声音麦克风也会听到
// 就直接把ai说的话又输入进去了"). Now voice processing is on for every engine while spoken feedback is on and plays
// from speakers. It stays off where it brings nothing or could hurt:
//   - headphones or a Bluetooth headset are the output: the microphone cannot hear the voice, and a Bluetooth mic
//     would drop to its call profile;
//   - the input has more than two channels (an audio interface, #206): voice processing mixes them down its own way.
//     Checked only while voice processing is off: once on, the default input reads as the system's voice-processing
//     aggregate device, whose many channels turned it off again on the next take and left the microphone silent
//     (bench 2026-12-26).
// OPENSKYDIVE_ECHO_CANCEL=0|1 forces it off or on, for checks.
import CoreAudio
import Foundation

enum EchoRoute {
    @MainActor static func wanted(live: Bool, on: Bool) -> Bool {
        if live { return true }
        switch ProcessInfo.processInfo.environment["OPENSKYDIVE_ECHO_CANCEL"] {
        case "0": return false
        case "1": return true
        default: break
        }
        let off: String? = !AppSettings.shared.speakReplies ? "spoken feedback is off"
            : outputIsPrivate() ? "output is headphones or Bluetooth"
            : !on && inputChannels() > 2 ? "input has \(inputChannels()) channels" : nil
        if let off { SpeechInput.note("echo cancellation not wanted: \(off)") }
        return off == nil
    }

    /// The default output is headphones (the built-in jack) or a Bluetooth device.
    static func outputIsPrivate() -> Bool {
        guard let device = defaultDevice(kAudioHardwarePropertyDefaultOutputDevice) else { return false }
        let transport: UInt32 = property(device, kAudioDevicePropertyTransportType, scope: kAudioObjectPropertyScopeGlobal) ?? 0
        if transport == kAudioDeviceTransportTypeBluetooth || transport == kAudioDeviceTransportTypeBluetoothLE { return true }
        let source: UInt32 = property(device, kAudioDevicePropertyDataSource, scope: kAudioDevicePropertyScopeOutput) ?? 0
        return source == 0x6864_706E // 'hdpn': headphones in the built-in jack
    }

    /// Input channels of the default input device (0 when unknown).
    static func inputChannels() -> Int {
        guard let device = defaultDevice(kAudioHardwarePropertyDefaultInputDevice) else { return 0 }
        var address = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreamConfiguration, mScope: kAudioDevicePropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr, size > 0 else { return 0 }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { raw.deallocate() }
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, raw) == noErr else { return 0 }
        let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
        return list.reduce(0) { $0 + Int($1.mNumberChannels) }
    }

    private static func defaultDevice(_ selector: AudioObjectPropertySelector) -> AudioObjectID? {
        let id: AudioObjectID? = property(AudioObjectID(kAudioObjectSystemObject), selector, scope: kAudioObjectPropertyScopeGlobal)
        return id.flatMap { $0 == kAudioObjectUnknown ? nil : $0 }
    }

    private static func property<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, scope: AudioObjectPropertyScope) -> T? {
        var address = AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
        guard AudioObjectHasProperty(object, &address) else { return nil }
        var size = UInt32(MemoryLayout<T>.size)
        let value = UnsafeMutablePointer<T>.allocate(capacity: 1)
        defer { value.deallocate() }
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, value) == noErr else { return nil }
        return value.pointee
    }
}
