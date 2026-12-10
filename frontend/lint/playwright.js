// Local Oxlint plugin: the 5 Playwright test-hygiene rules (#335, #363,
// ADR-0035). It replaces `eslint-plugin-playwright`, whose `eslint` peer put
// 60 unused packages in `bun.lock`.
//
// Limits (accepted in #335): the rules know only the plain `test` forms that
// `e2e/` uses, not test aliases or `test.extend` fixtures. If `e2e/` starts to
// use either one, extend the rules and their tests first.
import { definePlugin, defineRule } from "vite-plus/lint/plugins";

/** The value of a static string: `"b"` or `` `b` `` (no substitutions). */
function staticString(node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return undefined;
}

/** The name of a member property: `a.b`, `a["b"]` and `` a[`b`] `` give "b". */
function propertyName(member) {
  const p = member.property;
  if (!member.computed && p.type === "Identifier") return p.name;
  return staticString(p) ?? "";
}

/** The innermost identifier of a callee: `a.b(c).d` gives `a`. */
function rootIdentifier(node) {
  let n = node;
  while (n.type === "MemberExpression" || n.type === "CallExpression") {
    n = n.type === "MemberExpression" ? n.object : n.callee;
  }
  return n.type === "Identifier" ? n.name : "";
}

/** The last name in a member chain: `a.b.c` gives "c", `a` gives "a". */
function lastName(node) {
  if (node.type === "MemberExpression") return propertyName(node);
  if (node.type === "CallExpression") return lastName(node.callee);
  return node.type === "Identifier" ? node.name : "";
}

// Upstream `isPageMethod`: the object is `page`/`frame`, `xPage`/`xFrame`,
// or a `page`/`frame` property (any `Page`/`Frame` property of `this`).
const PAGE_FULL = /(^(page|frame)|(Page|Frame)$)/;
const PAGE_PREFIX = /^(page|frame)/;

/** True if `call` is `<page>.<method>(…)`. */
function isPageMethod(call, method) {
  const callee = call.callee;
  if (callee.type !== "MemberExpression" || propertyName(callee) !== method) {
    return false;
  }
  const obj = callee.object;
  if (obj.type === "MemberExpression") {
    const pattern = obj.object.type === "ThisExpression" ? PAGE_FULL : PAGE_PREFIX;
    return pattern.test(propertyName(obj));
  }
  return PAGE_FULL.test(lastName(obj));
}

/**
 * The member nodes of a `test` call's callee, or `undefined` if `call` is not
 * one. `test.describe.only(…)` gives the `describe` and `only` members;
 * `test(…)` gives none.
 */
function testMembers(call) {
  const members = [];
  let n = call.callee;
  while (n.type === "MemberExpression") {
    members.unshift(n);
    n = n.object;
  }
  return n.type === "Identifier" && n.name === "test" ? members : undefined;
}

// The annotations that keep a `test.<a>(title, body)` call a test.
const TEST_ANNOTATIONS = new Set(["only", "skip", "fixme"]);

/**
 * True if `call` declares a test: `test(title, body)`, `test.only(…)` and so
 * on. As upstream, a call with fewer than 2 arguments is config, not a test.
 */
function isTestDeclaration(call) {
  const members = testMembers(call);
  if (!members || members.length > 1) return false;
  if (members.length === 1 && !TEST_ANNOTATIONS.has(propertyName(members[0]))) {
    return false;
  }
  if (call.arguments.length < 2) return false;
  const body = call.arguments.at(-1);
  return body?.type === "ArrowFunctionExpression" || body?.type === "FunctionExpression";
}

/**
 * True if `call` is a complete assertion: a matcher called on an `expect` call,
 * such as `expect(x).toBe(1)`, `expect(x).not.toBe(1)` or `expect.poll(f).toBe(1)`.
 * As upstream, `expect(x)` alone and `expect.objectContaining(…)` do not count.
 */
function isAssertion(call) {
  if (call.callee.type !== "MemberExpression") return false;
  let n = call.callee.object;
  while (n.type === "MemberExpression") n = n.object;
  return n.type === "CallExpression" && rootIdentifier(n.callee) === "expect";
}

const expectExpect = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Enforce assertion to be made in a test body" },
    messages: { noAssertions: "Test has no assertions" },
  },
  create(context) {
    // The open test declarations, outermost first, each with its assert flag.
    const openTests = [];
    return {
      CallExpression(node) {
        if (isTestDeclaration(node)) {
          openTests.push({ node, asserted: false });
        } else if (isAssertion(node)) {
          for (const entry of openTests) entry.asserted = true;
        }
      },
      "CallExpression:exit"(node) {
        if (openTests.at(-1)?.node !== node) return;
        const entry = openTests.pop();
        if (!entry.asserted) context.report({ node: node.callee, messageId: "noAssertions" });
      },
    };
  },
});

const noFocusedTest = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Prevent usage of `.only()` focus test annotation" },
    messages: { noFocusedTest: "Unexpected focused test." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const only = testMembers(node)?.find((m) => propertyName(m) === "only");
        if (only) context.report({ node: only.property, messageId: "noFocusedTest" });
      },
    };
  },
});

// As upstream by default: `.fixme` is allowed, and a conditional
// `test.skip(condition, reason)` is reported too.
const noSkippedTest = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Prevent usage of the `.skip()` skip test annotation." },
    messages: { noSkippedTest: "Unexpected use of the `.{{annotation}}()` annotation." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const skip = testMembers(node)?.find((m) => propertyName(m) === "skip");
        if (skip) {
          context.report({
            node: skip.property,
            messageId: "noSkippedTest",
            data: { annotation: "skip" },
          });
        }
      },
    };
  },
});

const noWaitForTimeout = defineRule({
  meta: {
    type: "suggestion",
    docs: { description: "Prevent usage of page.waitForTimeout()" },
    messages: { noWaitForTimeout: "Unexpected use of page.waitForTimeout()." },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isPageMethod(node, "waitForTimeout")) {
          context.report({ node, messageId: "noWaitForTimeout" });
        }
      },
    };
  },
});

/** True if `node` is the string "networkidle", as a literal or a template. */
function isNetworkidle(node) {
  return staticString(node) === "networkidle";
}

// The page methods that take a `waitUntil` option, each with the index of its
// options argument. Upstream reads only index 1, so it misses `reload`,
// `goBack` and `goForward`, whose options come first.
const OPTIONS_INDEX = new Map([
  ["goBack", 0],
  ["goForward", 0],
  ["reload", 0],
  ["goto", 1],
  ["setContent", 1],
  ["waitForURL", 1],
]);

const noNetworkidle = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Prevent usage of the networkidle option" },
    messages: { noNetworkidle: "Unexpected use of networkidle." },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== "MemberExpression") return;
        const method = propertyName(node.callee);
        if (method !== "waitForLoadState" && !OPTIONS_INDEX.has(method)) return;
        // `waitForLoadState("networkidle")`
        if (method === "waitForLoadState") {
          const state = node.arguments[0];
          if (state && isNetworkidle(state)) {
            context.report({ node: state, messageId: "noNetworkidle" });
          }
          return;
        }
        // `goto(url, { waitUntil: "networkidle" })`, `reload({ waitUntil: … })`
        const options = node.arguments[OPTIONS_INDEX.get(method)];
        if (options?.type !== "ObjectExpression") return;
        const hit = options.properties.find((p) => p.type === "Property" && isNetworkidle(p.value));
        if (hit) context.report({ node: hit.value, messageId: "noNetworkidle" });
      },
    };
  },
});

export default definePlugin({
  meta: { name: "playwright" },
  rules: {
    "expect-expect": expectExpect,
    "no-focused-test": noFocusedTest,
    "no-networkidle": noNetworkidle,
    "no-skipped-test": noSkippedTest,
    "no-wait-for-timeout": noWaitForTimeout,
  },
});
