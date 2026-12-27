import SwiftUI

// The medium widget, from the approved design (canvas "nodo iPhone widget"). Dossier colours, Outfit and Figtree.

struct NodoPalette {
    let ground, ink, muted, tile: Color
    static let lime = Color(red: 217 / 255, green: 242 / 255, blue: 102 / 255)
    static let onLime = Color(red: 17 / 255, green: 19 / 255, blue: 18 / 255)
    static func of(_ s: ColorScheme) -> NodoPalette {
        s == .dark
            ? NodoPalette(ground: hex(0x111312), ink: hex(0xf4f6f2), muted: hex(0xa3aaa4), tile: hex(0x414a43))
            : NodoPalette(ground: hex(0xffffff), ink: hex(0x111312), muted: hex(0x5c635e), tile: hex(0xe3e7e1))
    }
    private static func hex(_ v: UInt32) -> Color {
        Color(red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255)
    }
}

enum NodoFont {
    static func display(_ size: CGFloat) -> Font { .custom("Outfit-Medium", fixedSize: size) }
    static func text(_ size: CGFloat, _ weight: String = "Regular") -> Font { .custom("Figtree-" + weight, fixedSize: size) }
}

struct NodoMediumView: View {
    let content: WidgetContent
    let scheme: ColorScheme
    /// True when iOS draws widgets in one tint: no fills, so text on a tile stays readable.
    var flat = false
    /// Off only in checks/: the Mac's picture renderer cannot draw links.
    var links = true
    var body: some View {
        let p = NodoPalette.of(scheme)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                Text(content.title).font(NodoFont.display(15)).foregroundColor(p.ink)
                Spacer(minLength: 8)
                Text(content.note).font(NodoFont.text(11, "Medium")).foregroundColor(p.muted)
            }
            .lineLimit(1)
            if content.rows.isEmpty {
                Spacer(minLength: 0)
                Text(content.message.isEmpty ? content.note : content.message)
                    .font(NodoFont.display(20)).foregroundColor(p.ink).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            } else {
                // One or two rows are drawn larger, so a thin week still fills the widget.
                let big = content.rows.count < 3
                Spacer(minLength: 4)
                VStack(spacing: big ? 6 : 2) {
                    ForEach(Array(content.rows.enumerated()), id: \.offset) { _, r in
                        if links {
                            Link(destination: NodoLink.url(r.fileId)) { NodoRow(row: r, p: p, flat: flat, big: big) }
                        } else { NodoRow(row: r, p: p, flat: flat, big: big) }
                    }
                }
                if content.rows.count == 1 { Spacer(minLength: 0) }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

enum NodoLink {
    /// Read by app/native/native.js: a file opens its page, anything else the calendar.
    static func url(_ fileId: String?) -> URL {
        let id = fileId?.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
        return URL(string: id.map { "eu.getnodo.app://file/" + $0 } ?? "eu.getnodo.app://calendar") ?? URL(string: "eu.getnodo.app://calendar")!
    }
}

private struct NodoRow: View {
    let row: WidgetRow
    let p: NodoPalette
    let flat: Bool
    let big: Bool
    var body: some View {
        HStack(spacing: big ? 12 : 10) {
            tile.frame(width: big ? 42 : 34, height: big ? 40 : 30)
            VStack(alignment: .leading, spacing: 0) {
                Text(row.title).font(NodoFont.text(big ? 15 : 13, "SemiBold")).foregroundColor(p.ink)
                Text(row.detail).font(NodoFont.text(big ? 13 : 12)).foregroundColor(p.muted)
            }
            .lineLimit(1)
            Spacer(minLength: 0)
            if !row.time.isEmpty {
                Text(row.time).font(NodoFont.text(big ? 13 : 12, "Medium")).monospacedDigit().foregroundColor(p.ink).fixedSize()
            }
        }
        .frame(height: big ? 46 : 34)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([row.isToday ? "Today" : row.tileTop + " " + row.tileNumber, row.time, row.title, row.detail]
            .filter { !$0.isEmpty }.joined(separator: ", "))
    }
    @ViewBuilder private var tile: some View {
        if row.showsTile {
            let on = row.isToday && !flat
            VStack(spacing: -3) {
                Text(row.tileTop).font(NodoFont.text(big ? 11 : 10, "SemiBold"))
                Text(row.tileNumber).font(NodoFont.display(big ? 18 : 14))
            }
            .foregroundColor(on ? NodoPalette.onLime : p.ink)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(RoundedRectangle(cornerRadius: big ? 11 : 9, style: .continuous)
                .fill(flat ? p.ink.opacity(row.isToday ? 0.3 : 0.12) : on ? NodoPalette.lime : p.tile))
        } else { Color.clear }
    }
}
