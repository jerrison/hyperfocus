import Foundation
import AVFoundation
import Speech

final class SpeechController {
    static let shared = SpeechController()
    private let audioEngine = AVAudioEngine()
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var recognitionTask: SFSpeechRecognitionTask?
    private var onPartial: ((String) -> Void)?
    private var onFinal: ((String) -> Void)?
    private var onError: ((String) -> Void)?
    private var onEnd: (() -> Void)?
    private var finished = false
    private var tapInstalled = false
    private var generation = 0

    static func requestPermissions(completion: @escaping () -> Void) {
        let group = DispatchGroup()
        group.enter()
        if #available(iOS 17.0, *) {
            AVAudioApplication.requestRecordPermission { _ in group.leave() }
        } else {
            AVAudioSession.sharedInstance().requestRecordPermission { _ in group.leave() }
        }
        group.enter()
        SFSpeechRecognizer.requestAuthorization { _ in group.leave() }
        group.notify(queue: .main) { completion() }
    }

    static func locale(for language: String) -> Locale {
        if language.isEmpty || language == "auto" {
            return Locale.current
        }
        return Locale(identifier: language)
    }

    func isAvailable(language: String = "auto") -> Bool {
        SFSpeechRecognizer(locale: SpeechController.locale(for: language))?.isAvailable ?? false
    }

    func start(
        language: String,
        onPartial: @escaping (String) -> Void,
        onFinal: @escaping (String) -> Void,
        onError: @escaping (String) -> Void,
        onEnd: @escaping () -> Void
    ) {
        stop()
        generation += 1
        let current = generation
        self.onPartial = onPartial
        self.onFinal = onFinal
        self.onError = onError
        self.onEnd = onEnd
        finished = false
        guard SFSpeechRecognizer.authorizationStatus() == .authorized else {
            fail("Speech recognition permission is needed for voice input.")
            return
        }
        let recognizer = SFSpeechRecognizer(locale: SpeechController.locale(for: language))
        guard let recognizer, recognizer.isAvailable else {
            fail("Speech recognition is not available for this language.")
            return
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }
        recognitionRequest = request
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let inputNode = audioEngine.inputNode
            let format = inputNode.outputFormat(forBus: 0)
            if tapInstalled {
                inputNode.removeTap(onBus: 0)
                tapInstalled = false
            }
            inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
                self?.recognitionRequest?.append(buffer)
            }
            tapInstalled = true
            audioEngine.prepare()
            try audioEngine.start()
        } catch {
            fail("Speech recognition could not start.")
            return
        }
        recognitionTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self, current == self.generation, !self.finished else { return }
            if let result {
                let text = result.bestTranscription.formattedString
                if result.isFinal {
                    self.finish(text: text)
                } else {
                    self.onPartial?(text)
                }
            }
            if error != nil, !self.finished {
                self.fail("I didn't catch that. Try again.")
            }
        }
    }

    func stop() {
        generation += 1
        finished = true
        if audioEngine.isRunning {
            audioEngine.stop()
        }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        recognitionRequest?.endAudio()
        recognitionTask?.cancel()
        recognitionRequest = nil
        recognitionTask = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func finish(text: String) {
        guard !finished else { return }
        finished = true
        stop()
        if !text.isEmpty { onFinal?(text) }
        onEnd?()
    }

    private func fail(_ message: String) {
        guard !finished else { return }
        finished = true
        stop()
        onError?(message)
        onEnd?()
    }
}
