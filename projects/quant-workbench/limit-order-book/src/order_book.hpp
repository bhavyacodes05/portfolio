#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <list>
#include <stdexcept>
#include <map>
#include <optional>
#include <unordered_map>
#include <vector>

namespace lob {

using Id = std::uint64_t;
using Price = std::int64_t;
using Quantity = std::uint64_t;

enum class Side { buy, sell };
enum class Status { accepted, invalid_order, duplicate_id, unknown_order };

struct Order {
    Id id;
    Side side;
    Price price;
    Quantity quantity;
};

struct Trade {
    Id maker;
    Id taker;
    Price price;
    Quantity quantity;
    bool operator==(const Trade&) const = default;
};

struct Quote {
    Price price;
    Quantity quantity;
    bool operator==(const Quote&) const = default;
};

class OrderBook {
public:
    explicit OrderBook(std::size_t expected_live_orders = 0) {
        live_.reserve(expected_live_orders);
    }

    // Index entries contain queue iterators owned by this instance.
    OrderBook(const OrderBook&) = delete;
    OrderBook& operator=(const OrderBook&) = delete;

    Status submit(Order order, std::vector<Trade>& trades) {
        trades.clear();
        if (order.id == 0 || order.price <= 0 || order.quantity == 0 ||
            (order.side != Side::buy && order.side != Side::sell)) {
            return Status::invalid_order;
        }
        if (live_.contains(order.id)) {
            return Status::duplicate_id;
        }
        if (order.side == Side::buy) {
            cross(order, asks_, std::greater_equal<Price>{}, trades);
            rest_if_needed(order, bids_);
        } else {
            cross(order, bids_, std::less_equal<Price>{}, trades);
            rest_if_needed(order, asks_);
        }
        return Status::accepted;
    }

    Status cancel(Id id) {
        const auto found = live_.find(id);
        if (found == live_.end()) {
            return Status::unknown_order;
        }
        const auto [side, price, queue_position] = found->second;
        if (side == Side::buy) {
            remove(bids_, price, queue_position);
        } else {
            remove(asks_, price, queue_position);
        }
        live_.erase(found);
        return Status::accepted;
    }

    std::optional<Quote> best_bid() const { return best(bids_); }
    std::optional<Quote> best_ask() const { return best(asks_); }
    std::size_t live_orders() const { return live_.size(); }
    std::vector<Quote> bid_depth(std::size_t limit) const { return depth(bids_, limit); }
    std::vector<Quote> ask_depth(std::size_t limit) const { return depth(asks_, limit); }

private:
    using Queue = std::list<Order>;
    using Position = Queue::iterator;
    struct Location {
        Side side;
        Price price;
        Position position;
    };

    template <typename Book, typename Crosses>
    void cross(Order& incoming, Book& opposite, Crosses crosses,
               std::vector<Trade>& trades) {
        while (incoming.quantity > 0 && !opposite.empty()) {
            auto level = opposite.begin();
            if (!crosses(incoming.price, level->first)) {
                break;
            }
            auto& queue = level->second;
            auto& maker = queue.front();
            const auto filled = std::min(incoming.quantity, maker.quantity);
            trades.push_back({maker.id, incoming.id, maker.price, filled});
            incoming.quantity -= filled;
            maker.quantity -= filled;
            if (maker.quantity == 0) {
                live_.erase(maker.id);
                queue.pop_front();
                if (queue.empty()) {
                    opposite.erase(level);
                }
            }
        }
    }

    template <typename Book>
    void rest_if_needed(const Order& order, Book& book) {
        if (order.quantity == 0) {
            return;
        }
        auto [level, inserted] = book.try_emplace(order.price);
        try {
            auto position = level->second.insert(level->second.end(), order);
            try {
                live_.emplace(order.id, Location{order.side, order.price, position});
            } catch (...) {
                level->second.erase(position);
                throw;
            }
        } catch (...) {
            if (inserted) {
                book.erase(level);
            }
            throw;
        }
    }

    template <typename Book>
    static void remove(Book& book, Price price, Position position) {
        auto level = book.find(price);
        level->second.erase(position);
        if (level->second.empty()) {
            book.erase(level);
        }
    }

    template <typename Book>
    static std::optional<Quote> best(const Book& book) {
        if (book.empty()) {
            return std::nullopt;
        }
        return quote_at(*book.begin());
    }

    template <typename Book>
    static std::vector<Quote> depth(const Book& book, std::size_t limit) {
        std::vector<Quote> quotes;
        quotes.reserve(std::min(book.size(), limit));
        for (const auto& level : book) {
            if (quotes.size() == limit) {
                break;
            }
            quotes.push_back(quote_at(level));
        }
        return quotes;
    }

    template <typename Level>
    static Quote quote_at(const Level& level) {
        const auto& [price, queue] = level;
        Quantity total = 0;
        for (const auto& order : queue) {
            if (order.quantity > std::numeric_limits<Quantity>::max() - total) {
                throw std::overflow_error("quote quantity exceeds uint64 range");
            }
            total += order.quantity;
        }
        return {price, total};
    }

    std::map<Price, Queue, std::greater<Price>> bids_;
    std::map<Price, Queue> asks_;
    std::unordered_map<Id, Location> live_;
};

}  // namespace lob
