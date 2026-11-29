import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCourseList, parseCourseDetail, normalizeLevel } from '../parsers.js';

const fixturesDir = new URL('./fixtures/', import.meta.url);

async function readFixture(name) {
  return readFile(new URL(name, fixturesDir), 'utf8');
}

test('parseCourseList extracts courses and normalizes fields', async () => {
  const html = await readFixture('course-list.html');
  const expected = JSON.parse(await readFixture('expected-courses.json'));

  const courses = parseCourseList(html);
  assert.deepEqual(courses, expected);
});

test('parseCourseList returns empty array for malformed HTML', async () => {
  const html = await readFixture('course-list-malformed.html');
  const courses = parseCourseList(html);
  assert.deepEqual(courses, []);
});

test('parseCourseList reads DuolingoData Date column as the course update date', () => {
  const html = '<table><thead><tr><th>Learning</th><th>From</th><th>Units</th><th>Lessons</th><th>Date</th></tr></thead><tbody><tr><td><a href="/dat/mathfen712.html">Math</a></td><td>English</td><td>712</td><td>8116</td><td>26.11</td></tr></tbody></table>';
  const [course] = parseCourseList(html);

  assert.equal(course.updated, '26.11');
});

test('parseCourseList expands Chess, Kannada, and Punjabi course codes', () => {
  const html = '<table><thead><tr><th>Learning</th><th>From</th><th>Units</th><th>Lessons</th><th>Date</th></tr></thead><tbody><tr><td><a href="/dat/chfen200v2.html">Ch</a></td><td>English</td><td>200</td><td>1818</td><td>26.11</td></tr><tr><td><a href="/dat/enfkn1005v2.html">English</a></td><td>Kn</td><td>1005</td><td>8071</td><td>26.09</td></tr><tr><td><a href="/dat/enfpa1005v2.html">English</a></td><td>Pa</td><td>1005</td><td>8504</td><td>26.10</td></tr></tbody></table>';
  const courses = parseCourseList(html);

  assert.deepEqual(courses.map((course) => course.title), [
    'English → Chess',
    'Kannada → English',
    'Punjabi → English',
  ]);
});

test('parseCourseDetail extracts sections, units, and totals', async () => {
  const html = await readFixture('course-detail.html');
  const detail = parseCourseDetail(html, { key: 'esfen', lessonsCount: 18 });

  assert.equal(detail.sections.length, 2);
  assert.equal(detail.sections[0].unitCount, 2);
  assert.equal(detail.sections[0].units.length, 2);
  assert.equal(detail.sections[1].units.length, 1);
  assert.deepEqual(detail.sections.map((section) => section.units.map((unit) => unit.unitIndex)), [[1, 2], [1]]);
  assert.deepEqual(detail.totals, { sections: 2, units: 3, activities: 18, estimated: true });
});

test('parseCourseDetail handles empty detail pages', async () => {
  const html = await readFixture('course-detail-empty.html');
  const detail = parseCourseDetail(html, { key: 'empty' });

  assert.deepEqual(detail.sections, []);
  assert.deepEqual(detail.totals, { sections: 0, units: 0, activities: null, estimated: true });
});

test('localized unit rows can retain a different source section number', () => {
  const html = [
    'Stage 1 (2 sections) ELO 1200:',
    '7 1 First tactic',
    '7 2 Second tactic',
    'Stage 2 (2 sections) ELO 1500:',
    '6 1 Third tactic',
    '6 2 Fourth tactic',
  ].join('<br>');
  const detail = parseCourseDetail(html, { toLang: 'Chess', unitsCount: 4, lessonsCount: 12 });

  assert.deepEqual(detail.sections.map((section) => section.units.map((unit) => unit.title)), [
    ['First tactic', 'Second tactic'],
    ['Third tactic', 'Fourth tactic'],
  ]);
});

test('continuous source unit numbers are normalized within their section', () => {
  const html = [
    'Ενότητα 6 (3 μονάδες) CEFR B1:',
    '6 136 First lesson',
    '6 137 Second lesson',
    '6 138 Third lesson',
  ].join('<br>');
  const detail = parseCourseDetail(html, { toLang: 'Chinese', unitsCount: 3, lessonsCount: 9 });

  assert.deepEqual(detail.sections[0].units.map((unit) => [unit.unitIndex, unit.title]), [
    [1, 'First lesson'],
    [2, 'Second lesson'],
    [3, 'Third lesson'],
  ]);
});

test('footer dates do not become lessons and repeated rows do not become units', () => {
  const html = 'Section 1 (2 units) Basics<br>1 1 First<br>5, 4, 2<br>1 1 First<br>1 2 Second<br>2025, 17';
  const detail = parseCourseDetail(html, { unitsCount: 2, lessonsCount: 19 });
  assert.deepEqual(detail.sections[0].units.map((unit) => unit.unitIndex), [1, 2]);
  assert.equal(detail.totals.activities, 19);
  assert.ok(detail.sections[0].units.every((unit) => unit.activities < 19));
});

test('current section summary overrides stale detail rows', () => {
  const html = 'Section 1 (2 Units) A<br>Section 2 (2 Units) B<br>Section 1 (3 units) A:<br>1 1 First<br>1 2 Second<br>1 3 Stale<br>Section 2 (1 unit) B:<br>2 1 Last';
  const detail = parseCourseDetail(html, { unitsCount: 4, lessonsCount: 24 });
  assert.deepEqual(detail.sections.map((section) => section.unitCount), [2, 2]);
  assert.equal(detail.sections[0].units.length, 2);
  assert.equal(detail.sections[1].units[1].estimated, true);
  assert.equal(detail.totals.activities, 24);
});

test('grouped course headings count units instead of groups', () => {
  const unitRows = Array.from({ length: 52 }, (_, index) => `4 ${index + 1} Unit ${index + 1}`).join('<br>');
  const html = [
    'Grade 4 (7 Groups, 52 units)',
    'Grade 4 (7 Groups, 52 units):',
    unitRows,
  ].join('<br>');
  const detail = parseCourseDetail(html, {
    toLang: 'Math',
    unitsCount: 52,
    lessonsCount: 520,
  });

  assert.equal(detail.sections.length, 1);
  assert.equal(detail.sections[0].unitCount, 52);
  assert.equal(detail.totals.units, 52);
  assert.equal(detail.totals.activities, 520);
  assert.deepEqual(
    detail.sections[0].units.map((unit) => unit.unitIndex),
    Array.from({ length: 52 }, (_, index) => index + 1),
  );
});

test('math summary recovers missing and mislabeled grades using row numbers', () => {
  const html = [
    'Grade 2 (2 Units)', 'Grade 3 (2 Units)', 'Grade 4 (2 Units)',
    'Grade 2 (2 Units):', '2 1 First', '2 2 Second',
    'Grade 3 (2 Units):', '4 5 Fifth', '4 6 Sixth',
  ].join('<br>');
  const detail = parseCourseDetail(html, { toLang: 'Math', unitsCount: 6, lessonsCount: 30 });
  assert.deepEqual(detail.sections.map((section) => section.sectionIndex), [2, 3, 4]);
  assert.deepEqual(detail.sections[1].units.map((unit) => unit.title), [
    'Unit 1 (details unavailable)', 'Unit 2 (details unavailable)',
  ]);
  assert.deepEqual(detail.sections[2].units.map((unit) => [unit.unitIndex, unit.sectionIndex, unit.title]), [
    [1, 4, 'Fifth'], [2, 4, 'Sixth'],
  ]);
  assert.equal(detail.totals.units, 6);
});

test('unknown lesson totals stay unknown across alternative layouts', () => {
  const html = 'Stage 1 (2 units) Grades<br>1 1 First<br>1 2 Second<br>Stage 1 (1 unit) Topics<br>1 1 Topic';
  const detail = parseCourseDetail(html, { unitsCount: 2, lessonsCount: null });
  assert.equal(detail.sections.length, 1);
  assert.equal(detail.totals.units, 2);
  assert.equal(detail.totals.activities, null);
  assert.ok(detail.sections[0].units.every((unit) => unit.activities === null));
});

test('localized section headings preserve real unit positions', () => {
  const examples = [
    '第1阶段 (2个部分) CEFR Intro',
    '1. Kısım (2 ünite) CEFR Intro',
    '1⁠వ విభాగం (2 యూనిట్లు) CEFR Intro',
    'セクション 1 (2ユニット) CEFR Intro',
    '섹션 1 (2개 유닛) CEFR Intro',
    'پہلا سیکشن (2 یونٹس) CEFR Intro',
  ];
  for (const heading of examples) {
    const detail = parseCourseDetail(`${heading}<br>1 1 First<br>1 2 Second`, { unitsCount: 2, lessonsCount: 12 });
    assert.equal(detail.sections.length, 1, heading);
    assert.deepEqual(detail.sections[0].units.map((unit) => unit.unitIndex), [1, 2], heading);
    assert.equal(detail.totals.activities, 12, heading);
  }
});

test('course titles do not become CEFR levels', () => {
  assert.equal(normalizeLevel('Spanish from English'), '');
  assert.equal(normalizeLevel('CEFR Intro:'), 'INTRO');
  assert.equal(normalizeLevel('CEFR B2'), 'B2');
});
