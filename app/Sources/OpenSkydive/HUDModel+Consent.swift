// A payment the service holds until the user answers (docs/payment-consent.md, ConsentClient.swift). The bar shows the
// question, speaks it in the online voice when voice feedback is on, and passes the answer on: a click, or the user's
// own words after the question has been played. Agreeing lets that one step through. Decline, Stop, Esc, closing the
// bar or 60 s without an answer do not pay, and the service ends the task with an explanation.
import Foundation

extension HUDModel {
    var consents: ConsentClient { ConsentClient(base: supervisor.baseURL) }

    func followConsents() {
        let stream = consents.events()
        Task { [weak self] in
            for await event in stream { self?.consentEvent(event) }
        }
    }

    private func consentEvent(_ event: ConsentEvent) {
        switch event {
        case .asked(let held):
            guard consent?.id != held.id else { return }
            expanded = false // an open menu would hang under capsules that are gone
            consent = held
            onConsent?(nil)
            Task { await ask(held) }
        case .askedHighRisk:
            break
        case .step(let id, let step):
            guard consent?.id == id else { return }
            consent?.step = step
            voice.speechBegan = nil // only what is said from now on can be the amount
        case .closed(let id, let allowed):
            guard let held = consent, id.isEmpty || held.id == id else { return }
            endConsent(allowed: allowed)
        case .note(let id, let note):
            guard note == "buttons", consent?.id == id else { return }
            consent?.buttonsOnly = true
            if let step = consent?.step { consent?.step = AmountStep(amount: step.amount, voice: false, until: step.until, retry: step.retry) }
        }
    }

    /// Speaks the question, then opens the answer. Without a voice nothing is said and nothing else changes.
    private func ask(_ held: PaymentConsent) async {
        let speech = SpeechOutput.shared, key = "consent:\(held.id)"
        speech.stop("payment question")
        var spoke = false
        if settings.speakReplies, let line = await consents.speech(held.id), consent?.id == held.id, settings.speakReplies {
            speech.words(held.text, key: key)
            speech.play(line.pcm, rate: line.rate, key: key)
            spoke = speech.isSpeaking
            while speech.isSpeaking, consent?.id == held.id { try? await Task.sleep(for: .milliseconds(80)) }
        }
        guard consent?.id == held.id else { return }
        voice.speechBegan = nil // what is being said now began during the question
        await consents.asked(held.id)
        speech.note("consent open for an answer (spoken \(spoke))")
        // The bar listens for the answer when voice feedback is on, unless the user turned listening off (ListenDefaults).
        if spoke, !isListening, settings.listenForAnswer, SpeechInput.hasAudioInput, consent?.id == held.id {
            voice.openedForConsent = true
            startVoice(continuous: true)
        }
    }

    /// The Agree and Decline capsules.
    func answerConsent(_ allow: Bool) { answerConsent(allow, reason: nil) }

    /// Stop, Esc ("stopped") or closing the bar ("closed"): no payment. False when no question is open.
    @discardableResult
    func refuseConsent(_ reason: String) -> Bool {
        guard consent != nil else { return false }
        answerConsent(false, reason: reason)
        return true
    }

    private func answerConsent(_ allow: Bool, reason: String?) {
        guard let held = consent else { return }
        if held.id != "preview" { let client = consents; Task { await client.answer(held.id, allow: allow, reason: reason) } }
        endConsent(allowed: allow)
    }

    private func endConsent(allowed: Bool) {
        consent = nil
        SpeechOutput.shared.stop("payment answered")
        if voice.openedForConsent { voice.openedForConsent = false; endVoice(send: false) }
        text = ""
        onConsent?(allowed)
    }

    /// Every take while the question is open belongs to it: the service hears whether it is a plain yes or no, and
    /// nothing said here ever reaches the task as a correction. True when a question took it.
    func consentHeard(_ heard: String) -> Bool {
        guard let held = consent else { return false }
        // A push-to-talk take began with the key; in voice mode, with the first words the recognizer showed.
        let began = voice.continuous ? voice.speechBegan : voice.takeStarted
        let ago = began.map { Date().timeIntervalSince($0) }
        voice.speechBegan = nil
        SpeechOutput.shared.note("consent take heard \(heard)")
        let sounds = voice.sounds.ago(), wordsAgo = voice.continuous ? ago : nil
        Task { await consents.heard(held.id, heard, startedAgo: ago, wordsAgo: wordsAgo, sounds: sounds) }
        return true
    }
}
