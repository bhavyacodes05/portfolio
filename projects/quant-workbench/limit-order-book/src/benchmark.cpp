#include "order_book.hpp"

#include <array>
#include <chrono>
#include <iomanip>
#include <iostream>
#include <random>
#include <stdexcept>
#include <string_view>

namespace {
using namespace lob;
using Clock = std::chrono::steady_clock;

struct Event {
    Order order;
    bool cancel;
};

std::vector<Event> workload() {
    std::mt19937 rng(42);
    std::vector<Event> events;
    events.reserve(100'000);
    Id next_id = 1;
    for (int cycle = 0; cycle < 100; ++cycle) {
        const auto first_id = next_id;
        for (int i = 0; i < 700; ++i) {
            const bool buy = i % 2 == 0;
            const Price distance = rng() % 16;
            events.push_back({{next_id++, buy ? Side::buy : Side::sell,
                              buy ? 999 - distance : 1001 + distance, 1 + rng() % 8}, false});
        }
        for (int i = 0; i < 150; ++i) {
            events.push_back({{next_id++, i % 2 == 0 ? Side::buy : Side::sell,
                              i % 2 == 0 ? 1016 : 984, 3 + rng() % 8}, false});
        }
        for (int i = 0; i < 150; ++i) {
            events.push_back({{first_id + rng() % 700, Side::buy, 0, 0}, true});
        }
    }
    return events;
}

struct Run {
    double operations_per_second;
    long long p50_ns;
    long long p99_ns;
    std::uint64_t digest;
    std::size_t trades;
    std::size_t live;
};

Run measure(const std::vector<Event>& events, std::size_t expected_live) {
    OrderBook book(expected_live);
    std::vector<Trade> trades;
    trades.reserve(16);
    std::vector<long long> elapsed;
    elapsed.reserve(events.size());
    std::uint64_t digest = 0;
    std::size_t trade_count = 0;
    const auto mix = [&digest](std::uint64_t value) { digest = digest * 31 + value; };
    const auto batch_start = Clock::now();
    for (const auto& event : events) {
        trades.clear();
        const auto start = Clock::now();
        const auto status = event.cancel ? book.cancel(event.order.id) :
            book.submit(event.order, trades);
        const auto end = Clock::now();
        elapsed.push_back(std::chrono::duration_cast<std::chrono::nanoseconds>(end - start).count());
        mix(static_cast<std::uint64_t>(status));
        trade_count += trades.size();
        for (const auto& trade : trades) {
            mix(trade.maker);
            mix(trade.taker);
            mix(static_cast<std::uint64_t>(trade.price));
            mix(trade.quantity);
        }
    }
    const auto seconds = std::chrono::duration<double>(Clock::now() - batch_start).count();
    std::sort(elapsed.begin(), elapsed.end());
    const auto percentile = [&](std::size_t pct) {
        return elapsed[(pct * elapsed.size() + 99) / 100 - 1];
    };
    return {static_cast<double>(events.size()) / seconds, percentile(50), percentile(99),
            digest, trade_count, book.live_orders()};
}

void print(std::string_view name, int rep, const Run& run) {
    std::cout << name << ',' << rep << ',' << std::fixed << std::setprecision(0)
              << run.operations_per_second << ',' << run.p50_ns << ',' << run.p99_ns << ','
              << run.digest << ',' << run.trades << ',' << run.live << '\n';
}
}

int main() {
    const auto events = workload();
    constexpr std::size_t reserve = 50'000;
    (void)measure(events, 0);
    (void)measure(events, reserve);
    std::cout << "variant,run,events_per_second,p50_ns,p99_ns,digest,trades,live_orders\n";
    for (int rep = 1; rep <= 3; ++rep) {
        Run baseline{}, reserved{};
        if (rep % 2 == 1) {
            baseline = measure(events, 0);
            reserved = measure(events, reserve);
        } else {
            reserved = measure(events, reserve);
            baseline = measure(events, 0);
        }
        if (baseline.digest != reserved.digest || baseline.trades != reserved.trades ||
            baseline.live != reserved.live) {
            throw std::logic_error("The variants produced different replay results");
        }
        print("default_index", rep, baseline);
        print("reserved_index", rep, reserved);
    }
}
