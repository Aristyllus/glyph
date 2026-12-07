import path from 'node:path';
import type { FileEntry, ManifestInfo, TestInfo } from '../schema/repo-map.js';
import { isRecognizedTestFile } from './test-mapping.js';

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
    .filter((file) => isRecognizedTestFile(file.path))
    .map((file) => file.path)
    .sort();

  const dependencies = new Set<string>();
  for (const manifest of manifests) {
    for (const dependency of manifest.dependencies ?? []) dependencies.add(dependency);
    for (const dependency of manifest.devDependencies ?? []) dependencies.add(dependency);
  }

  const scripts = manifests
    .flatMap((manifest) => manifest.scripts ?? [])
    .map((script) => `${script.name} ${script.command}`)
    .join('\n');

  const hasConfig = (pattern: RegExp): boolean =>
    files.some((file) => pattern.test(path.posix.basename(file.path)));
  const hasPath = (pattern: RegExp): boolean => files.some((file) => pattern.test(file.path));

  const frameworks = new Set<string>();
  for (const framework of FRAMEWORKS) {
    if (dependencies.has(framework.dependency)) {
      frameworks.add(framework.name);
      continue;
    }
    if (hasConfig(framework.config)) frameworks.add(framework.name);
  }

  if (
    dependencies.has('mocha') ||
    hasConfig(/^\.mocharc/) ||
    /(?:^|\s|&&|\|\|)mocha(?:\s|$)/m.test(scripts)
  ) {
    frameworks.add('mocha');
  }

  if (
    dependencies.has('jasmine') ||
    dependencies.has('jasmine-core') ||
    dependencies.has('karma-jasmine') ||
    hasConfig(/^jasmine(?:\.json)?$/i) ||
    hasConfig(/^SpecRunner\.html$/i) ||
    hasPath(/(^|\/)jasmine\.json$/i) ||
    hasPath(/(^|\/)spec\/support\/jasmine\.json$/i) ||
    hasPath(/(^|\/)test\/jasmine\/(?:lib|spec)\//i)
  ) {
    frameworks.add('jasmine');
  }

  if (dependencies.has('karma') || hasConfig(/^karma\.conf\./)) frameworks.add('karma');
  if (dependencies.has('tap') || dependencies.has('node-tap') || hasConfig(/^\.taprc$/)) {
    frameworks.add('tap');
  }
  if (/\bnode(?:\.exe)?\s+(?:[^\n]*\s)?--test\b/.test(scripts)) frameworks.add('node-test');

  return {
    files: testFiles,
    frameworks: [...frameworks].sort(),
    sourceMappings: [],
  };
}
