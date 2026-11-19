/**
 * The five architecture rules from docs/ADR/ADR-001-codebase-architecture.md §16.4,
 * enforced rather than described. Ch1 calls these architecture decisions: hard rules.
 * Adding an exception here is a *variance* — it shows up in the pull request.
 */
module.exports = {
  forbidden: [
    {
      name: 'rule-1-domain-is-pure',
      comment:
        'domain may import only the standard library and @ott/kernel. No database driver, ' +
        'no AWS SDK, no HTTP type. This is what "independent of frameworks" means (Ch1 §1.4).',
      severity: 'error',
      from: { path: 'services/[^/]+/internal/domain' },
      to: {
        pathNot: ['services/[^/]+/internal/domain', '^kernel', '^node_modules/@types'],
        dependencyTypesNot: ['core'],
      },
    },
    {
      name: 'rule-2-application-never-imports-adapters',
      comment:
        'A use case depends on a PORT it declares, never on an implementation. Reversing this ' +
        'arrow is what Dependency Inversion forbids (Ch2 DIP).',
      severity: 'error',
      from: { path: 'services/[^/]+/internal/application' },
      to: { path: 'services/[^/]+/internal/adapters' },
    },
    {
      name: 'rule-3-adapters-never-import-each-other',
      comment:
        'postgres must not call snsevents. Anything that coordinates two adapters is a use case ' +
        'and belongs in application/.',
      severity: 'error',
      from: { path: 'services/[^/]+/internal/adapters/(?:inbound|outbound)/([^/]+)' },
      to: {
        path: 'services/[^/]+/internal/adapters/(?:inbound|outbound)/([^/]+)',
        pathNot: 'services/[^/]+/internal/adapters/(?:inbound|outbound)/$1',
      },
    },
    {
      name: 'rule-4-no-service-reaches-into-another',
      comment:
        "A service may read another service's contract/, never its internal/. This is the " +
        'service boundary; without it we have a distributed monolith (Ch4 Big Ball of Mud).',
      severity: 'error',
      from: { path: 'services/([^/]+)/' },
      to: { path: 'services/([^/]+)/internal/', pathNot: 'services/$1/internal/' },
    },
    {
      name: 'rule-4-clients-never-reach-service-internal',
      comment:
        'A client may read a service contract/ (D-68), never its internal/. ' +
        'Importing internal/ leaks server domain, store, or adapter code into client bundles.',
      severity: 'error',
      from: { path: 'clients/[^/]+/' },
      to: { path: 'services/[^/]+/internal/' },
    },
    {
      name: 'rule-5-application-never-imports-shared-platform',
      comment:
        'platform/ touches the outside world — logger sinks, JWKS, config, AWS. A use case ' +
        'that needs to log declares a Logger port and has it injected (D-67).',
      severity: 'error',
      from: { path: 'services/[^/]+/internal/(?:domain|application)' },
      to: { path: '^platform' },
    },
    {
      name: 'rule-6-aws-stays-at-the-edge',
      comment:
        'Only entrypoints/ and adapters/outbound/ may name a cloud vendor. Everything else runs ' +
        'unchanged on ECS, a container, or a laptop — which is the whole of "switching compute is ' +
        'an entrypoint change". tools/dev-server already proves it: the same handleRequest, the ' +
        'same routes, the same repositories, no AWS. This rule is what keeps that true, because ' +
        'one import of @aws-sdk into a use case closes that door quietly.',
      severity: 'error',
      from: {
        path: 'services/[^/]+/internal/(?:domain|application|adapters/inbound)',
      },
      // Matched on the *resolved* path, not the import string: dependency-cruiser
      // reports an npm package as `node_modules/…`, so `^@aws-sdk` matches nothing
      // and the rule passes vacuously — which is how a rule ends up green and
      // enforcing nothing (see the troubleshooting skill, Class 1).
      to: { path: 'node_modules/(?:\\.pnpm/)?@aws-sdk|node_modules/@types/aws-lambda' },
    },
    {
      name: 'no-circular',
      comment: 'A cycle means the boundary is in the wrong place (Ch3 connascence).',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      from: {
        orphan: true,
        pathNot: [
          '\\.d\\.ts$',
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts)$',
          '\\.config\\.(js|ts)$',
          // Scaffolding the first tickets will replace. Delete these two entries
          // once nothing matches them.
          'placeholder\\.ts$',
          '^platform/src/index\\.ts$',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // node_modules must stay IN the graph: excluding it removes every edge to a
    // third-party package, which silently disabled rule 1 — `domain` could import a
    // database driver and nothing complained. `doNotFollow` still stops the crawl at
    // the boundary, so the cost is only the edge, not the whole tree.
    // clients/mobile/{android,ios} hold the built web bundle (cap sync) and native build output.
    exclude: { path: '(^|/)(dist|tests)/|^clients/mobile/(android|ios)/' },
    tsConfig: { fileName: 'tsconfig.base.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
    reporterOptions: { dot: { collapsePattern: 'node_modules/(@[^/]+/[^/]+|[^/]+)' } },
  },
};
