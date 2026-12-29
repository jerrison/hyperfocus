import Foundation
import Vision

enum TextRecognitionError: Error {
    case invalidImage
}

final class TextRecognitionController {
    static let shared = TextRecognitionController()

    static func base64Payload(_ dataUrl: String) -> String? {
        let trimmed = dataUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let comma = trimmed.firstIndex(of: ",") else { return nil }
        let header = trimmed[trimmed.startIndex..<comma]
        guard header.hasPrefix("data:image/"), header.contains(";base64") else { return nil }
        let payload = trimmed[trimmed.index(after: comma)...].trimmingCharacters(in: .whitespacesAndNewlines)
        return payload.isEmpty ? nil : payload
    }

    func recognize(dataUrl: String, completion: @escaping (Result<String, Error>) -> Void) {
        guard let payload = TextRecognitionController.base64Payload(dataUrl), let data = Data(base64Encoded: payload) else {
            completion(.failure(TextRecognitionError.invalidImage))
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = true
            if #available(iOS 16.0, *) {
                request.automaticallyDetectsLanguage = true
            }
            let handler = VNImageRequestHandler(data: data, options: [:])
            do {
                try handler.perform([request])
                let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
                let text = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                DispatchQueue.main.async {
                    completion(.success(text))
                }
            } catch {
                DispatchQueue.main.async {
                    completion(.failure(error))
                }
            }
        }
    }
}
