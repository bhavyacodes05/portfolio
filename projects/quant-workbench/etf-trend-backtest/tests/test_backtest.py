from pathlib import Path
import tempfile
import unittest

import numpy as np
import pandas as pd

from backtest import cohorts, execution_frame, fit, load_prices, metrics, simulate


class BacktestTests(unittest.TestCase):
    def setUp(self):
        self.dates = pd.date_range("2024-01-01", periods=6)
        self.prices = pd.Series([100, 110, 121, 80, 70, 80], index=self.dates)

    def test_signal_executes_at_following_close(self):
        frame = execution_frame(self.prices, 2)
        self.assertTrue(np.isnan(frame.iloc[1]["position"]))
        self.assertEqual(frame.iloc[2]["position"], 1)
        self.assertAlmostEqual(frame.iloc[2]["asset_return"], 80 / 121 - 1)
        self.assertEqual(frame.iloc[3]["position"], 1)
        self.assertEqual(frame.iloc[4]["position"], 0)

    def test_future_prices_cannot_change_past_positions(self):
        altered = self.prices.copy()
        altered.iloc[4:] *= 10
        expected = execution_frame(self.prices, 2)["position"].iloc[:5]
        actual = execution_frame(altered, 2)["position"].iloc[:5]
        pd.testing.assert_series_equal(expected, actual)

    def test_training_discards_return_crossing_split(self):
        train, test = cohorts(execution_frame(self.prices, 2), "2024-01-05")
        self.assertEqual(list(train.index), [self.dates[2]])
        self.assertEqual(list(test.index), [self.dates[4]])
        self.assertLess(train["valuation_date"].max(), self.dates[4])

    def test_training_choice_ignores_held_out_prices(self):
        dates = pd.bdate_range("2020-01-01", periods=260)
        prices = pd.Series(100 * np.exp(np.linspace(0, 0.5, 260) +
                                         np.sin(np.arange(260) / 7) / 12), index=dates)
        split = str(dates[180].date())
        altered = prices.copy()
        altered.loc[split:] *= 0.5
        original = {w: execution_frame(prices, w) for w in (20, 40)}
        changed = {w: execution_frame(altered, w) for w in (20, 40)}
        self.assertEqual(fit(original, split, 5)[0], fit(changed, split, 5)[0])
        pd.testing.assert_frame_equal(fit(original, split, 5)[1], fit(changed, split, 5)[1])

    def test_cost_on_entry_exit_and_initial_drawdown(self):
        input_frame = pd.DataFrame({"position": [1.0, 1.0, 0.0], "asset_return": [0, 0, 0]})
        result = simulate(input_frame, 10)
        np.testing.assert_allclose(result["net"], [-0.001, 0, -0.001])
        self.assertEqual(metrics(result)["turnover"], 2.0)
        self.assertAlmostEqual(metrics(result)["max_drawdown"], 0.999**2 - 1)

    def test_buy_and_hold_pays_one_entry(self):
        input_frame = pd.DataFrame({"position": [1.0, 1.0], "asset_return": [0.1, 0.1]})
        result = simulate(input_frame, 10)
        self.assertEqual(result["turnover"].tolist(), [1.0, 0.0])
        self.assertAlmostEqual(result.iloc[-1]["equity"], 0.999 * 1.1**2)

    def test_invalid_dates_and_prices_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "prices.csv"
            path.write_text("Date,SPY\n2024-01-01,100\n2024-01-01,110\n")
            with self.assertRaisesRegex(ValueError, "unique"):
                load_prices(path, "SPY", "2024-01-10")
            path.write_text("Date,SPY\n2024-01-01,0\n")
            with self.assertRaisesRegex(ValueError, "positive"):
                load_prices(path, "SPY", "2024-01-10")


if __name__ == "__main__":
    unittest.main()
