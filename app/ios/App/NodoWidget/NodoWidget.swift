import SwiftUI
import WidgetKit

/// The app and the widget share this group: the app writes the followed files, the widget keeps its last good data.
enum NodoShared {
    static let group = "group.eu.getnodo.app"
    static let followKey = "nodo.follow"
    /// Debug builds only: a chosen day for store pictures taken in the simulator. Release builds always use the real one.
    static var now: Date {
        #if DEBUG
        if let s = UserDefaults(suiteName: group)?.string(forKey: "nodo.pictureDay"), let d = NodoCalendar.date(s) { return d.addingTimeInterval(9 * 3600) }
        #endif
        return Date()
    }
    static var follow: Set<String>? {
        UserDefaults(suiteName: group)?.stringArray(forKey: followKey).map(Set.init)
    }
}

enum NodoLoader {
    static let base = URL(string: "https://gianmariasisti-afk.github.io/nodo-data/v1/")!

    static func load(keptOnly: Bool = false) async -> NodoData? {
        async let f = get("files.json", FilesDoc.self, keptOnly)
        async let c = get("committee-steps.json", CommitteeDoc.self, keptOnly)
        async let k = get("calendar.json", CalendarDoc.self, keptOnly)
        let (files, committees, calendar) = await (f, c, k)
        return files.map { NodoData(files: $0, committees: committees, calendar: calendar) }
    }
    /// The network first, then the last copy that could be read.
    private static func get<T: Decodable>(_ name: String, _ type: T.Type, _ keptOnly: Bool) async -> T? {
        let kept = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: NodoShared.group)?.appendingPathComponent("widget-" + name)
        var req = URLRequest(url: base.appendingPathComponent(name), cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 12)
        req.setValue("nodo-widget", forHTTPHeaderField: "X-Requested-With")
        if !keptOnly, let (data, res) = try? await URLSession.shared.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200,
           let doc = try? JSONDecoder().decode(type, from: data) {
            if let kept = kept { try? data.write(to: kept, options: .atomic) }
            return doc
        }
        return kept.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(type, from: $0) }
    }
}

struct NodoEntry: TimelineEntry { let date: Date; let content: WidgetContent }

struct NodoProvider: TimelineProvider {
    func placeholder(in context: Context) -> NodoEntry {
        // An example, also shown in the widget gallery to someone who has no dates on the phone yet.
        func r(_ d: String, _ n: String, _ on: Bool, _ t: String, _ w: String, _ h: String) -> WidgetRow {
            WidgetRow(date: "", tileTop: d, tileNumber: n, showsTile: true, isToday: on, title: t, detail: w, time: h, fileId: nil)
        }
        return NodoEntry(date: Date(), content: WidgetContent(title: "This week", note: "", rows: [
            r("Mon", "11", true, "Grids Package", "Plenary vote", ""), r("Wed", "13", false, "ETS review and ETS2", "Coreper I", ""),
            r("Thu", "14", false, "Savings and Investments Union", "ECON vote", "10:15")]))
    }
    func getSnapshot(in context: Context, completion: @escaping (NodoEntry) -> Void) {
        Task {
            // The widget gallery does not wait for the network: the dates already on the phone, else the example.
            let data = await NodoLoader.load(keptOnly: context.isPreview), now = NodoShared.now, follow = NodoShared.follow
            if context.isPreview, data == nil || follow?.isEmpty ?? true { return completion(placeholder(in: context)) }
            completion(NodoEntry(date: now, content: WidgetBuilder.content(data, follow: follow, now: now)))
        }
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<NodoEntry>) -> Void) {
        Task {
            let data = await NodoLoader.load(), follow = NodoShared.follow, now = NodoShared.now
            // One entry now and one at each of the next two midnights in Brussels, so "today" is right even offline.
            let midnight = NodoCalendar.cal.startOfDay(for: now)
            let dates = [now] + (1...2).map { NodoCalendar.add($0, to: midnight) }
            let entries = dates.map { NodoEntry(date: $0 == now ? Date() : $0, content: WidgetBuilder.content(data, follow: follow, now: $0)) }
            completion(Timeline(entries: entries, policy: .after(Date().addingTimeInterval(data == nil ? 30 * 60 : 6 * 3600))))
        }
    }
}

struct NodoWidgetEntryView: View {
    let entry: NodoEntry
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View {
        let v = NodoMediumView(content: entry.content, scheme: scheme, flat: mode != .fullColor)
            .widgetURL(NodoLink.url(nil))
        if #available(iOS 17.0, *) {
            v.containerBackground(NodoPalette.of(scheme).ground, for: .widget)
        } else {
            v.background(NodoPalette.of(scheme).ground)
        }
    }
}

@main
struct NodoWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NodoWeek", provider: NodoProvider()) { NodoWidgetEntryView(entry: $0) }
            .configurationDisplayName("Your files this week")
            .description("The next steps on the files you follow.")
            .supportedFamilies([.systemMedium])
            .contentMarginsDisabled()
    }
}
