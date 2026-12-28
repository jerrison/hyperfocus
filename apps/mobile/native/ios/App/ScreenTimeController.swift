import Foundation
import UIKit
import SuperfocusKit

#if canImport(FamilyControls) && os(iOS)
import FamilyControls
import ManagedSettings
import SwiftUI

final class ScreenTimeController {
    static let shared = ScreenTimeController()
    private let selectionKey = "familyActivitySelection"
    private let store = SuperfocusStore.shared

    var isAvailable: Bool {
        Entitlements.has("com.apple.developer.family-controls")
    }

    var isAuthorized: Bool {
        AuthorizationCenter.shared.authorizationStatus == .approved
    }

    func status() -> (available: Bool, authorized: Bool) {
        (isAvailable, isAuthorized)
    }

    func requestAuthorization(completion: @escaping () -> Void) {
        guard isAvailable else {
            DispatchQueue.main.async { completion() }
            return
        }
        AuthorizationCenter.shared.requestAuthorization(for: .individual) { _ in
            DispatchQueue.main.async { completion() }
        }
    }

    private func loadSelection() -> FamilyActivitySelection {
        guard let data = store.defaults.data(forKey: selectionKey),
              let selection = try? JSONDecoder().decode(FamilyActivitySelection.self, from: data) else {
            return FamilyActivitySelection()
        }
        return selection
    }

    private func saveSelection(_ selection: FamilyActivitySelection) {
        if let data = try? JSONEncoder().encode(selection) {
            store.defaults.set(data, forKey: selectionKey)
        }
    }

    func selectionCounts() -> BlockingSelectionCounts {
        let selection = loadSelection()
        return BlockingSelectionCounts(
            apps: selection.applicationTokens.count,
            categories: selection.categoryTokens.count,
            webDomains: selection.webDomainTokens.count,
            available: isAvailable,
            authorized: isAuthorized
        )
    }

    func clearSelection() -> BlockingSelectionCounts {
        store.defaults.removeObject(forKey: selectionKey)
        applyShields()
        return selectionCounts()
    }

    func presentPicker(from presenter: UIViewController, completion: @escaping (BlockingSelectionCounts) -> Void) {
        guard isAvailable else {
            completion(selectionCounts())
            return
        }
        var selection = loadSelection()
        let binding = Binding<FamilyActivitySelection>(
            get: { selection },
            set: { selection = $0 }
        )
        let wrapper = PickerWrapper(selection: binding) { [weak self] in
            guard let self else { return }
            self.saveSelection(selection)
            self.applyShields()
            completion(self.selectionCounts())
        }
        let controller = UIHostingController(rootView: wrapper)
        controller.modalPresentationStyle = .formSheet
        presenter.present(controller, animated: true)
    }

    func applyShields() {
        guard isAvailable else { return }
        let config = store.blockingConfig() ?? BlockingConfig()
        let settings = ManagedSettingsStore()
        guard BlockingPolicy.shouldShield(config) else {
            settings.shield.applications = nil
            settings.shield.applicationCategories = nil
            settings.shield.webDomains = nil
            return
        }
        let selection = loadSelection()
        if BlockingPolicy.mode(config) == "allow" {
            settings.shield.applications = nil
            settings.shield.webDomains = nil
            if selection.applicationTokens.isEmpty {
                settings.shield.applicationCategories = nil
            } else {
                settings.shield.applicationCategories = .all(except: selection.applicationTokens)
            }
        } else {
            settings.shield.applications = selection.applicationTokens.isEmpty ? nil : selection.applicationTokens
            settings.shield.applicationCategories = selection.categoryTokens.isEmpty ? nil : .specific(selection.categoryTokens)
            settings.shield.webDomains = selection.webDomainTokens.isEmpty ? nil : selection.webDomainTokens
        }
    }
}

private struct PickerWrapper: View {
    @Binding var selection: FamilyActivitySelection
    var onFinish: () -> Void

    var body: some View {
        FamilyActivityPicker(selection: $selection)
            .onDisappear { onFinish() }
    }
}
#else
final class ScreenTimeController {
    static let shared = ScreenTimeController()
    func status() -> (available: Bool, authorized: Bool) { (false, false) }
    func requestAuthorization(completion: @escaping () -> Void) { DispatchQueue.main.async { completion() } }
    func selectionCounts() -> BlockingSelectionCounts { BlockingSelectionCounts() }
    func clearSelection() -> BlockingSelectionCounts { BlockingSelectionCounts() }
    func presentPicker(from presenter: UIViewController, completion: @escaping (BlockingSelectionCounts) -> Void) {
        completion(BlockingSelectionCounts())
    }
    func applyShields() {}
}
#endif
