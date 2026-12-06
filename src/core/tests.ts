import path from 'node:path';
import type { FileEntry, ManifestInfo, TestInfo } from '../schema/repo-map.js';

const TEST_PATTERN =
  /(^|\/)(__tests__\/.*|.*\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs))$/;

const FRAMEWORKS: Array<{ dependency: string; name: string; config: RegExp }> = [
  { dependency: 'vitest', name: 'vitest', config: /^vitest\.config\./ },
  { dependency: 'jest', name: 'jest', config: /^jest\.config\./ },
  { dependency: 'mocha', name: 'mocha', config: /^\.mocharc/ },
  { dependency: '@playwright/test', name: 'playwright', config: /^playwright\.config\./ },
  { dependency: 'cypress', name: 'cypress', config: /^cypress\.config\./ },
  { dependency: 'ava', name: 'ava', config: /^ava\.config\./ },
];

export function findTests(
  files: readonly FileEntry[],
  manifests: readonly ManifestInfo[],
): TestInfo {
  const testFiles = files
    .filter((file) => TEST_PATTERN.test(file.path))
    .map((file) => file.path)
    .sort();

  const dependencies = new Set<string>();
  for (const manifest of manifests) {
    for (const dependency of manifest.dependencies ?? []) dependencies.add(dependency);
    for (const dependency of manifest.devDependencies ?? []) dependencies.add(dependency);
  }

  const frameworks = new Set<string>();
  for (const framework of FRAMEWORKS) {
    if (dependencies.has(framework.dependency)) {
      frameworks.add(framework.name);
      continue;
    }

    const hasConfig = files.some((file) =>
      framework.config.test(path.posix.basename(file.path)),
    );
    if (hasConfig) frameworks.add(framework.name);
  }

  return {
    files: testFiles,
    frameworks: [...frameworks].sort(),
  };
}
