"""The register reader, the crossed-title guard and the one-deadline rule (1 Jan 2027)."""
import importlib.util, os, sys, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def load(name, rel):
    sys.path.insert(0, os.path.dirname(os.path.join(ROOT, rel)))
    s = importlib.util.spec_from_file_location(name, os.path.join(ROOT, rel))
    m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    return m


reg, bc = load("register", "tools/council/register.py"), load("build_council", "tools/build-council.py")
com, oeil = load("committees_pull", "tools/committees/pull.py"), load("oeil_diff", "tools/files/oeil_diff.py")


class Register(unittest.TestCase):
    def test_dates(self):
        self.assertEqual(reg.dates("26 JANUARY 2027"), ("2027-01-26", "2027-01-26", False))
        self.assertEqual(reg.dates("4-5 MARCH 2027"), ("2027-03-04", "2027-03-05", False))
        self.assertEqual(reg.dates("(poss.) 26-27 APRIL 2027"), ("2027-04-26", "2027-04-27", True))
        self.assertEqual(reg.dates("24 - (poss.) 25 MAY 2027"), ("2027-05-24", "2027-05-24", False))
        self.assertIsNone(reg.dates("soon"))

    def test_steps(self):
        self.assertEqual(reg.steps(["Regulation on a European Chips Act 2.0", "General approach", "Lunch"]), [["Regulation on a European Chips Act 2.0", "general approach"], ["Lunch", ""]])


class Crossed(unittest.TestCase):
    A, B = ["Mr Ann MINISTER", "Minister for Foreign Affairs"], ["Mr Bob AMBASSADOR", "Permanent Representative"]

    def lists(self, last):
        return [{"href": f"/m/{i}/", "data": {"BE": [list(self.A), list(self.B)]}} for i in range(3)] + [{"href": "/m/last/", "data": {"BE": last}}]

    def test_swaps_a_crossed_pair(self):
        out, fixed = bc.uncross(self.lists([[self.A[0], self.B[1]], [self.B[0], self.A[1]]]))
        self.assertEqual(out[-1]["data"]["BE"], [self.A, self.B])
        self.assertEqual(len(fixed), 1)

    def test_leaves_a_real_change_alone(self):
        last = [["Ms New FACE", "Minister for Foreign Affairs"], list(self.B)]
        out, fixed = bc.uncross(self.lists([list(x) for x in last]))
        self.assertEqual((out[-1]["data"]["BE"], fixed), (last, []))


class Deadlines(unittest.TestCase):
    def test_two_days_become_one_step(self):
        s = lambda d, src: {"date": d, "kind": "deadline", "what": "EMPL deadline for amendments to the draft opinion", "committee": "EMPL", "procedure": "2026/0265(COD)", "src": src}
        out = com.one_deadline([s("2027-01-25", "ep-agenda-x"), s("2027-01-13", "ep-draft-y")])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["date"], "2027-01-13")
        self.assertIn("the committee agenda 25 January", out[0]["what"])


class Observatory(unittest.TestCase):
    F = {"id": "x", "status": "Talks continue.", "lede": "", "next": [{"date": "2027-01-18", "what": "plenary vote", "src": "oeil-2025-0400-cod"}]}

    def test_moved_plenary_and_missing_trilogue(self):
        tl = {"forecasts": [("2027-02-15", "Indicative plenary sitting date")], "events": [("2026-12-20", "Interinstitutional negotiation (trilogue)")]}
        r = oeil.date_issues(self.F, "2025/0400(COD)", None, tl, "2027-01-01")
        self.assertEqual([x["kind"] for x in r], ["moved", "event"])
        self.assertEqual(r[0]["observatory"], ["2027-02-15"])

    def test_silent_when_in_step(self):
        f = {**self.F, "status": "The trilogue of 20 December settled nothing."}
        tl = {"forecasts": [("2027-01-18", "Indicative plenary sitting date")], "events": [("2026-12-20", "trilogue")]}
        self.assertEqual(oeil.date_issues(f, "2025/0400(COD)", None, tl, "2027-01-01"), [])


if __name__ == "__main__":
    unittest.main()
