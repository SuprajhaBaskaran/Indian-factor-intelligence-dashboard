import unittest

from historical_ingestion import authorized_rows, digest

CSV = b"symbol,isin,series,session,open,high,low,close,volume,available_at\nTEST,INE002A01018,EQ,2026-11-07,10,12,9,11,100,2026-11-07T19:20:00+05:30\n"


def evidence(contents):
    return {"qualification_schema":1,"sha256":digest(contents),"source":"fictional file","usage_basis":"test",
            "security_ids":["INE002A01018"],"sessions":["2026-11-07"],
            "calendar":[{"date":"2026-11-07","status":"special","source":"fictional circular","close":"2026-11-07T19:00:00+05:30"},
                        {"date":"2026-11-08","status":"closed","source":"fictional circular"}],
            "identity_mappings":[{"symbol":"TEST","isin":"INE002A01018","series":"EQ","instrument_type":"equity",
                                  "start":"2026-11-07","end":"2026-11-07","source":"fictional dated master",
                                  "available_at":"2026-11-07T08:00:00+05:30"}]}


class QualificationTests(unittest.TestCase):
    def intake(self, contents, manifest):
        return authorized_rows(contents,manifest,"2026-11-07","2026-11-08",digest(contents))

    def test_special_session_and_early_close(self):
        self.assertEqual(len(self.intake(CSV,evidence(CSV))),1)
        early=CSV.replace(b"19:20",b"18:59")
        with self.assertRaisesRegex(ValueError,"precedes session close"):
            self.intake(early,evidence(early))

    def test_conflicting_reverse_identity(self):
        manifest=evidence(CSV)
        manifest["identity_mappings"].append({**manifest["identity_mappings"][0],"symbol":"OTHER"})
        with self.assertRaisesRegex(ValueError,"Ambiguous"):
            self.intake(CSV,manifest)

    def test_missing_calendar_day(self):
        manifest=evidence(CSV)
        manifest["calendar"].pop()
        with self.assertRaisesRegex(ValueError,"missing dates"):
            self.intake(CSV,manifest)

    def test_expired_and_late_identity(self):
        manifest=evidence(CSV)
        manifest["identity_mappings"][0]["end"]="2026-11-06"
        with self.assertRaisesRegex(ValueError,"Unverified"):
            self.intake(CSV,manifest)
        manifest=evidence(CSV)
        manifest["identity_mappings"][0]["available_at"]="2026-11-08T08:00:00+05:30"
        with self.assertRaisesRegex(ValueError,"late identity"):
            self.intake(CSV,manifest)


if __name__=="__main__":
    unittest.main()
