import unittest
from unittest.mock import patch

import numpy as np

import regime_model


def feature_rows(count):
    return [
        {"month": f"{2000 + i // 12}-{1 + i % 12:02}", "nifty_1m_return": (i % 4) / 10,
         "nifty_12m_return": (i % 5) / 10, "realized_volatility": (i % 7) / 10}
        for i in range(count)
    ]


class RegimeTests(unittest.TestCase):
    def test_prefix_invariance_with_future_feature_and_extreme(self):
        prefix = feature_rows(24)
        future = [{"month": "2002-01", "nifty_1m_return": 9999, "india_vix_level": 99}]
        expected = regime_model.walk_forward(prefix, min_train=16, n_clusters=3)
        extended = regime_model.walk_forward(prefix + future, min_train=16, n_clusters=3)
        self.assertIsNotNone(expected[-1])
        self.assertEqual(expected, extended[:len(prefix)])
        self.assertEqual(expected, regime_model.walk_forward(prefix, min_train=16, n_clusters=3))

    def test_fold_withholds_leading_missing_and_scales_on_training_only(self):
        rows = feature_rows(8)
        for row in rows[:2]:
            row["nifty_1m_return"] = None
        names, indices, train, held = regime_model.preprocess_fold(rows, 7)
        self.assertEqual(list(indices), list(range(2, 7)))
        self.assertTrue(np.allclose(train.mean(axis=0), 0))
        rows[7]["nifty_1m_return"] = 999
        _, _, updated, changed = regime_model.preprocess_fold(rows, 7)
        np.testing.assert_array_equal(train, updated)
        self.assertNotEqual(held[names.index("nifty_1m_return")], changed[names.index("nifty_1m_return")])

    def test_identity_swap_and_three_cycle(self):
        for raw, expected in (([0, 1, 2], [0, 1, 2]), ([1, 0, 2], [1, 0, 2]),
                              ([2, 0, 1], [1, 2, 0])):
            actual = regime_model.align_components([2, 4, 7], raw, {2: 0, 4: 1, 7: 2}, 3)
            np.testing.assert_array_equal(actual, expected)

    def test_successive_refits_retain_scored_positions_and_permute_once(self):
        class Mixture:
            def __init__(self, **_):
                pass

            def fit(self, rows):
                self.count = len(rows)

            def predict(self, _):
                return np.array({3: [0, 1, 2], 4: [2, 0, 1, 2], 5: [2, 0, 1, 2, 0]}[self.count])

            def predict_proba(self, _):
                return np.array([[0.8, 0.1, 0.1]])

        histories = []
        original_align = regime_model.align_components

        def capture(indices, labels, history, count):
            histories.append(history.copy())
            return original_align(indices, labels, history, count)

        with patch.object(regime_model, "GaussianMixture", Mixture), patch.object(
            regime_model, "align_components", side_effect=capture
        ):
            output = regime_model.walk_forward(feature_rows(6), min_train=3, n_clusters=3)
        self.assertEqual([row["stable_id"] for row in output[3:]], [0, 1, 1])
        np.testing.assert_allclose(output[4]["posterior"], [0.1, 0.8, 0.1])
        self.assertEqual(histories[1][3], 0)
        self.assertEqual(histories[2][4], 1)
        self.assertTrue(all(np.isclose(sum(row["posterior"]), 1) for row in output[3:]))

    def test_volatility_role_and_missing_outcomes(self):
        rows = [dict(nifty_12m_return=i, realized_volatility=10 - i) for i in range(4)]
        labels = regime_model.economic_labels(rows, list(range(4)), list(range(4)), 4)
        self.assertEqual(labels[0], "High Volatility / Risk-Off")
        self.assertEqual(len(labels), len(set(labels.values())))
        self.assertFalse(regime_model.cluster_separation([None] * 4, list(range(4)))["available"])
        diagnostic = regime_model.cluster_separation([0.01, 0.02, 0.10, 0.15], [0, 0, 1, 1])
        self.assertEqual(diagnostic["group_counts"], {"0": 2, "1": 2})
        self.assertEqual((diagnostic["df_between"], diagnostic["df_within"]), (1, 2))


if __name__ == "__main__":
    unittest.main()
