import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const execFileAsync = promisify(execFile);
const scraperDir = fileURLToPath(new URL('../', import.meta.url));
const fixturesDir = new URL('./fixtures/validate/', import.meta.url);

async function runValidate(fixtureName, extraArgs = []) {
  const dataDir = fileURLToPath(new URL(`${fixtureName}/`, fixturesDir));
  return runValidateDirectory(dataDir, extraArgs);
}

async function runValidateDirectory(dataDir, extraArgs = []) {
  try {
    const result = await execFileAsync('node', ['validate.js', '--data', dataDir, ...extraArgs], {
      cwd: scraperDir,
      env: process.env,
    });
    return { code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return {
      code: error.code ?? 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? error.message,
    };
  }
}

async function writeSourceUnitMismatchData(dataDir, detailKey = 'rufes71') {
  const scrapedAt = '2026-12-10T00:00:00.000Z';
  const detailHref = `https://duolingodata.com/dat/${detailKey}.html`;
  const course = {
    courseId: detailHref,
    key: detailHref,
    title: 'Spanish → Russian',
    fromLang: 'Spanish',
    toLang: 'Russian',
    fromCode: 'es',
    toCode: 'ru',
    unitsCount: 71,
    lessonsCount: 1196,
    updated: '26.11',
    detailHref,
    hasDetail: true,
    lastUpdated: scrapedAt,
    detailKey,
    detailAvailable: true,
  };
  const manifest = {
    version: '1.0.0',
    schemaVersion: '2.0.0',
    scrapedAt,
    scrapedAtUnix: Date.parse(scrapedAt) / 1000,
    lastSuccessfulScrape: scrapedAt,
    lastAttemptedScrape: scrapedAt,
    scrapeDurationMs: 1000,
    courseCount: 1,
    detailCount: 1,
    failedCourses: [],
    checksum: 'sha256:test',
    source: 'https://duolingodata.com/',
    nextUpdate: '2026-12-17T03:00:00.000Z',
  };
  const courses = {
    meta: {
      scrapedAt,
      totalCourses: 1,
      source: 'https://duolingodata.com/',
      schemaVersion: '2.0.0',
    },
    courses: [course],
  };
  let remainingLessons = 1196;
  let unitOrdinal = 0;
  const sectionUnitCounts = [9, 30, 31];
  const sections = sectionUnitCounts.map((unitCount, sectionIndex) => ({
    sectionIndex: sectionIndex + 1,
    unitCount,
    title: `Section ${sectionIndex + 1}`,
    units: Array.from({ length: unitCount }, (_, index) => {
      const unitsAfterThis = 70 - unitOrdinal - 1;
      const activities = Math.ceil(remainingLessons / (unitsAfterThis + 1));
      remainingLessons -= activities;
      unitOrdinal++;
      return {
        sectionIndex: sectionIndex + 1,
        unitIndex: index + 1,
        title: `Unit ${index + 1}`,
        activityPattern: [],
        activities,
        estimated: true,
      };
    }),
  }));
  const detail = {
    meta: {
      key: detailKey,
      courseTitle: course.title,
      scrapedAt,
      sourceHash: 'sha256:test',
      detailHref,
      detailHrefHash: 'sha256:test',
      parserVersion: 5,
      indexUnitsCount: 71,
      indexLessonsCount: 1196,
      scrapeWarnings: ['Per-unit lesson counts estimated from course total'],
    },
    totals: { sections: 3, units: 70, activities: 1196, estimated: true },
    sections,
  };

  await mkdir(join(dataDir, 'courses'), { recursive: true });
  await writeFile(join(dataDir, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(dataDir, 'courses.json'), JSON.stringify(courses));
  await writeFile(join(dataDir, 'courses', `${detailKey}.json`), JSON.stringify(detail));
}

test('validate passes on well-formed data', async () => {
  const result = await runValidate('valid');
  assert.equal(result.code, 0);
});

test('validate writes GitHub Actions outputs through the environment file', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'duo-validate-output-'));
  const outputFile = join(tempDir, 'outputs');
  try {
    await execFileAsync('node', ['validate.js', '--data', fileURLToPath(new URL('valid/', fixturesDir))], {
      cwd: scraperDir,
      env: { ...process.env, GITHUB_OUTPUT: outputFile },
    });
    const output = await readFile(outputFile, 'utf8');
    assert.equal(output, 'passed=true\nerror_count=0\nerror_rate=0.0\n');
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('validate fails when manifest is missing required fields', async () => {
  const result = await runValidate('invalid-missing-manifest-field');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /missing required field/i);
});

test('validate fails when courses are empty', async () => {
  const result = await runValidate('invalid-empty-courses');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /courses array is empty/i);
});

test('validate fails when detail files are invalid', async () => {
  const result = await runValidate('invalid-detail');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /missing meta object/i);
});

test('validate enforces error rate threshold', async () => {
  const result = await runValidate('invalid-error-rate', ['--error-threshold', '10']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /exceeds threshold/i);
});

test('v2 validation rejects a missing active detail', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'duo-validate-'));
  const manifest = JSON.parse(await readFile(new URL('valid/manifest.json', fixturesDir)));
  const courses = JSON.parse(await readFile(new URL('valid/courses.json', fixturesDir)));
  manifest.schemaVersion = '2.0.0';
  courses.meta.schemaVersion = '2.0.0';
  courses.courses[0].detailHref = 'https://duolingodata.com/esfen.html';
  courses.courses[0].unitsCount = 2;
  courses.courses[0].lessonsCount = 10;
  await mkdir(join(dataDir, 'courses'));
  await writeFile(join(dataDir, 'manifest.json'), JSON.stringify(manifest));
  await writeFile(join(dataDir, 'courses.json'), JSON.stringify(courses));
  const result = await execFileAsync('node', ['validate.js', '--data', dataDir, '--error-threshold', '0'], { cwd: scraperDir }).catch((error) => error);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /missing detail for esfen/i);
});

test('v2 validation reports the known Spanish → Russian source count mismatch as a warning', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'duo-known-source-mismatch-'));
  try {
    await writeSourceUnitMismatchData(dataDir);
    const result = await runValidateDirectory(dataDir, ['--error-threshold', '0']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /rufes71: source index lists 71 units, but its detail page lists 70/);
    assert.match(result.stdout, /accepted known source mismatch/);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('v2 validation still rejects an undocumented unit count mismatch', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'duo-unknown-source-mismatch-'));
  try {
    await writeSourceUnitMismatchData(dataDir, 'unknown-course');
    const result = await runValidateDirectory(dataDir, ['--error-threshold', '0']);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /unit totals differ from index \(70 vs 71\)/);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
