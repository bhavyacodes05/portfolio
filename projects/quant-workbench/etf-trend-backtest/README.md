# SPY Moving Average Backtest

A reproducible research project for quantitative research and trading interviews. It tests whether a long-or-cash moving-average rule delivers better risk-adjusted returns than buy-and-hold on a chronological SPY holdout.

## Reproduce the study

Requires Python 3.11 or newer and internet access for dependencies and the pinned data source. On Windows, use `.venv\Scripts\activate` or run in WSL.

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python download_data.py
python -m unittest discover -s tests -v
python backtest.py
```

The download pins a source commit and checks the data hash. To use an existing dataset, run `python backtest.py --csv /path/to/prices.csv --symbol SPY`. The CSV must have a `Date` column of unique ascending dates and a positive, finite adjusted-close column named for the selected symbol.

## Study design

- Use daily SPY adjusted closes from 2 January 2004 to 31 December 2024. The input is a third-party mirror of yfinance data. [Pinned dataset and provenance](https://github.com/manisahni/marketdata/tree/05fee83dc091e75cd27d03bd813432298246c4a9)
- At close t, compare the adjusted close with the trailing moving average. Enter or exit at close t+1. The position then earns the close-to-close return from t+1 to t+2. A test confirms that future prices cannot alter historical positions.
- Pick one of 50, 100, 150 or 200 sessions by highest net training Sharpe, with a shared warm-up and 5 basis points per unit of turnover. Exclude the return crossing the split. Keep the selected window fixed on the holdout from 2 January 2020 close through 31 December 2024 close.
- Both strategy and benchmark start from cash and pay the same entry cost. Results are marked to market at the last close without a forced exit. Sharpe uses 252 sessions and a zero risk-free rate. Cash earns zero. The cost model is flat and excludes taxes, liquidity limits and separate bid-ask or market-impact models.

## Held-out results

The training period selected **150 sessions**. At 5 bps per unit of turnover:

| Metric | Trend rule | SPY buy-and-hold |
| --- | ---: | ---: |
| Annualized return | 13.14% | 14.27% |
| Annualized Sharpe | 1.01 | 0.74 |
| Maximum drawdown | -18.21% | -33.72% |
| Total one-way turnover | 33× | 1× |
| Average time invested | 78.52% | 100.00% |

The trend rule had higher Sharpe and shallower drawdown with a lower annualized return. At 25 bps, its annualized return dropped to 11.65%. These results cover one ETF and one holdout, and reduced equity exposure may explain part of the drawdown improvement. A follow-up could compare the rule with a constant-exposure benchmark and repeat the same protocol over a broader ETF set.

See the [equity chart](results/equity.png), [training scores](results/training_scores.csv), [holdout and cost metrics](results/holdout_metrics.csv), and [run provenance](results/run.txt).

**Interview walkthrough.** Trace a signal through its next-close fill and return. Explain which rows the fit can see, how costs affect the conclusion, and what evidence you would need to generalize beyond SPY.
