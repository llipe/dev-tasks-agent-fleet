# Graph Report - graph-repo  (2026-12-02)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 14 nodes · 17 edges · 4 communities (1 shown, 3 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `efdb5b6e`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- orders.py
- schema.sql
- Order

## God Nodes (most connected - your core abstractions)
1. `total()` - 4 edges
2. `Order` - 3 edges
3. `order_totals` - 3 edges
4. `orders` - 3 edges
5. `products` - 3 edges
6. `unit_price()` - 2 edges
7. `Order handling for the graph-workflow fixture.` - 1 edges
8. `Price rules for the graph-workflow fixture (test/integration/graph-…` - 1 edges

## Surprising Connections (you probably didn't know these)
- None detected - all connections are within the same source files.

## Import Cycles
- None detected.

## Communities (4 total, 3 thin omitted)

### Community 1 - "schema.sql"
Cohesion: 1.00
Nodes (3): order_totals, orders, products

## Knowledge Gaps
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Order` connect `Order` to `orders.py`?**
  _High betweenness centrality (0.103) - this node is a cross-community bridge._
- **Why does `total()` connect `orders.py` to `Order`?**
  _High betweenness centrality (0.081) - this node is a cross-community bridge._