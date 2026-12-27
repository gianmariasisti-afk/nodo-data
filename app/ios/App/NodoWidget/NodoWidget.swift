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

    static func load() async -> NodoData? {
        async let f = get("files.json", FilesDoc.self)
        async let c = get("committee-steps.json", CommitteeDoc.self)
        async let k = get("calendar.json", CalendarDoc.self)
        let (files, committees, calendar) = await (f, c, k)
        return files.map { NodoData(files: $0, committees: committees, calendar: calendar) }
    }
    /// The network first, then the last copy that could be read.
    private static func get<T: Decodable>(_ name: String, _ type: T.Type) async -> T? {
        let kept = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: NodoShared.group)?.appendingPathComponent("widget-" + name)
        var req = URLRequest(url: base.appendingPathComponent(name), cachePolicy: .reloadRevalidatingCacheData, timeoutInterval: 12)
        req.setValue("nodo-widget", forHTTPHeaderField: "X-Requested-With")
        if let (data, res) = try? await URLSession.shared.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200,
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
        let r = WidgetRow(date: "", tileTop: "Mon", tileNumber: "11", showsTile: true, isToday: false, title: "File name", detail: "Committee or Council step", time: "", fileId: nil)
        return NodoEntry(date: Date(), content: WidgetContent(title: "This week", note: "", rows: [r, r, r]))
    }
    func getSnapshot(in context: Context, completion: @escaping (NodoEntry) -> Void) {
        Task {
            let data = await NodoLoader.load(), now = NodoShared.now
            var follow = NodoShared.follow
            // In the widget gallery, someone who follows nothing yet sees nodo's own files.
            if context.isPreview, follow?.isEmpty ?? true, let all = data?.files.files.items { follow = Set(all.map { $0.id }) }
            if context.isPreview, data == nil { return completion(placeholder(in: context)) }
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
