// Fixture for scripts/depcruise.test.sh: the real config without
// `parser: "swc"`. dependency-cruiser still reads modules (141 when written),
// so only the guard's parser check catches it.
const base = require("../../../frontend/.dependency-cruiser.cjs");
const { parser: _parser, ...options } = base.options;
module.exports = { ...base, options };
