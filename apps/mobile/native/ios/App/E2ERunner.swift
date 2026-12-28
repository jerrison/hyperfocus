import Foundation
import UIKit
import WebKit
import SuperfocusKit

final class E2ERunner: NSObject, WKScriptMessageHandler {
    private weak var webView: WKWebView?
    private let e2eDir: URL
    private var started = false

    init(webView: WKWebView) {
        self.webView = webView
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        self.e2eDir = documents.appendingPathComponent("e2e", isDirectory: true)
        super.init()
        try? FileManager.default.createDirectory(at: e2eDir, withIntermediateDirectories: true)
    }

    func start() {
        guard !started, let webView else { return }
        started = true
        try? FileManager.default.removeItem(at: e2eDir)
        try? FileManager.default.createDirectory(at: e2eDir, withIntermediateDirectories: true)
        webView.configuration.userContentController.add(self, name: "superfocusE2E")
        waitForAppReady(webView: webView, attempts: 0)
    }

    private func waitForAppReady(webView: WKWebView, attempts: Int) {
        if attempts > 120 {
            writeResult(["passed": 0, "failed": 1, "errors": ["Timed out waiting for the web app to load"], "logs": []])
            return
        }
        webView.evaluateJavaScript("document.querySelector('[data-testid=\"mobile-app\"]') ? 'ready' : ''") { [weak self] result, _ in
            if let value = result as? String, value == "ready" {
                self?.injectScripts(webView: webView)
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    self?.waitForAppReady(webView: webView, attempts: attempts + 1)
                }
            }
        }
    }

    private func injectScripts(webView: WKWebView) {
        guard let helperURL = Bundle.main.url(forResource: "e2e-helper", withExtension: "js"),
              let helper = try? String(contentsOf: helperURL, encoding: .utf8),
              let scriptURL = Bundle.main.url(forResource: "e2e-script", withExtension: "js"),
              let script = try? String(contentsOf: scriptURL, encoding: .utf8) else {
            writeResult(["passed": 0, "failed": 1, "errors": ["Missing e2e scripts in the app bundle"], "logs": []])
            return
        }
        webView.evaluateJavaScript(helper) { _, error in
            if let error {
                self.writeResult(["passed": 0, "failed": 1, "errors": ["Helper injection failed: \(error.localizedDescription)"], "logs": []])
                return
            }
            webView.evaluateJavaScript("(function(){\n\(script)\n})();") { _, error in
                if let error {
                    self.writeResult(["passed": 0, "failed": 1, "errors": ["Script injection failed: \(error.localizedDescription)"], "logs": []])
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "superfocusE2E", let body = message.body as? [String: Any] else { return }
        let type = body["type"] as? String ?? ""
        let id = body["id"] as? String ?? ""
        switch type {
        case "log":
            let text = body["message"] as? String ?? ""
            appendLog(text)
            resolve(id, ["ok": true])
        case "screenshot":
            let name = body["name"] as? String ?? "screenshot"
            takeScreenshot(name: name, id: id)
        case "hostScreenshot":
            let name = body["name"] as? String ?? "screenshot"
            requestHost(kind: "host", payload: ["name": name], ackPrefix: "host-ack-", id: id)
        case "hostOpenUrl":
            let url = body["url"] as? String ?? ""
            requestHost(kind: "openurl", payload: ["url": url], ackPrefix: "openurl-ack-", id: id)
        case "hostAppearance":
            let dark = body["dark"] as? Bool ?? false
            requestHost(kind: "appearance", payload: ["dark": dark], ackPrefix: "appearance-ack-", id: id)
        case "hostShare":
            let text = body["text"] as? String
            let image = body["image"] as? String
            SuperfocusStore.shared.setPendingIntent(PendingIntent(action: "share", text: text, image: image))
            SuperfocusNativePlugin.dispatchIntent()
            resolve(id, ["ok": true])
        case "done":
            let payload: [String: Any] = [
                "passed": body["passed"] as? Int ?? 0,
                "failed": body["failed"] as? Int ?? 0,
                "errors": body["errors"] as? [String] ?? [],
                "logs": body["logs"] as? [String] ?? [],
            ]
            writeResult(payload)
            resolve(id, ["ok": true])
        default:
            reject(id, "Unknown E2E message: \(type)")
        }
    }

    private func takeScreenshot(name: String, id: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let webView = self.webView else { return }
            webView.takeSnapshot(with: nil) { image, error in
                if let image, let data = image.pngData() {
                    let url = self.e2eDir.appendingPathComponent("\(name).png")
                    try? data.write(to: url)
                    self.resolve(id, ["ok": true])
                } else {
                    self.reject(id, error?.localizedDescription ?? "Could not capture screenshot")
                }
            }
        }
    }

    private func requestHost(kind: String, payload: [String: Any], ackPrefix: String, id: String) {
        var request = payload
        request["id"] = id
        let requestURL = e2eDir.appendingPathComponent("\(kind)-request.json")
        let ackURL = e2eDir.appendingPathComponent("\(ackPrefix)\(id)")
        try? FileManager.default.removeItem(at: ackURL)
        if let data = try? JSONSerialization.data(withJSONObject: request) {
            try? data.write(to: requestURL)
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let deadline = Date().addingTimeInterval(30)
            while Date() < deadline {
                if FileManager.default.fileExists(atPath: ackURL.path) {
                    try? FileManager.default.removeItem(at: requestURL)
                    self?.resolve(id, ["ok": true])
                    return
                }
                Thread.sleep(forTimeInterval: 0.15)
            }
            self?.reject(id, "Host did not acknowledge \(kind) request")
        }
    }

    private func resolve(_ id: String, _ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        let idJSON = Self.jsonString(id)
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__sfE2E && window.__sfE2E._resolve(\(idJSON), \(json));", completionHandler: nil)
        }
    }

    private func reject(_ id: String, _ message: String) {
        let idJSON = Self.jsonString(id)
        let messageJSON = Self.jsonString(message)
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__sfE2E && window.__sfE2E._reject(\(idJSON), \(messageJSON));", completionHandler: nil)
        }
    }

    private static func jsonString(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value]),
              let array = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(array.dropFirst().dropLast())
    }

    private func appendLog(_ text: String) {
        let url = e2eDir.appendingPathComponent("log.txt")
        let line = "\(text)\n"
        if let data = line.data(using: .utf8) {
            if FileManager.default.fileExists(atPath: url.path), let handle = try? FileHandle(forWritingTo: url) {
                handle.seekToEndOfFile()
                handle.write(data)
                try? handle.close()
            } else {
                try? data.write(to: url)
            }
        }
    }

    private func writeResult(_ payload: [String: Any]) {
        let url = e2eDir.appendingPathComponent("result.json")
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted]) {
            try? data.write(to: url)
        }
    }
}
