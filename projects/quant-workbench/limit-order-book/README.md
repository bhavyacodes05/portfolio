# C++20 Limit Order Book

A single-symbol matching engine for quant developer, market data, and trading systems portfolios. It takes a replayable stream of limit orders and cancellations, matches the best available price before later price levels, and fills equal-priced orders in arrival order. Trades use the resting order's price.

## Build and run

Requires GNU Make and a C++20 compiler. On Windows, run these commands in WSL.

```sh
make all test
./build/replay data/example.txt
./build/benchmark
make sanitize
```

The sample prints two trades at 101 ticks, an unknown-cancel rejection, and a final ask of 2 units at 101. Input commands are `ADD id B|S price_ticks quantity` and `CANCEL id`. Prices and quantities must be positive integers. IDs are unique among live orders and may be reused after a fill or cancellation. Malformed input stops the replay with the line number.

## Data structures

Each side holds an ordered map of price levels. A level uses a linked list for FIFO and stable order iterators. A hash index locates the resting order by ID. Cancellation does an expected constant-time ID lookup, a logarithmic price-level lookup, and constant-time queue unlinking. Best-price lookup uses the first map element. Quoting its aggregate quantity scans the orders at that level. An incoming order loops over the makers it fills and removes empty levels as it goes.

The engine is single-threaded and processes events in sequence. The CLI is for offline replay. File parsing and console output run outside the benchmark. The engine does not model venue-specific rules, market orders, order amendments, network I/O, or exchange queue position. A thrown allocation error ends the replay, since a multi-fill event can already have removed earlier makers.

## Benchmark

The harness builds a seeded stream of 100,000 synthetic events with resting orders, crossing orders and cancellation requests. After a warm-up per variant, it runs three measured replays per variant and alternates their order. The reserved variant pre-sizes the live-order hash index to 50,000 entries before the timer starts. Both variants produce the same status and trade digest, trade count and final live-order count.

| Variant | Median events/s | Median p50 | Median p99 |
| --- | ---: | ---: | ---: |
| Default index | 4.90 million | 87 ns | 212 ns |
| Reserved index | 6.09 million | 75 ns | 176 ns |

These are medians across three runs from [benchmark.csv](results/benchmark.csv), measured on Linux x86-64 with an Intel Xeon Platinum 8573C and GCC 14.2.0 using the Makefile release flags. The timed loop includes clock reads, checksum work and sample collection. Per-event measurements time the matching or cancellation call plus clock overhead. Observed tail latency depends on the workload, system scheduling and allocation behavior. Use the CSV raw runs to see run-to-run variation. Reservation trades upfront bucket memory for fewer opportunities to resize during the replay. This experiment isolates that code change without attributing every timing difference to a specific hardware event.

**Interview walkthrough.** Trace one partial fill and one cancellation from the sample. Explain why the ID index stores stable iterators, where its complexity still depends on the price map, and why this local p99 does not measure network latency.
