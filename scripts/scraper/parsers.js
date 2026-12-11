/**
 * HTML parsing logic for Duolingo course data
 * Adapted from app.js for server-side use with cheerio
 */

import * as cheerio from 'cheerio';

// Language code to name mappings (from app.js)
const LANGUAGE_NAME_OVERRIDES = {
  af: 'Afrikaans', am: 'Amharic', ar: 'Arabic', az: 'Azerbaijani',
  be: 'Belarusian', bg: 'Bulgarian', bn: 'Bengali', bs: 'Bosnian',
  ca: 'Catalan', ceb: 'Cebuano', ch: 'Chess', co: 'Corsican', cs: 'Czech', cy: 'Welsh',
  da: 'Danish', de: 'German', el: 'Greek', en: 'English', eo: 'Esperanto',
  es: 'Spanish', et: 'Estonian', eu: 'Basque', fa: 'Persian', fi: 'Finnish',
  fr: 'French', hv: 'High Valyrian', hw: 'Hawaiian', ga: 'Irish',
  gd: 'Scottish Gaelic', gl: 'Galician', gn: 'Guarani', gu: 'Gujarati',
  hk: 'Cantonese', ht: 'Haitian Creole', kl: 'Klingon', nb: 'Norwegian Bokmål',
  nv: 'Navajo', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian', hu: 'Hungarian',
  hy: 'Armenian', id: 'Indonesian', ig: 'Igbo', is: 'Icelandic', it: 'Italian',
  ja: 'Japanese', kn: 'Kannada', ko: 'Korean', ku: 'Kurdish', la: 'Latin', lb: 'Luxembourgish',
  lt: 'Lithuanian', lv: 'Latvian', mg: 'Malagasy', mi: 'Maori', mk: 'Macedonian',
  ml: 'Malayalam', mn: 'Mongolian', mr: 'Marathi', ms: 'Malay', mt: 'Maltese',
  my: 'Burmese', ne: 'Nepali', nl: 'Dutch', no: 'Norwegian', ny: 'Chichewa',
  pa: 'Punjabi', pl: 'Polish', pt: 'Portuguese', qu: 'Quechua', ro: 'Romanian', ru: 'Russian',
  sh: 'Serbo-Croatian', si: 'Sinhala', sk: 'Slovak', sr: 'Serbian', sv: 'Swedish',
  sw: 'Swahili', ta: 'Tamil', te: 'Telugu', th: 'Thai', tl: 'Tagalog',
  tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu', uz: 'Uzbek', vi: 'Vietnamese',
  yi: 'Yiddish', xh: 'Xhosa', zh: 'Chinese', zhhans: 'Chinese (Simplified)',
  zhhant: 'Chinese (Traditional)', zu: 'Zulu',
};

const REMOTE_BASE = 'https://duolingodata.com/';

/**
 * Parse the main course list table
 * @param {string} html - HTML content of the main page
 * @returns {Array} - Array of course objects
 */
export function parseCourseList(html) {
  const $ = cheerio.load(html);
  const courses = [];
  
  // Find the main course table
  let table = null;
  $('table').each((i, tbl) => {
    const headerText = $(tbl).find('thead').text();
    if (/course/i.test(headerText) && /units/i.test(headerText)) {
      table = $(tbl);
      return false; // break
    }
  });
  
  if (!table) {
    table = $('table').first();
  }
  
  if (!table || !table.length) {
    return courses;
  }

  // Parse header cells
  const headerCells = [];
  table.find('thead th').each((i, th) => {
    headerCells.push($(th).text().trim().toLowerCase());
  });

  const findIndex = (matchers) => {
    const list = Array.isArray(matchers) ? matchers : [matchers];
    return headerCells.findIndex((text) => list.some((matcher) => matcher.test(text)));
  };

  const courseIndex = findIndex([/course/, /name/]);
  const fromIndex = findIndex([/^from/, /base/, /speaker/]);
  const toIndex = findIndex([/^to/, /learn/, /target/]);
  const levelIndex = findIndex([/cefr/, /level/]);
  const unitsIndex = findIndex([/unit/]);
  const lessonsIndex = findIndex([/lesson/]);
  const updatedIndex = findIndex([/updated/, /refresh/, /^date$/]);

  // Parse rows
  table.find('tbody tr').each((i, row) => {
    const cells = $(row).find('td');
    if (cells.length < Math.max(3, headerCells.length || 0)) {
      return; // skip rows with insufficient cells
    }

    const getCell = (index, fallback) => {
      if (index != null && index >= 0 && cells[index]) {
        return $(cells[index]);
      }
      if (fallback != null && fallback >= 0) {
        return $(cells[fallback]);
      }
      return null;
    };

    const courseCell = getCell(courseIndex, 0);
    const fromCell = getCell(fromIndex, 1);
    const toCell = getCell(toIndex, courseIndex >= 0 ? courseIndex : 0);

    const normalizeText = (cell) => cell?.text()?.replace(/\s+/g, ' ').trim() ?? '';
    const courseName = normalizeText(courseCell);
    const fromLangRaw = normalizeText(fromCell);
    const toLangRaw = normalizeText(toCell);

    // Get detail href
    let detailHref = courseCell?.find('a[href$=".html"]').attr('href') ?? '';
    if (!detailHref && toCell) {
      detailHref = toCell.find('a[href$=".html"]').attr('href') ?? '';
    }
    const absoluteHref = detailHref ? new URL(detailHref, REMOTE_BASE).href : null;

    // Extract language codes
    const codes = absoluteHref ? extractLanguageCodes(absoluteHref) : { to: null, from: null };

    const toLang =
      languageCodeToName(codes.to) ||
      humanizeLanguageLabel(toLangRaw) ||
      humanizeLanguageLabel(courseName);
    const fromLang =
      languageCodeToName(codes.from) ||
      humanizeLanguageLabel(fromLangRaw) ||
      humanizeLanguageLabel((courseName.split('→')[0] || '').trim());

    const numberFromCell = (cell) => {
      if (!cell) return null;
      const num = parseInt(cell.text().replace(/[^0-9]/g, ''), 10);
      return num || null;
    };

    let levelRaw = normalizeText(getCell(levelIndex, -1));
    let levelShort = normalizeLevel(levelRaw);
    if (!levelShort) {
      const levelFromTitle = /CEFR\s*([A-C][0-3](?:\+|-)?)/i.exec(courseName);
      if (levelFromTitle) {
        levelShort = levelFromTitle[1].toUpperCase();
        levelRaw = `CEFR ${levelShort}`;
      }
    }

    const unitsCount = numberFromCell(getCell(unitsIndex, -1));
    const lessonsCount = numberFromCell(getCell(lessonsIndex, -1));
    const updated = normalizeText(getCell(updatedIndex, -1));

    const key =
      absoluteHref ||
      `fallback:${(fromLang || '').toLowerCase()}::${(toLang || '').toLowerCase()}::${
        levelShort || levelRaw || updated || unitsCount || lessonsCount || 'v1'
      }`;

    courses.push({
      key,
      title: `${fromLang} → ${toLang}`,
      fromLang,
      toLang,
      fromCode: normalizeLanguageCode(codes.from),
      toCode: normalizeLanguageCode(codes.to),
      level: levelRaw || null,
      levelShort: levelShort || null,
      unitsCount,
      lessonsCount,
      updated,
      detailHref: absoluteHref,
      hasDetail: !!absoluteHref,
    });
  });

  // Filter out invalid courses
  return courses.filter((course) => {
    if (!course) return false;
    const from = (course.fromLang || '').toLowerCase();
    const to = (course.toLang || '').toLowerCase();
    if (from && to && from === to) return false;
    if (course.fromCode && course.toCode && course.fromCode === course.toCode) return false;
    return true;
  });
}

/**
 * Parse a course detail page
 * @param {string} html - HTML content of the detail page
 * @param {object} meta - Course metadata from the list
 * @returns {object} - Parsed course detail with sections and units
 */
export function parseCourseDetail(html, meta) {
  // Clean up HTML for text extraction
  const clean = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\u3164/g, ' ');
  const plain = clean.replace(/<[^>]+>/g, '');
  const lines = plain.split('\n');
  
  const sections = [];
  let currentSection = null;
  let currentUnit = null;
  let awaitingPattern = false;
  const warnings = [];
  const duplicateCandidates = new Map();
  
  // Some localized pages attach the title directly to the unit number (for
  // example, "2 17개인 정보 공유하기"). Keep adjacent digits in the index,
  // while allowing a non-digit title to begin without whitespace.
  const unitRegex = /^\s*(\d+)\s+(\d+)(?!\d)\s*(.+)$/;
  const unitsWordPattern =
    'units?|unidades?|unidade?s?|unités?|unità|einheiten|lektion(?:en)?|lessons?|leçons?|lektioner|разделы|юнитов|уроков?|занятий|ders|درس|课程|課|レッスン|単元|단원|레슨';
  // Headings can put a localized word between the section number and the unit count,
  // for example "第 1 阶段 (9 个部分)".
  const sectionParenRegex = /^([^\d]{1,}?)\s*(\d+)\s*[^\d(]*\(\s*(?:\d+\s+groups?,\s*)?(\d+)\s*[^)]*\)\s*(.*)$/iu;
  const malformedSectionRegex = /^(?=.*\b(?:CEFR|MCER)\b)([^\d]{1,}?)\s*(\d+)\s*[^\d(]*\(\s*(\d+)\s*.+$/iu;
  const leadingNumberSectionRegex = /^(\d+)([^\d(]{2,})\(\s*(\d+)\s*[^)]*\)\s*(.*)$/u;
  const urduOrdinals = ['پہلا', 'دوسرا', 'تیسرا', 'چوتھا', 'پانچواں', 'چھٹا', 'ساتواں', 'آٹھواں'];
  const urduSectionRegex = /^(پہلا|دوسرا|تیسرا|چوتھا|پانچواں|چھٹا|ساتواں|آٹھواں)\s+سیکشن\s*\(\s*(\d+)\s*[^)]*\)\s*(.*)$/u;
  const sectionAltRegex = new RegExp(
    `^([^\\d]{2,})\\s*(\\d+)\\s+[^\\d]*?(\\d+)\\s+(?:${unitsWordPattern})\\s*(.*)$`,
    'iu',
  );
  const numberLineRegex = /(\d+)/g;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed) continue;

    const normalized = trimmed.replace(/^[\-–—•*•]+\s*/, '');
    let sectionMatch = normalized.match(sectionParenRegex);
    if (!sectionMatch) {
      sectionMatch = normalized.match(malformedSectionRegex);
    }
    if (!sectionMatch) {
      sectionMatch = normalized.match(sectionAltRegex);
    }
    if (!sectionMatch) {
      const leadingMatch = normalized.match(leadingNumberSectionRegex);
      if (leadingMatch) {
        sectionMatch = [leadingMatch[0], leadingMatch[2], leadingMatch[1], leadingMatch[3], leadingMatch[4]];
      }
    }
    if (!sectionMatch) {
      const urduMatch = normalized.match(urduSectionRegex);
      if (urduMatch) {
        sectionMatch = [urduMatch[0], 'سیکشن', String(urduOrdinals.indexOf(urduMatch[1]) + 1), urduMatch[2], urduMatch[3]];
      }
    }
    
    if (sectionMatch) {
      const [, headingRaw, sectionNumber, unitCount, rest = ''] = sectionMatch;
      const headingClean = headingRaw.trim().replace(/[:\s]+$/, '');
      const sectionTitleCandidate = rest.trim().replace(/^[\s:–-]+/, '');
      const originalTitle = sectionTitleCandidate || headingClean;
      const levelInTitle = normalizeLevel(originalTitle);
      const cleanedTitle = originalTitle
        .replace(/CEFR\s*[A-C][0-3](?:\+|-)?/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const displayTitle = cleanedTitle || originalTitle;
      
      currentSection = {
        sectionIndex: Number(sectionNumber),
        unitCount: Number(unitCount),
        title: displayTitle,
        rawTitle: originalTitle,
        cefr: meta.toLang === 'Math' ? '' : levelInTitle || '',
        units: [],
      };
      sections.push(currentSection);
      currentUnit = null;
      awaitingPattern = false;
      
      continue;
    }

    const unitMatch = normalized.match(unitRegex);
    if (unitMatch && currentSection) {
      const [, sectionNumber, unitNumber, title] = unitMatch;
      // A few source pages repeat unit rows verbatim. The first occurrence is the
      // canonical one; duplicate rows must not extend the course. Some localized
      // pages retain old section numbers in their unit rows, so prefer a row whose
      // source section number matches the current heading when duplicates occur.
      const unitIndex = Number(unitNumber);
      if (!Number.isInteger(unitIndex) || unitIndex < 1) continue;
      const duplicateIndex = currentSection.units.findIndex((unit) => unit.unitIndex === unitIndex);
      if (duplicateIndex >= 0) {
        const existing = currentSection.units[duplicateIndex];
        const existingIsCanonical = existing.sourceSectionNumber === currentSection.sectionIndex;
        const incomingIsCanonical = Number(sectionNumber) === currentSection.sectionIndex;
        if (existingIsCanonical && incomingIsCanonical &&
            existing.title.trim() !== title.trim()) {
          const candidates = duplicateCandidates.get(currentSection) || [];
          candidates.push({ unitIndex, title: title.trim() });
          duplicateCandidates.set(currentSection, candidates);
        }
        if (existingIsCanonical || !incomingIsCanonical) {
          currentUnit = null;
          awaitingPattern = false;
          continue;
        }
        currentSection.units.splice(duplicateIndex, 1);
      }
      currentUnit = {
        sectionIndex: currentSection.sectionIndex,
        unitIndex,
        title: title.trim(),
        activityPattern: [],
        activities: null,
      };
      Object.defineProperty(currentUnit, 'sourceSectionNumber', { value: Number(sectionNumber) });
      currentSection.units.push(currentUnit);
      awaitingPattern = true;
      continue;
    }

    // Only the line immediately after a unit can be its activity pattern. Footer
    // dates also contain commas and previously became 2,000+ fake lessons.
    if (awaitingPattern && currentUnit && /^\d+\s*,/.test(trimmed)) {
      const numbers = [...trimmed.matchAll(numberLineRegex)].map((match) => Number(match[1]));
      if (numbers.length >= 3 && numbers.every((value) => value <= 100)) {
        currentUnit.activityPattern = numbers;
        currentUnit.activities = numbers.reduce((sum, value) => sum + value, 0);
      }
    }
    awaitingPattern = false;
  }

  // A small number of source pages label the final unit twice with the same
  // number, but different titles (for example, units 29 and 29 in a 30-unit
  // section). Recover the final title only when it is the sole duplicate,
  // every earlier position is present in order, and the declared final slot
  // is exactly the one missing. This avoids guessing across genuine source gaps.
  for (const section of sections) {
    const candidates = duplicateCandidates.get(section) || [];
    if (candidates.length !== 1 || candidates[0].unitIndex !== section.unitCount - 1) continue;
    const sourcePositions = [...new Set(section.units.map((unit) => unit.unitIndex))]
      .sort((a, b) => a - b);
    if (sourcePositions.length !== section.unitCount - 1 ||
        sourcePositions.some((position, index) => position !== index + 1)) continue;
    section.units.push({
      sectionIndex: section.sectionIndex,
      unitIndex: section.unitCount,
      title: candidates[0].title,
      activityPattern: [],
      activities: null,
      sourceSectionNumber: section.sectionIndex,
    });
  }

  // The Math page contains two alternative course layouts. Keep the layout whose
  // unit count matches the index instead of concatenating both paths.
  const populatedSections = sections.filter((section) => section.units.length > 0);
  const layouts = [];
  for (const section of populatedSections) {
    if (!layouts.length || section.sectionIndex <= layouts.at(-1).at(-1).sectionIndex) {
      layouts.push([section]);
    } else {
      layouts.at(-1).push(section);
    }
  }
  let filteredSections = layouts.length > 1 && Number.isFinite(meta.unitsCount)
    ? layouts.reduce((best, layout) => {
        const count = (items) => items.reduce((sum, section) => sum + section.units.length, 0);
        return !best || Math.abs(count(layout) - meta.unitsCount) < Math.abs(count(best) - meta.unitsCount)
          ? layout : best;
      }, null)
    : populatedSections;
  if (layouts.length > 1) warnings.push('Selected one of multiple course layouts');

  // Some pages show a current section summary followed by stale detailed rows.
  // Use the summary only when its counts add up to the current course index.
  let summaryByIndex = new Map();
  for (let start = 0; start < sections.length; start += 1) {
    const firstIndex = meta.toLang === 'Math' ? sections[start].sectionIndex : 1;
    if (sections[start].sectionIndex !== firstIndex) continue;
    const candidate = new Map();
    for (let cursor = start; cursor < sections.length; cursor += 1) {
      const section = sections[cursor];
      if (section.sectionIndex !== candidate.size + firstIndex) break;
      candidate.set(section.sectionIndex, section);
    }
    const count = [...candidate.values()].reduce((sum, section) => sum + section.unitCount, 0);
    if (candidate.size > 1 && count === meta.unitsCount) {
      summaryByIndex = candidate;
      break;
    }
  }
  if (summaryByIndex.size > 0) {
    const detailByIndex = new Map(filteredSections.map((section) => [section.sectionIndex, section]));
    // Math uses course-wide unit numbers and labels each row with its grade.
    // A broken heading can therefore be recovered only when every row agrees
    // with another grade and falls inside that grade's summary range.
    if (meta.toLang === 'Math') {
      let offset = 0;
      const ranges = new Map();
      for (const section of summaryByIndex.values()) {
        ranges.set(section.sectionIndex, [offset + 1, offset + section.unitCount]);
        offset += section.unitCount;
      }
      for (const section of filteredSections) {
        const grade = section.units[0]?.sourceSectionNumber;
        const range = ranges.get(grade);
        if (grade !== section.sectionIndex && range && !detailByIndex.has(grade) &&
            section.units.every((unit) => unit.sourceSectionNumber === grade && unit.unitIndex >= range[0] && unit.unitIndex <= range[1])) {
          detailByIndex.delete(section.sectionIndex);
          detailByIndex.set(grade, { ...section, sectionIndex: grade, units: section.units.map((unit) => ({ ...unit, sectionIndex: grade })) });
          warnings.push(`Reassigned mislabeled Math section ${section.sectionIndex} to grade ${grade}`);
        }
      }
    }
    filteredSections = [...summaryByIndex.values()].map((section) => {
      const detail = detailByIndex.get(section.sectionIndex);
      return detail ? { ...detail, unitCount: section.unitCount } : { ...section, units: [] };
    });
    warnings.push('Section sizes aligned with current course summary');
  }

  let mathOffset = 0;
  for (const section of filteredSections) {
    // Some source pages number units continuously across course sections.
    // Normalize a complete, contiguous range to local 1-based positions.
    const sourcePositions = [...new Set(section.units.map((unit) => unit.unitIndex))].sort((a, b) => a - b);
    if (meta.toLang === 'Math' && summaryByIndex.size && sourcePositions.length &&
        sourcePositions.every((position) => position > mathOffset && position <= mathOffset + section.unitCount)) {
      section.units.forEach((unit) => { unit.unitIndex -= mathOffset; });
    } else if (sourcePositions.length === section.unitCount &&
        sourcePositions.at(-1) - sourcePositions[0] + 1 === section.unitCount) {
      const offset = sourcePositions[0] - 1;
      if (offset) section.units.forEach((unit) => { unit.unitIndex -= offset; });
    }
    mathOffset += section.unitCount;

    // Preserve real unit positions even when the source omits a row. A missing
    // title is explicit rather than shifting every later target unit.
    if (section.unitCount > 0 && section.unitCount <= 300) {
      const byIndex = new Map(section.units
        .filter((unit) => unit.unitIndex >= 1 && unit.unitIndex <= section.unitCount)
        .map((unit) => [unit.unitIndex, unit]));
      section.units = Array.from({ length: section.unitCount }, (_, index) => byIndex.get(index + 1) || {
        sectionIndex: section.sectionIndex,
        unitIndex: index + 1,
        title: `Unit ${index + 1} (details unavailable)`,
        activityPattern: [],
        activities: null,
        estimated: true,
      });
      if (section.units.some((unit) => unit.estimated)) {
        warnings.push(`Section ${section.sectionIndex} has missing unit details`);
      }
    }
  }

  if (!meta.levelShort && meta.toLang !== 'Math') {
    const levels = filteredSections.map((section) => section.cefr)
      .filter((level) => /^[A-C][0-3](?:\+|-)?$/.test(level));
    if (levels.length) {
      const level = levels.at(-1);
      meta.levelShort = level;
      meta.level = `CEFR ${level}`;
    }
  }

  // Calculate totals
  let totals = filteredSections.reduce(
    (acc, section) => {
      section.units.forEach((unit) => {
        if (typeof unit.activities === 'number') {
          acc.activities += unit.activities;
        }
        acc.units += 1;
      });
      return acc;
    },
    { sections: filteredSections.length, activities: 0, units: 0 },
  );

  // Detail pages often omit per-unit lesson counts. Treat activity patterns as
  // relative weights, then apportion the authoritative index total exactly.
  const allUnits = filteredSections.flatMap((section) => section.units);
  const courseLessons = Number.isFinite(meta.lessonsCount) && meta.lessonsCount > 0
    ? Math.round(meta.lessonsCount) : null;
  const observed = allUnits.map((unit) => unit.activities).filter((value) => Number.isFinite(value) && value > 0);
  const fallbackWeight = observed.length
    ? observed.reduce((sum, value) => sum + value, 0) / observed.length : 1;
  if (courseLessons !== null && allUnits.length && courseLessons >= allUnits.length) {
    const weights = allUnits.map((unit) => Number.isFinite(unit.activities) && unit.activities > 0
      ? unit.activities : fallbackWeight);
    const weightTotal = weights.reduce((sum, value) => sum + value, 0);
    const remaining = courseLessons - allUnits.length;
    const shares = weights.map((weight) => remaining * weight / weightTotal);
    const floors = shares.map(Math.floor);
    const leftover = remaining - floors.reduce((sum, value) => sum + value, 0);
    const ranks = shares.map((share, index) => ({ index, remainder: share - floors[index] }))
      .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    const bonuses = new Set(ranks.slice(0, leftover).map((entry) => entry.index));
    allUnits.forEach((unit, index) => {
      unit.activities = 1 + floors[index] + (bonuses.has(index) ? 1 : 0);
      unit.estimated = true;
    });
    warnings.push('Per-unit lesson counts estimated from course total');
  } else if (courseLessons === null) {
    allUnits.forEach((unit) => {
      unit.activities = null;
      unit.estimated = true;
    });
    warnings.push('Course lesson total unavailable; time prediction disabled');
  } else if (allUnits.length) {
    warnings.push('Course has more units than indexed lessons');
  }

  // Recalculate totals after filling missing
  totals = filteredSections.reduce(
    (acc, section) => {
      section.units.forEach((unit) => {
        acc.activities += unit.activities || 0;
        acc.units += 1;
      });
      acc.sections = filteredSections.length;
      return acc;
    },
    { sections: filteredSections.length, activities: 0, units: 0 },
  );

  // Use meta counts if parsing found nothing
  if (totals.units === 0 && typeof meta.unitsCount === 'number') {
    totals.units = meta.unitsCount;
    warnings.push('No sections parsed, using meta.unitsCount');
  }
  if (totals.activities === 0 && typeof meta.lessonsCount === 'number') {
    totals.activities = meta.lessonsCount;
    warnings.push('No activities parsed, using meta.lessonsCount');
  }
  if (courseLessons === null) totals.activities = null;
  totals.estimated = true;

  return {
    sections: filteredSections,
    totals,
    warnings,
    sourceSectionCounts: summaryByIndex.size
      ? [...summaryByIndex.values()].map((section) => section.unitCount)
      : null,
  };
}

/**
 * Parse the daily news page
 * @param {string} html - HTML content of the daily news page
 * @returns {object} - Parsed news entries
 */
export function parseDailyNews(html) {
  const $ = cheerio.load(html);
  const entries = [];
  
  // Try to find structured news items
  $('body').find('p, div, li').each((i, el) => {
    const text = $(el).text().trim();
    // Filter out very short or very long text
    if (text.length > 10 && text.length < 500) {
      // Check if it contains date-like patterns or change keywords
      if (/\d{4}[-/]\d{2}[-/]\d{2}|added|updated|new|changed|removed/i.test(text)) {
        entries.push({ text, index: i });
      }
    }
  });

  // If no structured entries found, just get recent content
  if (entries.length === 0) {
    $('body').find('p, li').each((i, el) => {
      const text = $(el).text().trim();
      if (text.length > 20 && text.length < 500) {
        entries.push({ text, index: i });
      }
    });
  }

  // Limit to recent items
  return { entries: entries.slice(0, 50) };
}

// Helper functions

function extractLanguageCodes(detailHref) {
  try {
    const url = new URL(detailHref);
    const fileName = url.pathname.split('/').pop() || '';
    const base = fileName.replace(/\.[^.]+$/, '').toLowerCase();
    const match = base.match(/^([a-z]{2,5})f([a-z]{2,5})/);
    if (match) {
      return { to: match[1], from: match[2] };
    }
  } catch {
    // ignore invalid urls
  }
  return { to: null, from: null };
}

function normalizeLanguageCode(code) {
  if (!code) return null;
  const cleaned = code.toLowerCase().replace(/[^a-z]/g, '');
  return cleaned || null;
}

function languageCodeToName(code) {
  const normalized = normalizeLanguageCode(code);
  if (!normalized) return null;
  if (LANGUAGE_NAME_OVERRIDES[normalized]) {
    return LANGUAGE_NAME_OVERRIDES[normalized];
  }
  if (normalized.length === 2 || normalized.length === 3) {
    return normalized.charAt(0).toUpperCase() + normalized.slice(1).toLowerCase();
  }
  return null;
}

function humanizeLanguageLabel(raw) {
  if (!raw) return '';
  const trimmed = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/for.+$/i, ' ')
    .replace(/from.+$/i, ' ')
    .trim();
  if (!trimmed) return '';
  const token = trimmed.toLowerCase();
  const override = languageCodeToName(token);
  if (override) return override;
  return trimmed
    .split(/[\s/_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

function normalizeLevel(level) {
  if (!level) return '';
  const match = level.match(/\b([A-C][0-3](?:\+|-)?)\b/i);
  if (match) {
    return match[1].toUpperCase();
  }
  return /\bintro\b/i.test(level) ? 'INTRO' : '';
}

export {
  extractLanguageCodes,
  normalizeLanguageCode,
  languageCodeToName,
  humanizeLanguageLabel,
  normalizeLevel,
};
