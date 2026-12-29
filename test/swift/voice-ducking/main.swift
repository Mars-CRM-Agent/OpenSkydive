// Verify SpeechInput.echoCancelled sets voiceProcessingOtherAudioDuckingConfiguration to .min
// with advanced ducking disabled when enabling voice processing (issue #385).
//   swiftc -o <tmp>/voice-ducking app/Sources/OpenSkydive/SpeechInput+Audio.swift test/swift/voice-ducking/main.swift
import AVFoundation
import Foundation

final class SpeechInput {
    var startedAt: Date?
    static func note(_ message: String) {}
}

let engine = AVAudioEngine()
let input = SpeechInput.echoCancelled(engine, true)
guard input.isVoiceProcessingEnabled else {
    print("skip")
    exit(0)
}

let config = input.voiceProcessingOtherAudioDuckingConfiguration
guard !config.enableAdvancedDucking.boolValue else {
    fputs("expected enableAdvancedDucking == false, got true\n", stderr)
    exit(1)
}
guard config.duckingLevel == .min else {
    fputs("expected duckingLevel == .min (\(AVAudioVoiceProcessingOtherAudioDuckingConfiguration.Level.min.rawValue)), got \(config.duckingLevel.rawValue)\n", stderr)
    exit(1)
}

let disabled = SpeechInput.echoCancelled(engine, false)
guard !disabled.isVoiceProcessingEnabled else {
    fputs("expected isVoiceProcessingEnabled == false after disabling\n", stderr)
    exit(1)
}

print("ok")
