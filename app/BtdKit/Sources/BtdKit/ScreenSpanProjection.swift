import Foundation

extension ScreenSpan {
    /// See the screen-time projection contract in docs/PRODUCT.md.
    static func projected(_ spans: [ActivitySpan], from lowerBound: Double, to upperBound: Double) -> [ScreenSpan] {
        let ordered = spans.enumerated().map { index, span in
            var value = ScreenSpan(span)
            if value.start.isFinite && value.end.isFinite {
                value.start = max(value.start, lowerBound)
                value.end = min(value.end, upperBound)
            }
            return (index: index, span: value)
        }.sorted { lhs, rhs in
            if !lhs.span.start.isFinite || !rhs.span.start.isFinite {
                if lhs.span.start.isFinite != rhs.span.start.isFinite { return lhs.span.start.isFinite }
                return lhs.index < rhs.index
            }
            return lhs.span.start == rhs.span.start ? lhs.index < rhs.index : lhs.span.start < rhs.span.start
        }
        var normalized: [ScreenSpan] = []
        var coveredUntil = lowerBound
        for item in ordered {
            var span = item.span
            guard span.start.isFinite && span.end.isFinite else {
                normalized.append(span)
                continue
            }
            span.start = max(span.start, coveredUntil)
            guard span.end > span.start else { continue }
            normalized.append(span)
            coveredUntil = span.end
        }
        return normalized
    }
}
