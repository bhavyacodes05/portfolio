# Quant Workbench

A local browser frontend for the C++20 limit order book and the Python SPY trend backtest. It runs both original engines, with separate tabs for market depth and research.

## Get the source

Clone or download this repository, then open `projects/quant-workbench`. The two engines also run independently: [C++20 order book](limit-order-book/) and [Python ETF backtest](etf-trend-backtest/). The workbench runs locally. It is not a hosted service or a live trading system.

## Start on Windows with WSL Ubuntu

Open PowerShell in the folder that contains `app.py`, then type `wsl`. Run these commands in Ubuntu:

```bash
sudo apt update
sudo apt install -y build-essential python3 python3-venv
python3 -m venv .venv
.venv/bin/python -m pip install -r etf-trend-backtest/requirements.txt
.venv/bin/python app.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser. On Linux with Python 3.11+, Make and a C++20 compiler, start from the virtual environment command. The launcher builds the replay binary if needed. If port 8000 is occupied, launch with `app.py --port 8001`.

The first backtest downloads and checks the pinned historical dataset. Subsequent runs reuse the saved copy. The interface is local and requires no API keys. Press Ctrl+C in the terminal to stop it.

## Try both projects

- **Order book:** The sample starts with four bid levels, four ask levels and two fills. Submit a buy at 101 with a quantity of 4 to trade against the best ask. Cancel order 2 to remove its remaining depth at 98. Use **Replay input** to edit and rerun the full command stream.
- **ETF backtest:** The default 2020–2024 holdout selects a 150-session moving average at a 5 bps cost. Hover over the equity chart to compare portfolio values. Change the dates or cost and rerun to see the impact on the fit and test metrics.

The order book screen replays the current command history through C++ and displays the top 12 levels per side. The backtest UI exposes cost and holdout controls, with parameter selection and accounting delegated to the Python project.

## Engine checks

```bash
make -C limit-order-book all test
(cd etf-trend-backtest && ../.venv/bin/python -m unittest discover -s tests -v)
```

Each engine folder retains its original README and benchmark or research results.
