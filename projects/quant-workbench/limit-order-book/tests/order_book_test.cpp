#include "order_book.hpp"

#include <cstdlib>
#include <iostream>
#include <limits>
#include <string_view>

using namespace lob;

#define CHECK(...) do { if (!(__VA_ARGS__)) { std::cerr << __FILE__ << ':' << __LINE__ \
    << " failed: " << #__VA_ARGS__ << '\n'; std::exit(1); } } while (false)

int main() {
    std::size_t passed = 0;
    auto test = [&](std::string_view name, auto scenario) {
        OrderBook book;
        std::vector<Trade> trades;
        auto add = [&](Id id, Side side, Price price, Quantity quantity) {
            return book.submit({id, side, price, quantity}, trades);
        };
        scenario(book, trades, add);
        ++passed;
        std::cout << "PASS " << name << '\n';
    };

    test("empty book", [](auto& b, auto&, auto&) {
        CHECK(!b.best_bid() && !b.best_ask() && b.live_orders() == 0);
    });
    test("noncrossing orders", [](auto& b, auto& t, auto add) {
        CHECK(add(1, Side::buy, 99, 5) == Status::accepted);
        CHECK(add(2, Side::sell, 101, 4) == Status::accepted && t.empty());
        CHECK(b.best_bid() == Quote{99, 5} && b.best_ask() == Quote{101, 4});
    });
    test("ask price priority", [](auto& b, auto& t, auto add) {
        add(1, Side::sell, 103, 2);
        add(2, Side::sell, 102, 3);
        add(3, Side::buy, 103, 3);
        CHECK(t == std::vector<Trade>{{2, 3, 102, 3}});
        CHECK(b.best_ask() == Quote{103, 2});
    });
    test("bid price priority", [](auto& b, auto& t, auto add) {
        add(1, Side::buy, 98, 2);
        add(2, Side::buy, 99, 3);
        add(3, Side::sell, 98, 3);
        CHECK(t == std::vector<Trade>{{2, 3, 99, 3}});
        CHECK(b.best_bid() == Quote{98, 2});
    });
    test("FIFO and partial maker", [](auto& b, auto& t, auto add) {
        add(1, Side::sell, 100, 3);
        add(2, Side::sell, 100, 4);
        add(3, Side::buy, 100, 5);
        CHECK(t == std::vector<Trade>{{1, 3, 100, 3}, {2, 3, 100, 2}});
        CHECK(b.best_ask() == Quote{100, 2});
    });
    test("taker remainder rests", [](auto& b, auto& t, auto add) {
        add(1, Side::sell, 100, 3);
        add(2, Side::buy, 101, 8);
        CHECK(t == std::vector<Trade>{{1, 2, 100, 3}});
        CHECK(!b.best_ask() && b.best_bid() == Quote{101, 5});
    });
    test("cancel middle preserves FIFO", [](auto& b, auto& t, auto add) {
        for (Id id : {1, 2, 3}) add(id, Side::buy, 100, 1);
        CHECK(b.cancel(2) == Status::accepted);
        add(4, Side::sell, 100, 2);
        CHECK(t == std::vector<Trade>{{1, 4, 100, 1}, {3, 4, 100, 1}});
        CHECK(!b.best_bid());
    });
    test("cancel last restores next price", [](auto& b, auto&, auto add) {
        add(1, Side::sell, 101, 1);
        add(2, Side::sell, 102, 2);
        CHECK(b.cancel(1) == Status::accepted && b.best_ask() == Quote{102, 2});
    });
    test("unknown cancellation", [](auto& b, auto&, auto&) {
        CHECK(b.cancel(42) == Status::unknown_order);
    });
    test("invalid orders", [](auto& b, auto& t, auto add) {
        CHECK(add(0, Side::buy, 10, 1) == Status::invalid_order);
        CHECK(add(1, Side::buy, -1, 1) == Status::invalid_order);
        CHECK(add(1, Side::buy, 10, 0) == Status::invalid_order);
        CHECK(add(1, static_cast<Side>(9), 10, 1) == Status::invalid_order);
        CHECK(t.empty() && b.live_orders() == 0);
    });
    test("duplicate live ID and reuse", [](auto& b, auto& t, auto add) {
        add(7, Side::buy, 10, 2);
        CHECK(add(7, Side::sell, 9, 1) == Status::duplicate_id && t.empty());
        CHECK(b.best_bid() == Quote{10, 2});
        CHECK(b.cancel(7) == Status::accepted);
        CHECK(add(7, Side::sell, 9, 1) == Status::accepted);
    });
    test("filled order cannot be cancelled", [](auto& b, auto& t, auto add) {
        add(1, Side::sell, 10, 1);
        add(2, Side::buy, 10, 1);
        CHECK(t.size() == 1 && b.live_orders() == 0);
        CHECK(b.cancel(1) == Status::unknown_order && b.cancel(2) == Status::unknown_order);
    });
    test("trade output resets each submit", [](auto&, auto& t, auto add) {
        add(1, Side::sell, 10, 1);
        add(2, Side::buy, 10, 1);
        CHECK(t.size() == 1);
        add(3, Side::buy, 9, 1);
        CHECK(t.empty());
    });
    test("oversized aggregate quote", [](auto& b, auto&, auto add) {
        add(1, Side::buy, 99, std::numeric_limits<Quantity>::max());
        add(2, Side::buy, 99, 1);
        bool thrown = false;
        try { (void)b.best_bid(); } catch (const std::overflow_error&) { thrown = true; }
        CHECK(thrown);
    });
    std::cout << passed << " tests passed\n";
}
