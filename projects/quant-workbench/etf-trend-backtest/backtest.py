"""Train a moving-average rule and evaluate it once on a held-out period."""

import argparse
import hashlib
from pathlib import Path

import matplotlib
import numpy as np
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt

WINDOWS = (50, 100, 150, 200)
ANNUAL_SESSIONS = 252


def load_prices(path: Path, column: str, end: str) -> pd.Series:
    frame = pd.read_csv(path, parse_dates=["Date"])
    index = pd.DatetimeIndex(frame["Date"])
    if index.hasnans or index.has_duplicates or not index.is_monotonic_increasing:
        raise ValueError("Dates must be valid, unique, and increasing.")
    prices = pd.Series(pd.to_numeric(frame[column], errors="raise").to_numpy(), index=index)
    prices = prices.loc[:end]
    if prices.empty or not np.isfinite(prices).all() or (prices <= 0).any():
        raise ValueError("Every price in the study window must be finite and positive.")
    return prices


def execution_frame(prices: pd.Series, window: int) -> pd.DataFrame:
    average = prices.rolling(window, min_periods=window).mean()
    signal = (prices > average).astype(float).where(average.notna())
    return pd.DataFrame({
        "position": signal.shift(1),
        "asset_return": prices.shift(-1).div(prices).sub(1),
        "valuation_date": prices.index.to_series().shift(-1),
    })


def simulate(frame: pd.DataFrame, cost_bps: float) -> pd.DataFrame:
    position = frame["position"]
    previous = position.shift(fill_value=0.0)
    turnover = (position - previous).abs()
    gross = position * frame["asset_return"]
    net = (1 - turnover * cost_bps / 10_000) * (1 + gross) - 1
    return frame.assign(turnover=turnover, gross=gross, net=net, equity=(1 + net).cumprod())


def metrics(run: pd.DataFrame) -> dict:
    returns = run["net"]
    equity = run["equity"]
    sigma = returns.std(ddof=1)
    peak = equity.cummax().clip(lower=1.0)
    return {
        "sessions": len(run),
        "total_return": equity.iloc[-1] - 1,
        "cagr": equity.iloc[-1] ** (ANNUAL_SESSIONS / len(run)) - 1,
        "sharpe": np.sqrt(ANNUAL_SESSIONS) * returns.mean() / sigma if sigma > 0 else np.nan,
        "max_drawdown": (equity / peak - 1).min(),
        "turnover": run["turnover"].sum(),
        "exposure": run["position"].mean(),
    }


def cohorts(frame: pd.DataFrame, split: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    boundary = pd.Timestamp(split)
    train = frame.loc[frame["valuation_date"] < boundary].dropna()
    test = frame.loc[frame.index >= boundary].dropna()
    return train, test


def fit(frames: dict, split: str, cost_bps: float) -> tuple[int, pd.DataFrame]:
    common_start = max(frame["position"].first_valid_index() for frame in frames.values())
    scores = []
    for window, frame in frames.items():
        train, _ = cohorts(frame.loc[common_start:], split)
        if len(train) < 60:
            raise ValueError("At least 60 training returns after the shared warm-up are needed.")
        scores.append({"window": window, **metrics(simulate(train, cost_bps))})
    candidates = pd.DataFrame(scores).sort_values("window").set_index("window")
    if candidates["sharpe"].isna().all():
        raise ValueError("No candidate has a defined training Sharpe.")
    return int(candidates["sharpe"].idxmax()), candidates


def save_plot(runs: dict, destination: Path) -> None:
    fig, ax = plt.subplots(figsize=(8.8, 4.6), layout="constrained")
    for label, run in runs.items():
        values = pd.Series(run["equity"].to_numpy(), index=run["valuation_date"])
        start = pd.Series([1.0], index=[run.index[0]])
        ax.plot(pd.concat([start, values]), label=label, linewidth=1.8)
    ax.set(title="Held-out growth of $1", ylabel="Portfolio value")
    ax.grid(alpha=0.2)
    ax.legend(loc="upper left")
    fig.savefig(destination, dpi=160)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=Path("data/daily_adjclose.csv"))
    parser.add_argument("--symbol", default="SPY", help="Adjusted-close column name")
    parser.add_argument("--split", default="2020-01-01")
    parser.add_argument("--end", default="2024-12-31")
    parser.add_argument("--cost-bps", type=float, default=5.0)
    parser.add_argument("--out", type=Path, default=Path("out"))
    args = parser.parse_args()

    if not 0 <= args.cost_bps < 10_000:
        parser.error("cost-bps must be in [0, 10000).")
    prices = load_prices(args.csv, args.symbol, args.end)
    if len(prices) <= max(WINDOWS):
        parser.error(f"Provide more than {max(WINDOWS)} prices.")
    frames = {window: execution_frame(prices, window) for window in WINDOWS}
    selected, scorecard = fit(frames, args.split, args.cost_bps)
    _, held_out = cohorts(frames[selected], args.split)
    if len(held_out) < 60:
        parser.error("At least 60 held-out returns are needed.")
    buy_hold = held_out.assign(position=1.0)
    cost_levels = sorted({0.0, args.cost_bps, 10.0, 25.0})
    rows = []
    for cost in cost_levels:
        for name, frame in [("trend", held_out), ("buy_and_hold", buy_hold)]:
            rows.append({"strategy": name, "cost_bps": cost, **metrics(simulate(frame, cost))})
    summary = pd.DataFrame(rows)

    args.out.mkdir(parents=True, exist_ok=True)
    scorecard.to_csv(args.out / "training_scores.csv", float_format="%.8f")
    summary.to_csv(args.out / "holdout_metrics.csv", index=False, float_format="%.8f")
    trend = simulate(held_out, args.cost_bps)
    benchmark = simulate(buy_hold, args.cost_bps)
    save_plot({f"{selected}-day trend": trend, f"{args.symbol} buy and hold": benchmark},
              args.out / "equity.png")
    curve = pd.DataFrame({
        "date": trend["valuation_date"].to_numpy(),
        "trend": trend["equity"].to_numpy(),
        "benchmark": benchmark["equity"].to_numpy(),
    })
    initial = pd.DataFrame({"date": [held_out.index[0]], "trend": [1.0], "benchmark": [1.0]})
    pd.concat([initial, curve], ignore_index=True).to_csv(
        args.out / "equity.csv", index=False, float_format="%.8f")
    digest = hashlib.sha256(args.csv.read_bytes()).hexdigest()
    notes = [
        f"Input SHA-256: {digest}",
        f"Input range used: {prices.index[0].date()} to {prices.index[-1].date()}",
        f"Selected training window: {selected} trading sessions",
        f"Held-out period: {held_out.index[0].date()} close to "
        f"{held_out['valuation_date'].iloc[-1].date()} close",
        f"Base cost: {args.cost_bps:g} bps per unit of turnover",
    ]
    (args.out / "run.txt").write_text("\n".join(notes) + "\n", encoding="utf-8")
    print("\n".join(notes))
    print(summary.to_string(index=False, float_format=lambda n: f"{n:.4f}"))


if __name__ == "__main__":
    main()
