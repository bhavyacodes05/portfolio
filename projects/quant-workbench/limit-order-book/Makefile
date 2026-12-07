CXX ?= g++
CXXFLAGS ?= -std=c++20 -Wall -Wextra -Wpedantic -Wconversion -O3 -DNDEBUG
CPPFLAGS += -Isrc

.PHONY: all test sanitize clean
all: build/replay build/benchmark

build:
	mkdir -p $@

build/%: src/%.cpp src/order_book.hpp | build
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) $< -o $@

build/tests: tests/order_book_test.cpp src/order_book.hpp | build
	$(CXX) $(CPPFLAGS) $(CXXFLAGS) $< -o $@

test: build/tests
	./build/tests

sanitize: | build
	$(CXX) $(CPPFLAGS) -std=c++20 -Wall -Wextra -Wpedantic -O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer tests/order_book_test.cpp -o build/tests-sanitized
	./build/tests-sanitized

clean:
	rm -rf build
