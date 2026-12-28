import SwiftUI
import WebKit
import Capacitor
import SuperfocusKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> SuperfocusBridgeViewController {
        SuperfocusBridgeViewController()
    }

    public func updateUIViewController(_ vc: SuperfocusBridgeViewController, context: Context) {}
}

public class SuperfocusBridgeViewController: CAPBridgeViewController {
    private var contentSizeObserver: NSObjectProtocol?
    private var foregroundObserver: NSObjectProtocol?
    private var appearObserver: NSObjectProtocol?

    public override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(SuperfocusNativePlugin())
    }

    public override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let percent = SuperfocusBridgeViewController.textScalePercent(for: UIApplication.shared.preferredContentSizeCategory)
        let source = "document.documentElement.style.webkitTextSizeAdjust='\(percent)%';"
        configuration.userContentController.addUserScript(
            WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        return super.webView(with: frame, configuration: configuration)
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        if let webView {
            webView.allowsBackForwardNavigationGestures = false
            webView.scrollView.contentInsetAdjustmentBehavior = .never
        }
        let pan = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(handleEdgePan(_:)))
        pan.edges = .left
        view.addGestureRecognizer(pan)
        contentSizeObserver = NotificationCenter.default.addObserver(
            forName: UIContentSizeCategory.didChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.applyDynamicType()
        }
        foregroundObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.applyDynamicType()
        }
        appearObserver = NotificationCenter.default.addObserver(
            forName: .capacitorViewDidAppear,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.applyDynamicType()
        }
        applyDynamicType()
    }

    deinit {
        if let contentSizeObserver { NotificationCenter.default.removeObserver(contentSizeObserver) }
        if let foregroundObserver { NotificationCenter.default.removeObserver(foregroundObserver) }
        if let appearObserver { NotificationCenter.default.removeObserver(appearObserver) }
    }

    @objc private func handleEdgePan(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard gesture.state == .ended else { return }
        let translation = gesture.translation(in: view)
        if translation.x > 60 {
            SuperfocusNativePlugin.dispatchBack()
        }
    }

    public func applyDynamicType() {
        guard let webView else { return }
        let percent = SuperfocusBridgeViewController.textScalePercent(for: UIApplication.shared.preferredContentSizeCategory)
        let js = "document.documentElement.style.webkitTextSizeAdjust='\(percent)%';"
        DispatchQueue.main.async {
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    public static func textScalePercent(for category: UIContentSizeCategory) -> Int {
        switch category {
        case .extraSmall: return 82
        case .small: return 88
        case .medium: return 94
        case .large: return 100
        case .extraLarge: return 112
        case .extraExtraLarge: return 124
        case .extraExtraExtraLarge: return 135
        case .accessibilityMedium: return 150
        case .accessibilityLarge: return 165
        case .accessibilityExtraLarge: return 180
        case .accessibilityExtraExtraLarge: return 195
        case .accessibilityExtraExtraExtraLarge: return 200
        default: return 100
        }
    }
}
