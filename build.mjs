import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import katex from 'katex';
import MarkdownIt from 'markdown-it';

const project = dirname(fileURLToPath(import.meta.url));
const analysis = join(project, 'data');
const site = join(project, 'site');
const markdown = new MarkdownIt({ html: false, breaks: false, linkify: false, typographer: false });
const mathPattern = /\\\((?<inline>[\s\S]*?)\\\)|\\\[(?<display>[\s\S]*?)\\\]|^\$\$[ \t]*\r?\n(?<dollars>[\s\S]*?)^\$\$[ \t]*$/gm;
const optionPattern = /(?:\*\*)?[(（]([A-D])[)）](?:\*\*)?|(?<!\S)([A-D])[.．、]/gu;
const stackedOperators = /\\(?:sum|prod|coprod|lim|limsup|liminf|bigcup|bigcap|max|min|sup|inf)(?=\s*[_^])/gu;
const warnings = [];
const macros = {};
let expressionCount = 0;

function renderFormula(source, display, identifier) {
  expressionCount++;
  const value = source.trim().replace(stackedOperators, operator => operator + '\\limits');
  try {
    return katex.renderToString(value, {
      displayMode: display,
      macros: { ...macros },
      strict: 'ignore',
      throwOnError: true,
      trust: false,
    });
  } catch (error) {
    warnings.push({ id: identifier, description: error.message, formula: value });
    return `<span class="math-source" aria-label="LaTeX formula">${markdown.utils.escapeHtml(value)}</span>`;
  }
}

function renderQuestion(text, identifier, { solutionLayout = false } = {}) {
  const formulas = [];
  const marker = 'MATHEXPRMARKER';
  if (text.includes(marker)) throw new Error(`Reserved marker found in question ${identifier}`);
  const protectedText = text.replace(mathPattern, (_whole, inline, display, dollars) => {
    const index = formulas.push({ source: inline ?? display ?? dollars, display: inline === undefined }) - 1;
    return `${marker}${index}END`;
  });
  const layout = solutionLayout ? formatSolution(protectedText, formulas) : protectedText;
  return markdown.render(layout).replace(
    /<p>MATHEXPRMARKER(\d+)END([。！？；：])?<\/p>|MATHEXPRMARKER(\d+)END/g,
    (_all, standalone, punctuation, inline) => {
      const formula = formulas[Number(standalone ?? inline)];
      const markup = renderFormula(formula.source, formula.display, identifier);
      if (solutionLayout && formula.display && standalone !== undefined) {
        const ending = punctuation ? `<span class="solution-equation-punctuation">${punctuation}</span>` : '';
        return `<div class="solution-equation" tabindex="0" role="group" aria-label="公式"><div class="solution-equation-line">${markup}${ending}</div></div>`;
      }
      if (standalone !== undefined && (solutionLayout || punctuation)) {
        return `<p>${markup}${punctuation ?? ''}</p>`;
      }
      return markup;
    },
  );
}

function formatSolution(text, formulas) {
  const mathMarker = /MATHEXPRMARKER\d+END/gu;
  const measure = prose => prose.replace(mathMarker, '公式公式公式').trim().length;
  const separated = text.replace(/MATHEXPRMARKER(\d+)END([。！？；：]?)/gu, (marker, index, punctuation, offset) => {
    const formula = formulas[Number(index)];
    // Display a substantial calculation only at a clause ending, so in-line arguments retain their grammar.
    const previousClause = text.slice(0, offset).split(/[。！？；\n]/u).at(-1);
    const endsClause = /[。！？]/u.test(punctuation);
    const introduction = measure(previousClause);
    const substantialCalculation = formula.source.length >= 40 && /[=<>]|\\(?:leq?|geq?|sim|to)(?![a-z])/u.test(formula.source);
    if (!formula.display && !(endsClause && substantialCalculation && (introduction === 0 || introduction >= 4))) return marker;
    formula.display = true;
    return `\n\n${marker}\n\n`;
  });

  return separated.trim().split(/\n[ \t]*\n/u).flatMap(block => {
    const sentences = block.trim().split(/(?<=[。！？；])(?=[^。！？；’”」』）])/u);
    const paragraphs = [];
    let paragraph = '';
    for (const sentence of sentences) {
      if (measure(paragraph) >= 20 && measure(paragraph + sentence) > 56) {
        paragraphs.push(paragraph.trim());
        paragraph = '';
      }
      paragraph += sentence;
    }
    if (paragraph.trim()) paragraphs.push(paragraph.trim());
    return paragraphs;
  }).join('\n\n');
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));

const kindTitles = { choice: '选择题', fill: '填空题', written: '解答题' };

function normalizeLabel(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/gu, '');
}

// Recover the original paper headings from the booklet Markdown so the website
// can reproduce the LaTeX page layout instead of an editorial rearrangement.
function parsePaperStructure(markdownText) {
  const structure = new Map();
  const segments = markdownText.split(/^## (\d{4}) 年数学一[ \t]*$/m);
  for (let index = 1; index < segments.length; index += 2) {
    const year = Number(segments[index]);
    const body = segments[index + 1] ?? '';
    const sections = [];
    const scores = new Map();
    for (const match of body.matchAll(/^#{2,4}[ \t]+(.+)$/gm)) {
      const text = match[1].trim();
      const section = /^([一二三四五六七八九十]+)、\s*(选择题|填空题|解答题)(?:[：:（(])?([\s\S]*)$/u.exec(text);
      if (section) {
        sections.push({
          label: section[1],
          title: section[2],
          note: section[3].replace(/[）)]\s*$/u, '').trim(),
        });
        continue;
      }
      const score = /本题满分\s*([0-9]+)\s*分/u.exec(text);
      const label = /^(\(?[0-9]{1,2}\)?[.．、]?|[一二三四五六七八九十]+、)/u.exec(text);
      if (score && label) scores.set(normalizeLabel(label[1]), Number(score[1]));
    }
    structure.set(year, { sections, scores });
  }
  return structure;
}

function loadDerivations(questions) {
  const directory = join(analysis, 'derivations');
  const required = new Set(questions.filter(q => q.kind !== 'choice').map(q => q.id));
  const solutions = new Map();
  for (const name of readdirSync(directory).filter(file => /^\d{4}\.txt$/.test(file))) {
    const lines = readFileSync(join(directory, name), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      const split = line.indexOf('|');
      const id = line.slice(0, split);
      if (!id.startsWith(name.slice(0, 4)) || !required.delete(id)) {
        throw new Error('Unknown or repeated solution: ' + id);
      }
      const body = line.slice(split + 1).trim()
        .replace(/\$\$([^$]+)\$\$|\$([^$]+)\$/gu, (_, display, inline) =>
          display ? '\n\n\\[' + display + '\\]\n\n' : '\\(' + inline + '\\)')
        .replaceAll('||', '\n\n');
      if (!body || body.includes('$')) throw new Error('Invalid solution: ' + id);
      solutions.set(id, renderQuestion(body, id + ' derivation', { solutionLayout: true }));
    }
  }
  if (required.size) throw new Error('Missing solutions: ' + [...required].join(', '));
  return solutions;
}

function writeGzip(path, data) {
  writeFileSync(`${path}.gz`, gzipSync(data, { level: 9 }));
}

const versions = {};
function writeGzippedJson(path, data) {
  const json = Buffer.from(JSON.stringify(data));
  writeFileSync(path, json);
  writeGzip(path, json);
  const key = path.slice(site.length + 1).replaceAll('\\', '/');
  versions[key] = createHash('sha256').update(json).digest('hex').slice(0, 20);
}

function correctedChoice({ id, text }, corrections) {
  for (const [original, corrected] of corrections[id] ?? []) {
    if (!original || text.split(original).length !== 2) {
      throw new Error(`Choice correction does not identify unique source text: ${id}`);
    }
    text = text.replace(original, () => corrected);
  }
  return text;
}

function renderChoice({ id, text }, solution) {
  const masked = text.replace(mathPattern, match => ' '.repeat(match.length));
  const markers = [...masked.matchAll(optionPattern)];
  if (markers.map(match => match[1] ?? match[2]).join('') !== 'ABCD') {
    throw new Error(`Expected choices A–D in ${id}`);
  }
  const stem = text.slice(0, markers[0].index).trim();
  const options = markers.map((match, index) => {
    const option = text.slice(match.index + match[0].length, markers[index + 1]?.index).trim();
    if (!option) throw new Error(`Empty choice in ${id} at position ${index + 1}`);
    return option;
  });
  if (!stem || !/^[A-D]$/.test(solution?.answer) || !solution.explanation?.trim()) {
    throw new Error(`Missing stem, answer or explanation for ${id}`);
  }
  const answers = solution.accepted ?? [solution.answer];
  if (!Array.isArray(answers) || !answers.includes(solution.answer) ||
      answers.some(answer => !/^[A-D]$/.test(answer)) || new Set(answers).size !== answers.length) {
    throw new Error(`Invalid accepted answers in ${id}`);
  }
  const duplicates = options.filter((option, index) => options.indexOf(option) !== index);
  if (duplicates.length || answers.length > 1) {
    const allCorrectOptionsMatch = answers.every(answer => options['ABCD'.indexOf(answer)] === options['ABCD'.indexOf(solution.answer)]);
    const contradictoryGrades = duplicates.some(option => {
      const positions = options.flatMap((candidate, i) => candidate === option ? ['ABCD'[i]] : []);
      return positions.some(letter => answers.includes(letter)) && positions.some(letter => !answers.includes(letter));
    });
    if (!solution.sourceNote?.trim() || !allCorrectOptionsMatch || contradictoryGrades) {
      throw new Error(`Unexplained or inconsistently graded duplicate options in ${id}`);
    }
  }
  return {
    stem: renderQuestion(stem, id),
    options: options.map(option => renderQuestion(option, id)),
    answers,
    explanation: renderQuestion(solution.explanation, `${id} solution`, { solutionLayout: true }),
    ...(solution.sourceNote ? { sourceNote: solution.sourceNote } : {}),
  };
}

if (process.argv.includes('--math-smoke')) {
  const input = readFileSync(join(project, 'booklet/papers.md'), 'utf8');
  renderQuestion(input, 'booklet-smoke');
  writeFileSync(join(analysis, 'katex-smoke.json'), JSON.stringify(warnings, null, 2));
  console.log(`Checked ${expressionCount} formulas with ${warnings.length} rendering errors`);
} else {
  const taxonomy = readJson(join(analysis, 'taxonomy.json'));
  const source = [...readJson(join(analysis, 'questions.json')), ...readJson(join(analysis, 'questions-supplement.json'))];
  for (const question of source) {
    const { year, number, id, text, kind } = question;
    if (!Number.isInteger(year) || !Number.isInteger(number) || number < 1 ||
        id !== year + '-' + String(number).padStart(2, '0') ||
        !Object.hasOwn(kindTitles, kind) || !text?.trim()) {
      throw new Error('Invalid question: ' + id);
    }
  }
  const scoresById = new Map(source.filter(question => Number.isInteger(question.score))
    .map(question => [question.id, question.score]));
  const correctionFile = join(analysis, 'choice-corrections.json');
  const corrections = existsSync(correctionFile) ? readJson(correctionFile) : {};
  const labels = {};
  for (const file of readdirSync(analysis).filter(name => /^class-.*\.json$/.test(name))) {
    for (const [id, topics] of Object.entries(readJson(join(analysis, file)))) {
      if (Object.hasOwn(labels, id)) throw new Error(`Duplicate classification: ${id}`);
      labels[id] = topics;
    }
  }
  const knownTopics = new Set(taxonomy.subjects.flatMap(subject => subject.topics.map(topic => topic.id)));
  const questions = source.map(question => {
    const { id, year, number, label, kind, page } = question;
    const text = kind === 'choice' ? correctedChoice(question, corrections) : question.text;
    const assigned = labels[id];
    if (!Array.isArray(assigned) || assigned.length === 0 || assigned.some(topic => !knownTopics.has(topic))) {
      throw new Error(`Missing or unknown topic for ${id}`);
    }
    if (new Set(assigned).size !== assigned.length) throw new Error(`Duplicate topic for ${id}`);
    const [topic, ...related] = assigned;
    return { id, year, number, label, kind, text, html: renderQuestion(text, id), topic, related, page };
  });
  if (Object.keys(labels).length !== questions.length) {
    throw new Error(`Expected ${questions.length} classifications; found ${Object.keys(labels).length}`);
  }
  if (new Set(questions.map(question => question.id)).size !== questions.length) throw new Error('Duplicate question ID');
  mkdirSync(site, { recursive: true });
  const katexAssets = join(site, 'assets/katex');
  mkdirSync(katexAssets, { recursive: true });
  const fullKatex = join(project, 'node_modules/katex/dist');
  cpSync(join(fullKatex, 'katex.min.js'), join(katexAssets, 'katex.min.js'));
  const vendor = join(site, 'assets/vendor');
  mkdirSync(vendor, { recursive: true });
  const markdownAssets = join(project, 'node_modules/markdown-it');
  cpSync(join(markdownAssets, 'dist/markdown-it.min.js'), join(vendor, 'markdown-it.min.js'));
  cpSync(join(markdownAssets, 'LICENSE'), join(vendor, 'markdown-it.LICENSE'));
  cpSync(join(fullKatex, 'katex.min.css'), join(katexAssets, 'katex.min.css'));
  cpSync(join(project, 'node_modules/katex/LICENSE'), join(katexAssets, 'LICENSE'));
  const fonts = join(katexAssets, 'fonts');
  mkdirSync(fonts, { recursive: true });
  for (const file of readdirSync(join(fullKatex, 'fonts')).filter(name => name.endsWith('.woff2'))) {
    cpSync(join(fullKatex, 'fonts', file), join(fonts, file));
  }
  const images = join(site, 'images');
  mkdirSync(images, { recursive: true });
  const referencedImages = new Set(questions.flatMap(question =>
    [...question.text.matchAll(/\]\(images\/((?:page-\d{3}-\d{2}|supplement-\d{4}-[a-f0-9]+)\.svg)\)/g)].map(match => match[1])));
  for (const filename of referencedImages) {
    const origin = join(project, 'booklet/images', filename);
    if (!existsSync(origin)) throw new Error(`Missing diagram: ${filename}`);
    cpSync(origin, join(images, filename));
  }
  const bank = {
    edition: '2026',
    subjects: taxonomy.subjects,
    questions,
  };
  const questionsByYear = new Map();
  for (const question of questions) {
    if (!questionsByYear.has(question.year)) questionsByYear.set(question.year, []);
    questionsByYear.get(question.year).push(question);
  }
  for (let year = 2000; year <= 2025; year++) {
    if (!questionsByYear.has(year)) throw new Error('Missing paper: ' + year);
  }
  for (const [year, list] of questionsByYear) {
    list.sort((a, b) => a.number - b.number);
    if (list.some((question, i) => question.number !== i + 1)) {
      throw new Error('Nonconsecutive question numbers in ' + year);
    }
  }
  const catalogQuestions = questions.map(({ html, ...question }) => question);
  const choices = questions.filter(question => question.kind === 'choice');
  const solutions = new Map();
  for (const file of readdirSync(analysis).filter(name => /^solutions-\d{4}-\d{4}\.json$/.test(name))) {
    for (const [id, solution] of Object.entries(readJson(join(analysis, file)))) {
      if (solutions.has(id)) throw new Error(`Duplicate solution: ${id}`);
      solutions.set(id, solution);
    }
  }
  if (solutions.size !== choices.length) {
    throw new Error(`Expected ${choices.length} practice solutions; found ${solutions.size}`);
  }
  const practiceEntries = new Map();
  const choiceEntries = new Map();
  for (const choice of choices) {
    const entry = renderChoice(choice, solutions.get(choice.id));
    choiceEntries.set(choice.id, entry);
    if (!practiceEntries.has(choice.year)) practiceEntries.set(choice.year, []);
    practiceEntries.get(choice.year).push([choice.id, entry]);
  }
  const derivations = loadDerivations(questions);
  const paperStructure = parsePaperStructure(readFileSync(join(project, 'booklet/papers.md'), 'utf8'));
  if (warnings.length) {
    writeFileSync(join(analysis, 'math-render-warnings.json'), JSON.stringify(warnings, null, 2));
    throw new Error('Formula rendering failed. See math-render-warnings.json');
  }
  for (const directory of ['questions', 'practice', 'papers', 'derivations']) {
    mkdirSync(join(site, directory), { recursive: true });
  }
  for (const [year, list] of questionsByYear) {
    const written = list.filter(q => q.kind !== 'choice').map(q => [q.id, derivations.get(q.id)]);
    writeGzippedJson(join(site, 'derivations', year + '.json'), Object.fromEntries(written));
    const entries = list.map(({ id, html }) => [id, html]);
    writeGzippedJson(join(site, 'questions', year + '.json'), Object.fromEntries(entries));
    writeGzippedJson(join(site, 'practice', year + '.json'), Object.fromEntries(practiceEntries.get(year) ?? []));
    const structure = paperStructure.get(year) ?? { sections: [], scores: new Map() };
    const sections = [];
    let headingIndex = 0;
    let section = null;
    for (const question of list) {
      if (!section || section.kind !== question.kind) {
        const expected = kindTitles[question.kind];
        let heading = structure.sections[headingIndex];
        if (heading?.title === expected) headingIndex += 1;
        else {
          const scored = list.filter(item => item.kind === question.kind && scoresById.has(item.id));
          const points = scored.reduce((sum, item) => sum + scoresById.get(item.id), 0);
          heading = { label: scored.length ? ['一', '二', '三'][sections.length] : '', title: expected,
            note: scored.length ? '共 ' + scored.length + ' 题，' + points + ' 分' : '' };
        }
        section = { label: heading.label, title: heading.title, note: heading.note, kind: question.kind, questions: [] };
        sections.push(section);
      }
      const entry = { id: question.id, label: question.label, kind: question.kind, html: question.html };
      const choice = choiceEntries.get(question.id);
      if (choice) {
        entry.stem = choice.stem;
        entry.options = choice.options;
        delete entry.html;
      }
      const score = scoresById.get(question.id) ?? structure.scores.get(normalizeLabel(question.label));
      if (score) entry.score = score;
      section.questions.push(entry);
    }
    // Only show per-question scores when the whole section carries them, so the
    // reproduced paper never mixes labelled and unlabelled questions.
    for (const item of sections) {
      if (item.questions.some(question => !question.score)) {
        for (const question of item.questions) delete question.score;
      }
    }
    writeGzippedJson(join(site, 'papers', `${year}.json`), {
      year,
      sections: sections.map(({ kind, ...rest }) => rest),
      ...(list.some(question => scoresById.has(question.id)) ? {
        source: 'https://github.com/TsekaLuk/Kaoyan-Math1-Papers/tree/3151b4a',
      } : {}),
    });
  }
  writeGzippedJson(join(site, 'catalog.json'), { ...bank, questions: catalogQuestions });
  writeGzippedJson(join(site, 'bank.json'), bank);
  // Only full-text searches need the original LaTeX strings.
  const index = catalogQuestions.map(({ text, ...metadata }) => metadata);
  writeGzippedJson(join(site, 'index.json'), { ...bank, questions: index, versions });
  for (const asset of ['app.js', 'ink.js', 'styles.css', 'assets/katex/katex.min.css', 'assets/vendor/three.module.min.js']) {
    const path = join(site, asset);
    writeGzip(path, readFileSync(path));
  }
  writeFileSync(join(analysis, 'math-render-warnings.json'), JSON.stringify(warnings, null, 2));
  console.log(`${questions.length} questions, ${choices.length + derivations.size} worked solutions, ${knownTopics.size} outline topics, ${expressionCount} formulas, ${referencedImages.size} diagrams`);
}
