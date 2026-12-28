import SwiftUI
import UIKit
import UniformTypeIdentifiers
import SuperfocusKit

final class ShareModel: ObservableObject {
    @Published var text: String = ""
    @Published var imageDataUrl: String?
    @Published var preview: UIImage?
    @Published var loading = true
    @Published var saved = false
}

private final class ShareCollector {
    private let lock = NSLock()
    private var texts: [String] = []
    private var imageDataUrl: String?
    private var preview: UIImage?

    func addText(_ value: String) {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        lock.lock()
        texts.append(trimmed)
        lock.unlock()
    }

    func addImage(dataUrl: String, preview: UIImage) {
        lock.lock()
        if imageDataUrl == nil {
            imageDataUrl = dataUrl
            self.preview = preview
        }
        lock.unlock()
    }

    func result() -> (text: String, imageDataUrl: String?, preview: UIImage?) {
        lock.lock()
        defer { lock.unlock() }
        return (texts.joined(separator: "\n"), imageDataUrl, preview)
    }
}

final class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        let root = ShareView(
            model: model,
            onSave: { [weak self] in self?.save() },
            onCancel: { [weak self] in self?.cancel() }
        )
        let host = UIHostingController(rootView: root)
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        load()
    }

    private func load() {
        guard let items = extensionContext?.inputItems as? [NSExtensionItem] else {
            model.loading = false
            return
        }
        let providers = items.flatMap { $0.attachments ?? [] }
        let collector = ShareCollector()
        let group = DispatchGroup()
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                group.enter()
                provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    defer { group.leave() }
                    guard let data, let image = UIImage(data: data),
                          let encoded = ShareViewController.encode(image: image) else { return }
                    collector.addImage(dataUrl: encoded.dataUrl, preview: encoded.preview)
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
                    defer { group.leave() }
                    if let string = item as? String {
                        collector.addText(string)
                    } else if let data = item as? Data, let string = String(data: data, encoding: .utf8) {
                        collector.addText(string)
                    } else if let attributed = item as? NSAttributedString {
                        collector.addText(attributed.string)
                    }
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                group.enter()
                provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
                    defer { group.leave() }
                    if let url = item as? URL {
                        collector.addText(url.absoluteString)
                    }
                }
            }
        }
        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            let result = collector.result()
            self.model.text = result.text
            self.model.imageDataUrl = result.imageDataUrl
            self.model.preview = result.preview
            self.model.loading = false
        }
    }

    static func encode(image: UIImage) -> (dataUrl: String, preview: UIImage)? {
        let maxDimension: CGFloat = 1280
        let longest = max(image.size.width, image.size.height)
        guard longest > 0 else { return nil }
        let scale = min(1, maxDimension / longest)
        let target = CGSize(width: max(1, image.size.width * scale), height: max(1, image.size.height * scale))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
        guard var data = resized.jpegData(compressionQuality: 0.8) else { return nil }
        if data.count > 1_000_000, let smaller = resized.jpegData(compressionQuality: 0.55) {
            data = smaller
        }
        let dataUrl = "data:image/jpeg;base64,\(data.base64EncodedString())"
        guard dataUrl.count <= 1_500_000 else { return nil }
        return (dataUrl, resized)
    }

    private func save() {
        let text = model.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let intent = PendingIntent(action: "share", text: text.isEmpty ? nil : text, image: model.imageDataUrl)
        SuperfocusStore.shared.setPendingIntent(intent)
        model.saved = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        }
    }

    private func cancel() {
        let error = NSError(domain: "me.superfocus.clone.share", code: NSUserCancelledError)
        extensionContext?.cancelRequest(withError: error)
    }
}

struct ShareView: View {
    @ObservedObject var model: ShareModel
    let onSave: () -> Void
    let onCancel: () -> Void

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                if model.saved {
                    Spacer()
                    VStack(spacing: 10) {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.largeTitle)
                            .foregroundStyle(.green)
                        Text("Saved to Brain dump")
                            .font(.headline)
                        Text("Open Superfocus to turn it into tasks.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    Spacer()
                } else if model.loading {
                    Spacer()
                    ProgressView("Reading shared item…")
                        .frame(maxWidth: .infinity)
                    Spacer()
                } else {
                    if let preview = model.preview {
                        Image(uiImage: preview)
                            .resizable()
                            .scaledToFit()
                            .frame(maxHeight: 180)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    if !model.text.isEmpty {
                        ScrollView {
                            Text(model.text)
                                .font(.body)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .frame(maxHeight: 160)
                    }
                    if model.preview == nil && model.text.isEmpty {
                        Text("Nothing to share yet.")
                            .font(.body)
                            .foregroundStyle(.secondary)
                    }
                    Text("Saves to Brain dump. Open Superfocus to turn it into tasks.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button(action: onSave) {
                        Text("Save to Brain dump")
                            .font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 48)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(model.text.isEmpty && model.imageDataUrl == nil)
                    Button("Cancel", action: onCancel)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            }
            .padding(20)
            .navigationTitle("Superfocus")
            .navigationBarTitleDisplayMode(.inline)
        }
    }
}
