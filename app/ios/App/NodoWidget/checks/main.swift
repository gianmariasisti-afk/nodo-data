import AppKit
import SwiftUI

// Run on a Mac by checks/run.sh: rules on fixed data, then the live data drawn as PNGs. Not part of the app.
var failed = 0
func check(_ ok: Bool, _ what: String) { print((ok ? "ok    " : "FAIL  ") + what); if !ok { failed += 1 } }
let args = CommandLine.arguments, v1 = URL(fileURLWithPath: args[1]), out = URL(fileURLWithPath: args[2]), fonts = URL(fileURLWithPath: args[3])
func json<T: Decodable>(_ s: String, _ t: T.Type) -> T { try! JSONDecoder().decode(t, from: Data(s.utf8)) }
func at(_ iso: String) -> Date { NodoCalendar.cal.date(byAdding: .hour, value: 9, to: NodoCalendar.date(iso)!)! }

let cal = json(#"{"sessions":[{"start":"2027-01-18","end":"2027-01-21","place":"SXB"},{"start":"2027-01-27","end":"2027-01-27","place":"BRU"}]}"#, CalendarDoc.self)
let files = json(#"""
{"files":[
 {"id":"md","short":"Medical devices","next":[{"date":"2027-01-11","what":"Working Party on Pharmaceuticals and Medical Devices: exchange of views (doc 1/26)"},{"date":"2027-01-14","what":"x"},{"what":"First trilogue; no date set"},{"date":null,"what":null}, 7]},
 {"id":"pp","short":"Public Procurement Act","next":[{"date":"2027-01-11","what":"Working Party on Competitiveness and Growth, 11 and 12 January"}]},
 {"id":"et","short":"ETS review and ETS2","parts":[{"id":"directive","short":"Directive"}],"next":[{"date":"2027-01-13","what":"ETS directive: first Coreper I under the Lithuanian Presidency, which is to draft a fifth compromise","part":"directive"}]},
 {"id":"si","short":"Savings and Investments Union","parts":[{"id":"pepp","short":"PEPP"},{"id":"sfdr","short":"SFDR"}],"next":[]},
 {"id":"far","short":"Far","next":[{"date":"2027-03-08","what":"Plenary vote (indicative date in the Observatory)"}]}]}
"""#, FilesDoc.self)
let com = json(#"""
{"files":{"pp":[{"date":"2027-01-11","what":"EMPL considers the draft opinion","kind":"consideration","committee":"EMPL","time":"15.00"},{"date":"2027-01-13","what":"d","kind":"deadline","committee":"EMPL"}],
 "si":[{"date":"2027-01-14","what":"PEPP: a","kind":"mandate-vote","committee":"ECON","time":"10.15","part":"pepp"},{"date":"2027-01-14","what":"SFDR: b","kind":"deal-vote","committee":"ECON","time":"10.15","part":"sfdr"}]}}
"""#, CommitteeDoc.self)
let data = NodoData(files: files, committees: com, calendar: cal), four: Set = ["md", "pp", "et", "si"]
func c(_ d: String, _ f: Set<String>? = four) -> WidgetContent { WidgetBuilder.content(data, follow: f, now: at(d)) }
func line(_ r: WidgetRow) -> String { [r.showsTile ? r.tileTop + " " + r.tileNumber : "·", r.title, r.detail, r.time].joined(separator: " | ") }

let full = c("2027-01-11")
check(full.title == "This week" && full.note == "+3 more", "full week: title and count (\(full.title), \(full.note))")
check(full.rows.map(line) == ["Mon 11 | Public Procurement Act | EMPL considers the draft opinion | 15:00", "Wed 13 | ETS review and ETS2 | Directive: Coreper I | ", "Thu 14 | Savings and Investments Union | ECON votes: PEPP, SFDR | 10:15"], "full week: \(full.rows.map(line))")
check(full.rows.map { $0.isToday } == [true, false, false], "only today is lime")
let quiet = c("2026-12-22")
check(quiet.title == "Quiet week" && quiet.rows.count == 3 && quiet.rows[2].title == "Next plenary" && quiet.rows[2].detail == "18–21 January, Strasbourg", "quiet week: \(quiet.rows.map(line))")
check(quiet.rows[0].tileTop == "Jan", "a far date shows its month")
check(c("2027-01-09").title == "Next week", "a Saturday looks at the week ahead")
let late = c("2027-01-14", ["si", "far"])
check(late.title == "Coming up" && late.rows.last?.detail == "Plenary vote, indicative date", "a thin week is filled: \(late.rows.map(line))")
check(c("2027-01-19", ["md"]).rows.first?.title == "Plenary, on now", "a running plenary: \(c("2027-01-19", ["md"]).rows.map(line))")
check(c("2027-01-11", []).message.hasPrefix("Follow a file") && c("2027-01-11", nil).message.hasPrefix("Open nodo"), "no files, no list yet")
check(WidgetBuilder.content(nil, follow: four, now: at("2027-01-11")).rows.isEmpty, "no data")
func label(_ w: String) -> String { StepLabel.forFileStep(json("{\"what\":\"\(w)\"}", FilesDoc.Step.self), part: nil).text }
check(label("Coreper I at 10:00: Council negotiating mandate, continued") == "Coreper I", "Coreper")
check(label("Telecoms Council: progress report") == "Telecoms Council", "named Council")
check(label("Coreper postponed to 2027") == "Coreper postponed to 2027", "a postponed meeting keeps its words")
check(label("MEPs' vote on the Partnership Plans, on which the CAP vote depends (reported)") == "MEPs' vote on the Partnership Plans", "a vote says what it is on")
check(StepLabel.clean("National and Regional Partnership Plans: MEPs' vote on the regulation (x)", part: "NRPP") == "MEPs' vote on the regulation", "a part's long name gives way to its short one")
check(StepLabel.withPart("Environment Council", "Directive") == "Directive: Environment Council", "Council names keep their capitals")
check(NodoLink.url("mff-2028-2034").absoluteString == "eu.getnodo.app://file/mff-2028-2034", "link")

// The data as it is in the repo.
func load<T: Decodable>(_ n: String, _ t: T.Type) -> T { try! JSONDecoder().decode(t, from: Data(contentsOf: v1.appendingPathComponent(n))) }
let live = NodoData(files: load("files.json", FilesDoc.self), committees: load("committee-steps.json", CommitteeDoc.self), calendar: load("calendar.json", CalendarDoc.self))
let every = Set(live.files.files.items.map { $0.id })
print("\nEvery dated step ahead, as the widget words it (\(every.count) files):")
for i in WidgetBuilder.items(live, follow: every, from: "2026-12-21") { print("  \(i.date)  \(i.fileName)  |  \(i.label.text)  \(i.label.time)") }

for f in try! FileManager.default.contentsOfDirectory(at: fonts, includingPropertiesForKeys: nil) where f.pathExtension == "ttf" { CTFontManagerRegisterFontsForURL(f as CFURL, .process, nil) }
for n in ["Outfit-Medium", "Figtree-Regular", "Figtree-Medium", "Figtree-SemiBold"] { check(NSFont(name: n, size: 12)?.fontName == n, "font \(n)") }
let sample: Set = ["medical-devices", "public-procurement-act", "ets-review", "savings-investments-union"]
let shots: [(String, WidgetContent, ColorScheme, Bool, CGFloat)] = [
    ("1-full", WidgetBuilder.content(live, follow: sample, now: at("2027-01-11")), .light, false, 338),
    ("2-dark", WidgetBuilder.content(live, follow: sample, now: at("2027-01-11")), .dark, false, 338),
    ("3-quiet", WidgetBuilder.content(live, follow: sample, now: at("2026-12-22")), .light, false, 338),
    ("4-small-phone", WidgetBuilder.content(live, follow: every, now: at("2027-01-11")), .light, false, 321),
    ("5-tinted", WidgetBuilder.content(live, follow: sample, now: at("2027-01-11")), .dark, true, 338),
    ("7-two-rows", WidgetBuilder.content(live, follow: ["military-mobility"], now: at("2026-12-27")), .dark, false, 338),
    ("8-two-rows-small", WidgetBuilder.content(live, follow: ["military-mobility"], now: at("2026-12-27")), .light, false, 321),
    ("9-store", WidgetBuilder.content(live, follow: ["medical-devices", "public-procurement-act", "ets-review", "savings-investments-union", "business-wallets"], now: at("2027-01-11")), .light, false, 338),
    ("6-no-file", WidgetBuilder.content(live, follow: [], now: at("2027-01-11")), .light, false, 338),
]
MainActor.assumeIsolated {
    for (name, content, scheme, flat, w) in shots {
        let v = NodoMediumView(content: content, scheme: scheme, flat: flat, links: false).frame(width: w, height: w == 321 ? 148 : 158)
            .background(NodoPalette.of(scheme).ground).clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        let r = ImageRenderer(content: v); r.scale = 3
        guard let img = r.cgImage, let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) else { check(false, "draw " + name); continue }
        try! png.write(to: out.appendingPathComponent(name + ".png"))
    }
}
print(failed == 0 ? "\nAll checks passed." : "\n\(failed) failed."); exit(failed == 0 ? 0 : 1)
