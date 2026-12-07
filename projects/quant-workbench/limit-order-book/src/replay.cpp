#include "order_book.hpp"

#include <charconv>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>

namespace {
template <typename Number>
bool parse(std::string_view value, Number& number) {
    const auto result = std::from_chars(value.data(), value.data() + value.size(), number);
    return result.ec == std::errc{} && result.ptr == value.data() + value.size();
}
}

int main(int argc, char** argv) try {
    using namespace lob;
    const bool emit_depth = argc == 3 && std::string_view(argv[2]) == "--depth";
    if (argc != 2 && !emit_depth) {
        std::cerr << "Usage: replay <commands.txt> [--depth]\n";
        return 2;
    }
    std::ifstream input(argv[1]);
    if (!input) {
        std::cerr << "Cannot open " << argv[1] << '\n';
        return 2;
    }
    OrderBook book;
    std::vector<Trade> trades;
    std::string line;
    std::size_t line_number = 0;
    while (std::getline(input, line)) {
        ++line_number;
        std::istringstream fields(line);
        std::string command, id_text, side, price_text, qty_text, extra;
        if (!(fields >> command) || command.starts_with('#')) {
            continue;
        }
        Id id{};
        Price price{};
        Quantity quantity{};
        Status status{};
        trades.clear();
        bool valid = static_cast<bool>(fields >> id_text) && parse(id_text, id);
        if (valid && command == "ADD") {
            valid = static_cast<bool>(fields >> side >> price_text >> qty_text) &&
                (side == "B" || side == "S") && parse(price_text, price) &&
                parse(qty_text, quantity) && !(fields >> extra);
            if (valid) {
                status = book.submit({id, side == "B" ? Side::buy : Side::sell, price, quantity},
                                     trades);
            }
        } else if (valid && command == "CANCEL") {
            valid = !(fields >> extra);
            if (valid) {
                status = book.cancel(id);
            }
        } else {
            valid = false;
        }
        if (!valid) {
            std::cerr << "Malformed command at line " << line_number << '\n';
            return 2;
        }
        if (status != Status::accepted) {
            const char* reason = status == Status::invalid_order ? "invalid order" :
                status == Status::duplicate_id ? "duplicate live ID" : "unknown live ID";
            std::cout << "REJECT " << id << ' ' << reason << '\n';
        }
        for (const auto& trade : trades) {
            std::cout << "TRADE " << trade.maker << ' ' << trade.taker << ' '
                      << trade.price << ' ' << trade.quantity << '\n';
        }
    }
    if (input.bad()) {
        std::cerr << "Failed while reading " << argv[1] << '\n';
        return 2;
    }
    if (emit_depth) {
        std::cout << "LIVE " << book.live_orders() << '\n';
        for (const auto& quote : book.bid_depth(12)) {
            std::cout << "LEVEL B " << quote.price << ' ' << quote.quantity << '\n';
        }
        for (const auto& quote : book.ask_depth(12)) {
            std::cout << "LEVEL S " << quote.price << ' ' << quote.quantity << '\n';
        }
        return 0;
    }
    for (const auto& [label, quote] : {std::pair{"BID", book.best_bid()},
                                      std::pair{"ASK", book.best_ask()}}) {
        std::cout << label;
        if (quote) {
            std::cout << ' ' << quote->price << ' ' << quote->quantity;
        } else {
            std::cout << " EMPTY";
        }
        std::cout << '\n';
    }
} catch (const std::exception& error) {
    std::cerr << "Replay failed: " << error.what() << '\n';
    return 2;
}
