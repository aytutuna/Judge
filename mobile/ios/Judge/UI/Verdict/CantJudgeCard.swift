import SwiftUI

/// What replaces a verdict the judges could not give. The support card
/// shows for every age and opens a helpline finder.
struct CantJudgeCard: View {
    let reason: CantJudge
    let lang: AppLang

    @Environment(\.openURL) private var openURL

    var body: some View {
        var style = TypeStyle.ruling
        style.size = 24
        return VStack(alignment: .leading, spacing: 12) {
            Text(reason.headline(lang))
                .brandText(style)
                .foregroundStyle(Brand.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            Text(reason.body(lang))
                .brandText(.body)
                .foregroundStyle(Brand.ink2)
                .fixedSize(horizontal: false, vertical: true)
            if let action = reason.action(lang) {
                Button(action) { openURL(CantJudge.helplineURL) }
                    .buttonStyle(PrimaryButtonStyle())
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .paperSurface(radius: Radius.card)
        .cardShadow()
    }
}
