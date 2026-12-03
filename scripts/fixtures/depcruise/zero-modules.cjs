// Fixture for scripts/depcruise.test.sh: the real config, narrowed to match
// no module, so dependency-cruiser reads 0 modules, as a broken parser does.
const base = require("../../../frontend/.dependency-cruiser.cjs");
module.exports = { ...base, options: { ...base.options, includeOnly: "^no-such-path/" } };
