/** @param {string} dependencyNames */
export function hasReleaseTrackedDependency(dependencyNames) {
  return dependencyNames
    .split(',')
    .map((name) => name.trim())
    .some((name) => name === 'e2e' || name.startsWith('@e2e-dev/'));
}
