import SwiftUI
import UIKit

/// A short line at the bottom of a page that goes by itself ("Saved.", "Blocked."). An
/// error stays a little longer.
private struct ToastModifier: ViewModifier {
    let text: String?
    let problem: Bool
    let clear: () -> Void

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if let text {
                    Text(text)
                        .brandText(.slotTitle)
                        .foregroundStyle(problem ? Brand.danger : Brand.ink)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                        .paperSurface(radius: 16, fill: Brand.paper, border: problem ? Brand.danger.opacity(0.5) : Brand.line2)
                        .cardShadow()
                        .padding(.horizontal, 16)
                        .padding(.bottom, 16)
                        .transition(.opacity)
                        .accessibilityAddTraits(.updatesFrequently)
                        .task(id: text) {
                            UIAccessibility.post(notification: .announcement, argument: text)
                            try? await Task.sleep(for: .seconds(problem ? 5 : 2.5))
                            if !Task.isCancelled { clear() }
                        }
                }
            }
            .animation(.easeOut(duration: 0.2), value: text)
    }
}

extension View {
    /// Shows `text` at the bottom until it clears itself through `clear`.
    func toast(_ text: String?, problem: Bool = false, clear: @escaping () -> Void) -> some View {
        modifier(ToastModifier(text: text, problem: problem, clear: clear))
    }
}
