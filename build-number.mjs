// Builds are numbered by the second they are made in, counted from the start of
// 2026: of two that were made on different machines, the higher is the later.
// It is always above the last one made here (build-number.txt), even if the
// clock has been put back since.
const START = Date.UTC(2026, 0, 1);
export const numberAfter = (last, now = Date.now()) => Math.max(Math.floor((now - START) / 1000), last + 1);
