import XCTest

/// Puts the nodo widget on the simulator's Home Screen and saves pictures in /tmp/nodo-shot. Run by shoot.sh. Not part of the app.
final class WidgetShot: XCTestCase {
    let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let out = "/tmp/nodo-shot/"
    func snap(_ n: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: out + n + ".png"))
        try? sb.debugDescription.write(toFile: out + n + ".txt", atomically: true, encoding: .utf8)
    }
    func tap(_ q: [XCUIElement], _ n: String, wait: TimeInterval = 6) -> Bool {
        let end = Date().addingTimeInterval(wait)
        repeat { for e in q where e.exists && e.isHittable { e.tap(); sleep(2); snap(n); return true }; usleep(300_000) } while Date() < end
        snap(n + "-MISSING"); return false
    }
    func testWidget() {
        XCUIDevice.shared.press(.home); sleep(2); snap("0-home")
        sb.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 2.5); sleep(1); snap("1-edit-mode")
        guard tap([sb.buttons["Edit"], sb.navigationBars.buttons["Edit"]], "2-edit") else { return XCTFail("no Edit") }
        guard tap([sb.buttons["Add Widget"], sb.staticTexts["Add Widget"]], "3-gallery") else { return XCTFail("no Add Widget") }
        let search = sb.searchFields.firstMatch
        guard search.waitForExistence(timeout: 8) else { snap("4-MISSING"); return XCTFail("no search") }
        search.tap(); search.typeText("nodo"); sleep(3); snap("4-search")
        let hit = NSPredicate(format: "label ==[c] 'nodo' OR label BEGINSWITH[c] 'nodo,'")
        guard tap([sb.cells.matching(hit).firstMatch, sb.collectionViews.cells.firstMatch, sb.tables.cells.firstMatch], "5-nodo") else { return XCTFail("no nodo") }
        sleep(3)
        let add = NSPredicate(format: "label CONTAINS[c] 'Add Widget'")
        guard tap([sb.buttons.matching(add).firstMatch], "6-added", wait: 10) else { return XCTFail("no Add button") }
        // Other calendars show the Mac's date, so they go; so does the map.
        let away = NSPredicate(format: "(identifier == 'Maps' AND value BEGINSWITH 'Widget') OR identifier == 'Calendar'")
        let nodo = NSPredicate(format: "(identifier ==[c] 'nodo' OR label ==[c] 'nodo') AND value BEGINSWITH 'Widget'")
        for n in 0..<6 {
            // An earlier run leaves its widget behind: keep one.
            let mine = sb.icons.matching(nodo)
            let icon = mine.count > 1 ? mine.element(boundBy: 1) : sb.icons.matching(away).firstMatch
            guard icon.exists, icon.isHittable else { break }
            icon.buttons["DeleteButton"].firstMatch.tap(); sleep(1)
            let yes = NSPredicate(format: "label BEGINSWITH 'Remove'")
            for _ in 0..<2 { let b = sb.buttons.matching(yes).firstMatch; if b.waitForExistence(timeout: 2) { b.tap(); sleep(1) } }
            snap("6-removed-\(n)")
        }
        _ = tap([sb.buttons["Done"]], "7-done"); XCUIDevice.shared.press(.home); sleep(8); snap("8-final")
    }
}
