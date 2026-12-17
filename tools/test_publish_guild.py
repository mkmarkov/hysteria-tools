"""Tests for publish_guild.build_doc / check_public. Made-up data only. Run:
    python -m unittest tools/test_publish_guild.py -v"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import publish_guild as pg


def member(name, rank="Member", note="", cls="WARRIOR", level=60, public=""):
    return {"name": name, "class": cls, "level": level, "rank": rank, "officer_note": note, "public_note": public}


def link(char, status, discord, confidence="high"):
    return {"char": char, "status": status, "discordName": discord, "confidence": confidence}


def make(members, links):
    roster = {"guild": "Test Guild", "exported_at": 1000, "members": members}
    matching = {"updatedAt": 5, "rosterExportedAt": 1000000, "chars": links}
    doc, report = pg.build_doc(roster, matching)
    return {c["n"]: c for c in doc["chars"]}, doc, report


class Confirmed(unittest.TestCase):
    def test_matched_gets_d_and_k(self):
        c, _, r = make([member("Testa")], [link("Testa", "matched", "Alpha")])
        self.assertEqual(c["Testa"]["d"], "Alpha")
        self.assertEqual(c["Testa"]["k"], 1)
        self.assertEqual(r["confirmed links"], 1)

    def test_matched_medium_gets_d_only(self):
        c, _, r = make([member("Testa")], [link("Testa", "matched", "Alpha", "medium")])
        self.assertEqual(c["Testa"]["d"], "Alpha")
        self.assertNotIn("k", c["Testa"])
        self.assertEqual(r["confirmed links"], 0)

    def test_identified_high_gets_k(self):
        c, _, r = make([member("Testa")], [link("Testa", "identified", "Alpha", "high")])
        self.assertEqual(c["Testa"]["d"], "Alpha")
        self.assertEqual(c["Testa"]["k"], 1)
        self.assertEqual(r["confirmed links"], 1)

    def test_identified_medium_gets_d_only(self):
        c, _, r = make([member("Testa")], [link("Testa", "identified", "Alpha", "medium")])
        self.assertEqual(c["Testa"]["d"], "Alpha")
        self.assertNotIn("k", c["Testa"])
        self.assertEqual(r["confirmed links"], 0)

    def test_officer_link_is_matched(self):
        # an officer link is applied by the sync with status "matched"
        links = [{"char": "Testa", "status": "matched", "confidence": "high", "discordName": "Alpha", "reason": "officer link on the website"}]
        c, _, _ = make([member("Testa")], links)
        self.assertEqual(c["Testa"]["k"], 1)

    def test_review_and_no_name_get_nothing(self):
        c, _, _ = make([member("Testa"), member("Testb")],
                       [link("Testa", "review", "Alpha"), link("Testb", "matched", "")])
        for n in ("Testa", "Testb"):
            self.assertNotIn("d", c[n])
            self.assertNotIn("k", c[n])


class AltMain(unittest.TestCase):
    def test_note_wins(self):
        ms = [member("Testa"), member("Testb"), member("Testc", "Alt", "Alt of Testb")]
        links = [link("Testa", "matched", "Alpha"), link("Testc", "matched", "Alpha")]
        c, _, r = make(ms, links)
        self.assertEqual(c["Testc"]["m"], "Testb")
        self.assertEqual((r["alts resolved by note"], r["alts resolved by Discord link"]), (1, 0))

    def test_public_note_used_when_officer_note_has_none(self):
        ms = [member("Testa"), member("Testb"), member("Testc", "Alt", "spare", public="Alt of Testb")]
        c, _, r = make(ms, [])
        self.assertEqual(c["Testc"]["m"], "Testb")
        self.assertEqual((r["alts resolved by note"], r["alts resolved by Discord link"]), (1, 0))

    def test_officer_note_beats_public_note(self):
        ms = [member("Testa"), member("Testb"), member("Testc", "Alt", "Alt of Testa", public="Alt of Testb")]
        c, _, _ = make(ms, [])
        self.assertEqual(c["Testc"]["m"], "Testa")

    def test_discord_step_only_when_both_notes_fail(self):
        ms = [member("Testa"), member("Testb"), member("Testc", "Alt", "spare", public="nothing")]
        links = [link("Testa", "matched", "Alpha"), link("Testc", "matched", "Alpha")]
        c, _, r = make(ms, links)
        self.assertEqual(c["Testc"]["m"], "Testa")
        self.assertEqual((r["alts resolved by note"], r["alts resolved by Discord link"]), (0, 1))

    def test_link_fallback(self):
        ms = [member("Testa"), member("Testc", "Alt")]
        links = [link("Testa", "matched", "Alpha"), link("Testc", "matched", "alpha")]
        c, _, r = make(ms, links)
        self.assertEqual(c["Testc"]["m"], "Testa")
        self.assertEqual((r["alts resolved by note"], r["alts resolved by Discord link"], r["alts unresolved"]), (0, 1, 0))
        self.assertEqual(r["unresolved"], [])

    def test_two_mains_no_m(self):
        ms = [member("Testa"), member("Testb"), member("Testc", "Alt")]
        links = [link(n, "matched", "Alpha") for n in ("Testa", "Testb", "Testc")]
        c, _, r = make(ms, links)
        self.assertNotIn("m", c["Testc"])
        self.assertEqual(r["unresolved"], ["Testc"])

    def test_identified_alt_no_fallback(self):
        ms = [member("Testa"), member("Testc", "Alt")]
        links = [link("Testa", "matched", "Alpha"), link("Testc", "identified", "Alpha", "medium")]
        c, _, _ = make(ms, links)
        self.assertNotIn("m", c["Testc"])

    def test_identified_main_not_a_candidate(self):
        ms = [member("Testa"), member("Testc", "Alt")]
        links = [link("Testa", "identified", "Alpha", "medium"), link("Testc", "matched", "Alpha")]
        c, _, _ = make(ms, links)
        self.assertNotIn("m", c["Testc"])

    def test_other_alt_never_main(self):
        ms = [member("Testc", "Alt"), member("Testd", "Alt")]
        links = [link("Testc", "matched", "Alpha"), link("Testd", "matched", "Alpha")]
        c, _, r = make(ms, links)
        self.assertNotIn("m", c["Testc"])
        self.assertNotIn("m", c["Testd"])
        self.assertEqual(r["alts unresolved"], 2)

    def test_not_own_main(self):
        # the only confirmed character on this Discord name is the alt itself
        c, _, _ = make([member("Testc", "Alt")], [link("Testc", "matched", "Alpha")])
        self.assertNotIn("m", c["Testc"])


class Unchanged(unittest.TestCase):
    def test_old_output(self):
        ms = [member("Testb", "Officer", cls="MAGE", level=42), member("Testa", cls="odd", level=0),
              member("Teste", "Alt", "Alt of Testb")]
        links = [link("Testa", "identified", "Alpha", "medium"), link("Testb", "review", "Beta")]
        _, doc, _ = make(ms, links)
        expected = {"guild": "Test Guild", "exportedAt": 1000000, "matchedAt": 5, "chars": [
            {"n": "Testa", "c": "Unknown", "l": 0, "r": "Member", "d": "Alpha"},
            {"n": "Testb", "c": "Mage", "l": 42, "r": "Officer"},
            {"n": "Teste", "c": "Warrior", "l": 60, "r": "Alt", "m": "Testb"}]}
        self.assertEqual(doc, expected)


class Safety(unittest.TestCase):
    def test_discord_id_refused(self):
        for n in (17, 20):
            doc = {"chars": [{"n": "Testa", "d": "1" * n}]}
            with self.assertRaises(SystemExit):
                pg.check_public(doc)

    def test_ok_and_size_cap(self):
        self.assertGreater(pg.check_public({"chars": [{"n": "Testa", "d": "Alpha", "k": 1}]}), 0)
        with self.assertRaises(SystemExit):
            pg.check_public({"x": "a" * (pg.MAX_BYTES + 1)})


if __name__ == "__main__":
    unittest.main()
