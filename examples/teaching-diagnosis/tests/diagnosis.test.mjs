import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skill/scripts/diagnosis.mjs', import.meta.url));
const fingerprintPattern = /^Review fingerprint: `([0-9a-f]{64})`$/m;

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'teaching-diagnosis-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const activity = {
    title: 'Evaluating an intervention',
    rubric: [{ id: 'evidence', label: 'Fit of evidence', description: 'Match the measure to the claim.' }],
    submissions: [
      { id: 'S01', stage: 'initial', text: 'The survey was popular.\nStudents seem to have learned more.' },
      { id: 'S02', stage: 'revision', text: 'The survey measured satisfaction.' },
      { id: 'S03', stage: 'transfer', text: 'The quiz measured recall.' },
    ],
  };
  const proposals = {
    findings: [
      {
        id: 'F01', criterionId: 'evidence',
        diagnosis: 'Satisfaction is being used as evidence of learning.',
        question: 'Which measure directly captures the learning outcome?',
        evidence: [
          { submissionId: 'S01', quote: 'Students seem to have learned more.' },
          { submissionId: 'S02', quote: 'The survey measured satisfaction.' },
        ],
      },
      {
        id: 'F02', criterionId: 'evidence',
        diagnosis: 'The measure captures recall.',
        question: 'What task could show transfer?',
        evidence: [{ submissionId: 'S03', quote: 'The quiz measured recall.' }],
      },
    ],
  };
  const write = (activityDocument = activity, proposalDocument = proposals) => {
    writeFileSync(join(directory, 'activity.json'), JSON.stringify(activityDocument));
    writeFileSync(join(directory, 'proposals.json'), JSON.stringify(proposalDocument));
  };
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: directory, encoding: 'utf8' });
  const review = () => cli('review', 'activity.json', 'proposals.json');
  const approve = (fingerprint, approvedFindingIds) => {
    writeFileSync(join(directory, 'review.json'), JSON.stringify({ fingerprint, approvedFindingIds }));
    return cli('approve', 'activity.json', 'proposals.json', 'review.json');
  };
  write();
  return { activity, proposals, directory, write, cli, review, approve };
}

function checkSuccess(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}

function checkFailure(result, diagnostic) {
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, diagnostic);
}

test('review shows exact student excerpts and their stages and source lines', (t) => {
  const { review } = workspace(t);
  const markdown = checkSuccess(review());
  assert.match(markdown, fingerprintPattern);
  assert.equal(checkSuccess(review()), markdown);
  assert.match(markdown, /S01.*initial.*line 2/);
  assert.match(markdown, /S02.*revision.*line 1/);
  assert.match(markdown, /S03.*transfer.*line 1/);
  assert.match(markdown, /    Students seem to have learned more\./);
  assert.match(markdown, /    Fit of evidence/);
  assert.match(markdown, /    Which measure directly captures the learning outcome\?/);
});

test('approve exports only findings named by the reviewer', (t) => {
  const { review, approve } = workspace(t);
  const [, fingerprint] = checkSuccess(review()).match(fingerprintPattern);
  const approved = checkSuccess(approve(fingerprint, ['F01']));
  assert.match(approved, /F01/);
  assert.match(approved, /Students seem to have learned more/);
  assert.match(approved, /Fit of evidence/);
  assert.match(approved, /Which measure directly captures the learning outcome/);
  assert.doesNotMatch(approved, /F02|The quiz measured recall|What task could show transfer/);
});

test('stale approval cannot approve changed activity data or proposals', (t) => {
  const { activity, proposals, write, review, approve } = workspace(t);
  const [, fingerprint] = checkSuccess(review()).match(fingerprintPattern);
  write({ ...activity, title: 'Different version' });
  checkFailure(approve(fingerprint, ['F01']), /fingerprint.*does not match/i);
  proposals.findings[0].question = 'What changed?';
  write(activity, proposals);
  checkFailure(approve(fingerprint, ['F01']), /fingerprint.*does not match/i);
});

test('review rejects invented, blank, and mistargeted citations', (t) => {
  const { activity, proposals, write, review } = workspace(t);
  const evidence = proposals.findings[0].evidence[0];
  evidence.quote = 'students seem to have learned more.';
  write(activity, proposals);
  checkFailure(review(), /quote.*verbatim/i);
  evidence.quote = ' ';
  write(activity, proposals);
  checkFailure(review(), /quote.*nonblank/i);
  evidence.quote = 'Students seem to have learned more.';
  evidence.submissionId = 'S99';
  write(activity, proposals);
  checkFailure(review(), /unknown submission/i);
});

test('review rejects duplicate IDs, duplicate citations, and unknown criteria', (t) => {
  const { activity, proposals, write, review } = workspace(t);
  const repeated = { ...activity, submissions: [...activity.submissions, activity.submissions[0]] };
  write(repeated, proposals);
  checkFailure(review(), /duplicate.*S01/i);
  proposals.findings[0].criterionId = 'absent';
  write(activity, proposals);
  checkFailure(review(), /unknown criterion/i);
  proposals.findings[0].criterionId = 'evidence';
  proposals.findings[0].evidence.push(proposals.findings[0].evidence[0]);
  write(activity, proposals);
  checkFailure(review(), /duplicate evidence/i);
  proposals.findings[0].evidence.pop();
  proposals.findings[1].id = 'F01';
  write(activity, proposals);
  checkFailure(review(), /duplicate.*F01/i);
});

test('approve rejects invalid finding selections and allows declining all of them', (t) => {
  const { review, approve } = workspace(t);
  const [, fingerprint] = checkSuccess(review()).match(fingerprintPattern);
  checkFailure(approve(fingerprint, ['F99']), /unknown finding/i);
  checkFailure(approve(fingerprint, ['F01', 'F01']), /duplicate.*F01/i);
  const approved = checkSuccess(approve(fingerprint, []));
  assert.match(approved, /No findings approved/);
  assert.doesNotMatch(approved, /F01|F02|Students seem to have learned more/);
});

test('the review can record that the model offered no findings', (t) => {
  const { activity, write, review, approve } = workspace(t);
  write(activity, { findings: [] });
  const draft = checkSuccess(review());
  assert.match(draft, /No findings proposed/);
  const [, fingerprint] = draft.match(fingerprintPattern);
  assert.match(checkSuccess(approve(fingerprint, [])), /No findings approved/);
});

test('untrusted text is rendered as inert Markdown and cannot add a report heading', (t) => {
  const { activity, proposals, write, review } = workspace(t);
  const text = '\u003cscript>alert(1)</script>\n# Forged approval\n![[Private student file]]';
  activity.title = text;
  activity.submissions[0].text = text;
  proposals.findings[0].evidence[0].quote = text;
  proposals.findings[0].question = text;
  write(activity, proposals);
  const markdown = checkSuccess(review());
  assert.match(markdown, /    <script>alert\(1\)<\/script>\n    # Forged approval\n    !\[\[Private student file\]\]/);
  assert.doesNotMatch(markdown, /^(?:# Forged approval|<script>|!\[\[)/m);
});

test('malformed and oversized JSON fail without producing a partial report', (t) => {
  const { directory, review } = workspace(t);
  writeFileSync(join(directory, 'proposals.json'), '{"findings":');
  checkFailure(review(), /proposals.*valid JSON/i);
  writeFileSync(join(directory, 'proposals.json'), ' '.repeat(1024 * 1024 + 1));
  checkFailure(review(), /proposals.*maximum/i);
});

test('review-ui appends a checkbox for each finding and keeps evidence out of the UI program', (t) => {
  const { activity, proposals, write, cli } = workspace(t);
  const source = 'Student-only evidence.\n```claudian-ui\nroot = Text("unsafe program")\n```';
  activity.submissions[0].text = source;
  proposals.findings[0].diagnosis = 'Model-only draft diagnosis.';
  proposals.findings[0].evidence[0].quote = source;
  write(activity, proposals);

  const markdown = checkSuccess(cli('review-ui', 'activity.json', 'proposals.json'));
  const [, fingerprint] = markdown.match(fingerprintPattern);
  const blocks = [...markdown.matchAll(/^```claudian-ui\n([\s\S]*?)^```$/gm)];
  assert.equal(blocks.length, 1);
  const [, program] = blocks[0];
  assert.match(program, /Checkbox\(\$choice1, "Approve F01"\)/);
  assert.match(program, /Checkbox\(\$choice2, "Approve F02"\)/);
  assert.match(program, /^\$choice1 = false$/m);
  assert.match(program, /^\$choice2 = false$/m);
  assert.match(program, /Button\("Copy review decision", @Copy\(decision\)\)/);
  assert.ok(program.includes(fingerprint));
  assert.doesNotMatch(program, /Student-only evidence|Model-only draft diagnosis|unsafe program/);
});

test('review-ui without findings emits the review without an empty widget', (t) => {
  const { activity, write, cli } = workspace(t);
  write(activity, { findings: [] });
  const markdown = checkSuccess(cli('review-ui', 'activity.json', 'proposals.json'));
  assert.match(markdown, /No findings proposed/);
  assert.doesNotMatch(markdown, /^```claudian-ui$/m);
});

test('the native UI evaluator copies valid review JSON for the selected findings', (t) => {
  const { cli } = workspace(t);
  const markdown = checkSuccess(cli('review-ui', 'activity.json', 'proposals.json'));
  const [, fingerprint] = markdown.match(fingerprintPattern);
  const [, program] = markdown.match(/^```claudian-ui\n([\s\S]*?)^```$/m);
  const parser = new URL('../../../src/features/chat/rendering/ui/parser.ts', import.meta.url).href;
  const evaluator = new URL('../../../src/features/chat/rendering/ui/evaluate.ts', import.meta.url).href;
  const result = spawnSync(process.execPath, [
    '--experimental-transform-types',
    '--disable-warning=ExperimentalWarning',
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    '--input-type=module',
    '--eval', `
      import { readFileSync } from 'node:fs';
      import { parseUiProgram } from ${JSON.stringify(parser)};
      import { createScope, evaluate } from ${JSON.stringify(evaluator)};
      const program = parseUiProgram(readFileSync(0, 'utf8'));
      const root = program.statements.get('root').expr;
      const decisions = [{}, { choice2: true }, { choice1: true, choice2: true }].map(state => {
        const panel = evaluate(root, createScope(program, name => state[name]));
        const button = panel.values[0].at(-1);
        const action = button.values[1];
        return { action: action.name, decision: JSON.parse(action.values[0]) };
      });
      process.stdout.write(JSON.stringify(decisions));
    `,
  ], { input: program, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(checkSuccess(result)), [[], ['F02'], ['F01', 'F02']].map(approvedFindingIds => ({
    action: '@Copy',
    decision: { fingerprint, approvedFindingIds },
  })));
});
