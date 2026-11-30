import unittest

from research_evaluation import evaluate_ledger, forecast_metrics, strategy_comparison, alert_metrics, replacement_metrics

AS_OF = "2025-04-01T00:00:00+00:00"


def fixture(i=1, **changes):
    return {"mode":"fictional","partition":"outer","signal_id":str(i),"identity":"SIM-ONE",
            "source":"fixture","snapshot":"fixture-generation","configuration":"v1","return_definition":"price",
            "adjustment":"verified_adjusted_fixture","horizon":20,"verified":True,
            "cutoff":"2025-01-01T14:00:00+00:00","generated":"2025-01-01T15:00:00+00:00",
            "start":"2025-01-02T00:00:00+00:00","end":"2025-02-01T00:00:00+00:00",
            "available":"2025-02-01T01:00:00+00:00",**changes}


class ResearchEvaluationTests(unittest.TestCase):
    def ledger(self, rows):
        return evaluate_ledger(rows, AS_OF, "fictional")

    def test_chronology_partitions_and_pending(self):
        rows = self.ledger([fixture(1), fixture(2, feature_at="2025-01-02T00:00:00Z"),
            fixture(3, available="2025-04-02T00:00:00Z"), fixture(4, available=None),
            fixture(5, partition="training"), fixture(6, generated="2025-01-02T00:00:00Z"),
            fixture(7, available="2025-01-05T00:00:00Z"), fixture(8), fixture(8)])
        self.assertEqual([r["status"] for r in rows],["eligible","rejected","pending","rejected",
                         "excluded_partition","rejected","rejected","rejected","rejected"])
        self.assertEqual(rows[-1]["reason"], "DUPLICATE_SIGNAL")
        self.assertEqual(len(rows),9)

    def test_forecast_mae_rmse_direction_and_missing(self):
        ledger = self.ledger([fixture(1,prediction=.10,actual=.06),fixture(2,prediction=.10,actual=-.02),
                              fixture(3,prediction=.01,actual=None),fixture(4,prediction=0,actual=0)])
        result = forecast_metrics(ledger)
        self.assertEqual(result["n"],3)
        self.assertAlmostEqual(result["mae"], .16/3)
        self.assertAlmostEqual(result["rmse"], (.016/3)**.5)
        self.assertAlmostEqual(result["directional_accuracy"],2/3)
        self.assertAlmostEqual(result["classes"]["1"]["precision"],.5)
        self.assertAlmostEqual(result["classes"]["-1"]["recall"],0)

    def test_strategy_uses_common_path_and_deducts_costs(self):
        row = fixture(period="January", returns={"dynamic":.1,"benchmark":.05}, costs={"dynamic":.02,"benchmark":0})
        second = fixture(2, period="February", cutoff=row["cutoff"],generated=row["generated"],start=row["end"],
            end="2025-03-01T00:00:00Z",available="2025-03-02T00:00:00Z",
            returns={"dynamic":-.1,"benchmark":.02},costs={"dynamic":.01,"benchmark":0})
        ledger = self.ledger([row,second])
        result = strategy_comparison(ledger,["dynamic","benchmark"],["January","February"])
        self.assertAlmostEqual(result["metrics"]["dynamic"]["cumulative"],1.08*.89-1)
        self.assertAlmostEqual(result["metrics"]["dynamic"]["max_drawdown"],-.11)
        self.assertIsNone(result["metrics"]["dynamic"]["cagr"])
        self.assertEqual(strategy_comparison(ledger[:1],["dynamic","benchmark"],["January","February"])["status"],"unavailable")
        del row["returns"]["benchmark"]
        self.assertEqual(strategy_comparison(self.ledger([row,second]),["dynamic","benchmark"],["January","February"])["status"],"unavailable")

    def test_notifications_match_once_and_split_delivery_lead(self):
        alert = {"alert_id":"event-1","alert_at":"2025-01-01T15:00:00Z","delivered_at":"2025-01-08T00:00:00Z"}
        event = {"event_at":"2025-01-05T00:00:00Z"}
        rows = [fixture(1,**alert,**event),fixture(2,**alert,**event),
                fixture(3,identity="SIM-TWO",event_at=None,**{**alert,"alert_id":"event-2"}),
                fixture(4,identity="SIM-THREE",**event),fixture(5,identity="SIM-FOUR",event_at=None),
                fixture(6,identity="SIM-FIVE")]
        result = alert_metrics(self.ledger(rows))
        self.assertEqual([result[k] for k in ("tp","fp","fn","tn")],[1,1,1,1])
        self.assertEqual(result["precision"],.5)
        self.assertEqual(result["recall"],.5)
        self.assertEqual(result["f1"],.5)
        self.assertEqual(result["median_generation_lead_days"],3.375)
        self.assertEqual(result["median_delivery_lead_days"],-3)
        self.assertEqual({r["reason"] for r in result["rejected"]},
                         {"EVENT_STATUS_UNSPECIFIED","OVERLAPPING_OPPORTUNITY"})

    def test_replacement_keeps_worse_and_withheld_cases(self):
        data = {"held_return":.10,"candidate_return":.11,"switching_cost":.02,"frozen_universe":["SIM-TWO"],
                "candidate":"SIM-TWO","execution_eligible":True}
        result = replacement_metrics(self.ledger([fixture(1,**data),fixture(2,**{**data,"candidate":None})]))
        self.assertEqual(result["n"],1)
        self.assertEqual(result["withheld"],1)
        self.assertAlmostEqual(result["pairs"][0]["net_difference"],-.0122)

    def test_modes_determinism_and_prefix(self):
        old = fixture(1,prediction=.01,actual=.03)
        future = fixture(2, end="2025-05-02T00:00:00Z",available="2025-05-04T00:00:00Z",prediction=.01,actual=.5)
        self.assertEqual(forecast_metrics(self.ledger([old])),forecast_metrics(self.ledger([old,future])))
        self.assertEqual(self.ledger([old,future]),self.ledger([old,future]))
        self.assertEqual(forecast_metrics(evaluate_ledger([old],AS_OF))["status"],"unavailable")
        self.assertEqual(alert_metrics([])["status"],"unavailable")
        self.assertEqual(replacement_metrics([])["status"],"unavailable")


if __name__ == "__main__":
    unittest.main()
