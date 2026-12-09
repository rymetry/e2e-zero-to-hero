import { appendFileSync } from 'node:fs';
import { hasReleaseTrackedDependency } from './lib/release-tracked-dependency.mjs';

const releaseTracked = hasReleaseTrackedDependency(
  process.env.DEPENDENCY_NAMES,
);
appendFileSync(
  process.env.GITHUB_OUTPUT,
  `release-tracked=${releaseTracked}\n`,
);
