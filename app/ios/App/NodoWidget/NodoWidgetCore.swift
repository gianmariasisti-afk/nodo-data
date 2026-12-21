import Foundation

// What the nodo widget shows, worked out from the same three public files the app reads:
// v1/files.json (steps ahead on each file), v1/committee-steps.json (committee agendas) and v1/calendar.json (plenaries).
// No UIKit, SwiftUI or WidgetKit here, so checks/main.swift can run it from the command line.

/// Decodes a list and skips entries it cannot read, so one odd record never empties the widget.
struct Lossy<T: Decodable>: Decodable {
    var items: [T] = []
    private struct Skip: Decodable {}
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        while !c.isAtEnd {
            if let v = try? c.decode(T.self) { items.append(v) } else { _ = try c.decode(Skip.self) }
        }
    }
}

struct FilesDoc: Decodable {
    struct Part: Decodable { let id: String; let short: String?; let title: String? }
    struct Step: Decodable { let date: String?; let what: String?; let part: String?; let short: String? }
    struct File: Decodable { let id: String; let short: String; let parts: Lossy<Part>?; let next: Lossy<Step>? }
    let files: Lossy<File>
}
struct CommitteeDoc: Decodable {
    struct Step: Decodable {
        let date: String; let what: String; let kind: String?; let committee: String?; let time: String?; let part: String?
    }
    let files: [String: Lossy<Step>]
}
struct CalendarDoc: Decodable {
    struct Session: Decodable { let start: String; let end: String; let place: String? }
    let sessions: Lossy<Session>
}

struct NodoData {
    let files: FilesDoc
    let committees: CommitteeDoc?
    let calendar: CalendarDoc?
}

/// One line of the widget.
struct WidgetRow: Equatable {
    var date: String        // 2027-01-11
    var tileTop: String     // Mon, or Jan when the date is further away
    var tileNumber: String
    var showsTile: Bool
    var isToday: Bool
    var title: String
    var detail: String
    var time: String
    var fileId: String?     // nil for the plenary
}
struct WidgetContent: Equatable {
    var title: String
    var note: String
    var rows: [WidgetRow]
    var message: String = ""    // shown in place of rows
}

enum NodoCalendar {
    static let zone = TimeZone(identifier: "Europe/Brussels")!
    static let cal: Calendar = { var c = Calendar(identifier: .iso8601); c.timeZone = zone; return c }()
    static func formatter(_ f: String) -> DateFormatter {
        let d = DateFormatter(); d.locale = Locale(identifier: "en_GB"); d.calendar = cal; d.timeZone = zone; d.dateFormat = f; return d
    }
    private static let isoF = formatter("yyyy-MM-dd")
    static func iso(_ d: Date) -> String { isoF.string(from: d) }
    static func date(_ s: String) -> Date? { isoF.date(from: s) }
    static func add(_ days: Int, to d: Date) -> Date { cal.date(byAdding: .day, value: days, to: d)! }
}

private extension String {
    func match(_ pattern: String, caseInsensitive: Bool = true) -> (range: NSRange, groups: [String])? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: caseInsensitive ? [.caseInsensitive] : []) else { return nil }
        let ns = self as NSString
        guard let m = re.firstMatch(in: self, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return (m.range, (0..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? "" : ns.substring(with: m.range(at: $0)) })
    }
    func replacing(_ pattern: String, _ with: String) -> String {
        replacingOccurrences(of: pattern, with: with, options: [.regularExpression, .caseInsensitive])
    }
    var firstUp: String { prefix(1).uppercased() + dropFirst() }
    /// "Plenary vote" → "plenary vote"; "EMPL vote" and "MEPs' vote" stay.
    var firstLow: String {
        guard let second = dropFirst().first, second.isLowercase, !hasPrefix("Coreper"), !contains("Council") else { return self }
        return prefix(1).lowercased() + dropFirst()
    }
}

/// The short wording of a step, and how much it matters on a crowded day.
struct StepLabel {
    var text: String
    var weight: Int
    var time: String = ""

    /// Steps in files.json are sentences. The first institution or event the sentence names gives the label.
    private static let events: [(pattern: String, weight: Int, label: ([String]) -> String)] = [
        ("special european council", 5, { _ in "Special European Council" }),
        ("european council", 5, { _ in "European Council" }),
        ("(?-i:\\b([A-Z][a-z]+) Council)(?! (?:negotiating|mandate|position|adoption))", 5, { $0[1] == "The" ? "Council" : $0[1] + " Council" }),
        ("coreper(?-i: (II|I))?\\b", 4, { $0[1].isEmpty ? "Coreper" : "Coreper " + $0[1] }),
        ("antici group", 2, { _ in "Council Antici Group" }),
        ("working part(?:y|ies)", 2, { _ in "Council working party" }),
        ("(?:(first|second|third|fourth|fifth|sixth|next|final) )?(?:political )?trilogue", 5, { ($0[1].isEmpty ? "" : $0[1] + " ") + "trilogue" }),
        ("plenary vote", 5, { _ in "Plenary vote" }),
        ("(?-i:\\b([A-Z]{4}(?:[-–][A-Z]{4})*))(?: committee)? vote", 5, { $0[1] + " vote" }),
    ]

    static func forFileStep(_ s: FilesDoc.Step, part: FilesDoc.Part?) -> StepLabel {
        let what = s.what ?? ""
        let partName = part.flatMap { $0.short ?? $0.title }
        var time = ""
        if let m = what.match("\\bat (\\d{1,2})[:.](\\d{2})\\b") { time = (m.groups[1].count == 1 ? "0" : "") + m.groups[1] + ":" + m.groups[2] }
        if let short = s.short, !short.isEmpty { return StepLabel(text: short, weight: 4, time: time) }

        var best: (at: Int, weight: Int, text: String)?
        // A cancelled or postponed meeting keeps its own words.
        if what.match("cancel|postpon|called off") == nil {
            for e in events {
                guard let m = what.match(e.pattern) else { continue }
                if best == nil || m.range.location < best!.at { best = (m.range.location, e.weight, e.label(m.groups)) }
            }
        }
        var text: String
        if let b = best {
            text = b.text.firstUp
            if what.match("indicative") != nil { text += ", indicative date" }
        } else {
            text = clean(what, part: partName)
        }
        return StepLabel(text: withPart(text, partName), weight: best?.weight ?? (what.match("\\bvote\\b") != nil ? 5 : 3), time: time)
    }

    static func forCommittee(_ s: CommitteeDoc.Step, part: FilesDoc.Part?) -> StepLabel {
        let c = s.committee ?? "Committee"
        let partName = part.flatMap { $0.short ?? $0.title }
        let time = (s.time ?? "").replacingOccurrences(of: ".", with: ":")
        let known: (String, Int)
        switch s.kind ?? "" {
        case "deadline": known = ("\(c) amendments deadline", 1)
        case "deal-vote": known = ("\(c) vote on the deal", 5)
        case "mandate-vote": known = ("\(c) vote on opening talks", 5)
        case "opinion-vote": known = ("\(c) vote on its opinion", 4)
        case "vote": known = ("\(c) vote", 5)
        default: known = (clean(s.what, part: partName), 3)
        }
        return StepLabel(text: withPart(known.0, partName), weight: known.1, time: time)
    }

    static func withPart(_ text: String, _ part: String?) -> String {
        guard let p = part, !text.lowercased().hasPrefix(p.lowercased()), p.count + text.count <= 38 else { return text }
        return p + ": " + text.firstLow
    }
    /// The sentence without its source note, its part name and anything after the first comma or semicolon.
    static func clean(_ what: String, part: String?) -> String {
        var w = what.replacing("\\s*\\([^)]*\\)", "")
        if let p = part, w.lowercased().hasPrefix(p.lowercased() + ":") { w = String(w.dropFirst(p.count + 1)) }
        else if part != nil, let m = w.match("^[^:,;]{1,60}: ") { w = String(w.dropFirst(m.groups[0].count)) }   // the part's long name
        if let cut = w.firstIndex(where: { $0 == "," || $0 == ";" }) { w = String(w[..<cut]) }
        return w.trimmingCharacters(in: .whitespaces).firstUp
    }
}

enum WidgetBuilder {
    /// Everything on one file on one day, as one item.
    struct Item { var date: String; var fileId: String; var fileName: String; var label: StepLabel }

    static func items(_ data: NodoData, follow: Set<String>, from today: String) -> [Item] {
        var out: [Item] = []
        for f in data.files.files.items where follow.contains(f.id) {
            let parts = f.parts?.items ?? []
            func part(_ id: String?) -> FilesDoc.Part? { id.flatMap { i in parts.first { $0.id == i } } }
            var byDay: [String: [(StepLabel, CommitteeDoc.Step?)]] = [:]
            for s in f.next?.items ?? [] {
                guard let d = s.date, d.count == 10, d >= today, !(s.what ?? "").isEmpty else { continue }
                byDay[d, default: []].append((StepLabel.forFileStep(s, part: part(s.part)), nil))
            }
            for s in data.committees?.files[f.id]?.items ?? [] where s.date >= today {
                byDay[s.date, default: []].append((StepLabel.forCommittee(s, part: part(s.part)), s))
            }
            for (day, all) in byDay {
                let sorted = all.sorted { rank($0.0) < rank($1.0) }
                var label = sorted[0].0
                // Several votes in one committee on one day: name the parts, "ECON votes: PEPP, SFDR".
                let votes = all.compactMap { $0.1 }.filter { ($0.kind ?? "").hasSuffix("vote") && $0.committee == sorted[0].1?.committee }
                if votes.count > 1, let c = votes[0].committee {
                    let names = votes.compactMap { v in part(v.part).flatMap { $0.short ?? $0.title } }
                    label.text = names.count == votes.count ? "\(c) votes: " + names.joined(separator: ", ") : "\(c): \(votes.count) votes"
                }
                out.append(Item(date: day, fileId: f.id, fileName: f.short, label: label))
            }
        }
        return out.sorted { ($0.date, rank($0.label), $0.fileName) < ($1.date, rank($1.label), $1.fileName) }
    }
    /// Heavier first, then the earlier hour; steps without an hour last.
    private static func rank(_ l: StepLabel) -> String { "\(9 - l.weight)" + (l.time.isEmpty ? "99:99" : l.time) }

    /// follow == nil: the app has not handed over a list yet.
    static func content(_ data: NodoData?, follow: Set<String>?, now: Date, maxRows: Int = 3) -> WidgetContent {
        guard let follow = follow else { return WidgetContent(title: "nodo", note: "", rows: [], message: "Open nodo once to load your files") }
        if follow.isEmpty { return WidgetContent(title: "nodo", note: "", rows: [], message: "Follow a file to see its dates here") }
        guard let data = data else { return WidgetContent(title: "nodo", note: "", rows: [], message: "Dates will show once you are online") }

        let today = NodoCalendar.iso(now)
        let weekday = (NodoCalendar.cal.component(.weekday, from: now) + 5) % 7      // Monday = 0
        let weekend = weekday > 4
        let monday = NodoCalendar.add(weekend ? 7 - weekday : -weekday, to: now)
        let sunday = NodoCalendar.iso(NodoCalendar.add(6, to: monday))
        let all = items(data, follow: follow, from: today)
        let week = all.filter { $0.date <= sunday }

        if week.isEmpty {
            let own = pick(all, maxRows - 1)
            var rows = own.map { row($0, now: now) }
            if let p = plenary(data.calendar, now: now) { rows.append(p); rows.sort { $0.date < $1.date } }
            return WidgetContent(title: weekend ? "Quiet week ahead" : "Quiet week",
                                 note: own.isEmpty ? "No dates set on your files" : "Next on your files", rows: tiles(rows))
        }
        var chosen = pick(week, maxRows)
        var title = weekend ? "Next week" : "This week"
        let left = week.count - chosen.count
        if chosen.count < maxRows, all.count > week.count {
            chosen += pick(all.filter { $0.date > sunday }, maxRows - chosen.count)
            title = "Coming up"
        }
        return WidgetContent(title: title, note: left > 0 ? "+\(left) more" : "", rows: tiles(chosen.map { row($0, now: now) }))
    }

    /// The main item of each day first; days with several items fill what is left.
    static func pick(_ items: [Item], _ n: Int) -> [Item] {
        var seen = Set<String>(), first: [Int] = [], rest: [Int] = []
        for (i, x) in items.enumerated() { if seen.insert(x.date).inserted { first.append(i) } else { rest.append(i) } }
        return (first + rest).prefix(n).sorted().map { items[$0] }
    }

    private static func row(_ x: Item, now: Date) -> WidgetRow {
        let t = tile(x.date, now: now)
        return WidgetRow(date: x.date, tileTop: t.0, tileNumber: t.1, showsTile: true, isToday: x.date == NodoCalendar.iso(now),
                         title: x.fileName, detail: x.label.text, time: x.label.time, fileId: x.fileId)
    }
    private static func tile(_ iso: String, now: Date) -> (String, String) {
        guard let d = NodoCalendar.date(iso) else { return ("", "") }
        let near = iso < NodoCalendar.iso(NodoCalendar.add(7, to: now))
        return (NodoCalendar.formatter(near ? "EEE" : "MMM").string(from: d), NodoCalendar.formatter("d").string(from: d))
    }
    /// A date is drawn once when two rows share it.
    private static func tiles(_ rows: [WidgetRow]) -> [WidgetRow] {
        var out = rows
        for i in out.indices.dropFirst() where out[i].date == out[i - 1].date { out[i].showsTile = false }
        return out
    }
    private static func plenary(_ c: CalendarDoc?, now: Date) -> WidgetRow? {
        let today = NodoCalendar.iso(now)
        guard let s = c?.sessions.items.filter({ $0.end >= today }).min(by: { $0.start < $1.start }),
              let a = NodoCalendar.date(s.start), let b = NodoCalendar.date(s.end) else { return nil }
        let long = NodoCalendar.formatter("d MMMM"), day = NodoCalendar.formatter("d"), month = NodoCalendar.formatter("MM")
        let span = s.start == s.end ? long.string(from: a)
            : month.string(from: a) == month.string(from: b) ? day.string(from: a) + "–" + long.string(from: b)
            : long.string(from: a) + " – " + long.string(from: b)
        let place = ["SXB": "Strasbourg", "BRU": "Brussels"][s.place ?? ""]
        let on = s.start <= today, t = tile(on ? today : s.start, now: now)
        return WidgetRow(date: on ? today : s.start, tileTop: t.0, tileNumber: t.1, showsTile: true, isToday: on,
                         title: on ? "Plenary, on now" : "Next plenary", detail: [span, place].compactMap { $0 }.joined(separator: ", "), time: "", fileId: nil)
    }
}
