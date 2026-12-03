// dependency-cruiser config (#334, spec #343, ADR-0035). PR CI runs it
// report-only; the guard in scripts/depcruise.sh blocks. Local: `cgs depcruise`
// from the repo root.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  // `no-circular` only. Boundary rules belong to the later /codebase-design
  // effort (#334).
  forbidden: [
    {
      name: "no-circular",
      comment: "An import cycle couples modules so that neither can change alone.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // typescript@7.0.2 is outside dependency-cruiser's supported range, and
    // without a parser it cruises 0 modules and passes. swc parses TS + TSX.
    // Revisit when TypeScript 7.1 is stable (#334).
    parser: "swc",
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
    },
  },
};
