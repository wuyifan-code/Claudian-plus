import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

const MAX_INPUT_BYTES = 1024 * 1024;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const UNSAFE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const STAGES = ['initial', 'revision', 'transfer'];
const USAGE = [
  'Usage: node diagnosis.mjs review <activity.json> <proposals.json>',
  '       node diagnosis.mjs review-ui <activity.json> <proposals.json>',
  '       node diagnosis.mjs approve <activity.json> <proposals.json> <review.json>',
].join('\n');

function readJson(path, label) {
  let file;
  let bytes;
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const status = fstatSync(file);
    if (!status.isFile()) throw new Error('not a regular file');
    if (status.size > MAX_INPUT_BYTES) throw new Error('exceeds maximum size of 1 MiB');

    const buffer = Buffer.alloc(MAX_INPUT_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const length = readSync(file, buffer, offset, buffer.length - offset, null);
      if (length === 0) break;
      offset += length;
    }
    if (offset > MAX_INPUT_BYTES) throw new Error('exceeds maximum size of 1 MiB');
    bytes = buffer.subarray(0, offset);
  } catch (error) {
    const detail = error.code ? `could not read file (${error.code})` : error.message;
    throw new Error(`${label}: ${detail}`);
  } finally {
    if (file !== undefined) closeSync(file);
  }

  try {
    return { bytes, data: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    throw new Error(`${label} must contain valid JSON encoded as UTF-8`);
  }
}

function requireObject(value, field, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be an object`);
  }
  if (Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error(`${field} accepts only these fields: ${keys.join(', ')}`);
  }
}

function requireList(value, field, minimum, maximum) {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
    throw new Error(`${field} must be an array with ${minimum} to ${maximum} entries`);
  }
}

function requireText(value, field, maximum) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be nonblank text`);
  }
  if (value.length > maximum || UNSAFE_CONTROL.test(value)) {
    throw new Error(`${field} must have at most ${maximum} characters and no unsupported control characters`);
  }
}

function requireId(value, field) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new Error(`${field} must be an identifier of up to 32 letters, digits, hyphens, or underscores, starting with a letter or digit`);
  }
}

function requireUnique(seen, id, field) {
  if (seen.has(id)) throw new Error(`${field} has duplicate identifier ${id}`);
  seen.add(id);
}

function validateActivity(activity) {
  requireObject(activity, 'activity', ['title', 'rubric', 'submissions']);
  requireText(activity.title, 'activity.title', 200);
  requireList(activity.rubric, 'activity.rubric', 1, 40);
  requireList(activity.submissions, 'activity.submissions', 1, 200);

  const criteria = new Set();
  for (const [index, item] of activity.rubric.entries()) {
    const field = `activity.rubric[${index}]`;
    requireObject(item, field, ['id', 'label', 'description']);
    requireId(item.id, `${field}.id`);
    requireUnique(criteria, item.id, field);
    requireText(item.label, `${field}.label`, 160);
    requireText(item.description, `${field}.description`, 4000);
  }

  const submissions = new Set();
  for (const [index, item] of activity.submissions.entries()) {
    const field = `activity.submissions[${index}]`;
    requireObject(item, field, ['id', 'stage', 'text']);
    requireId(item.id, `${field}.id`);
    requireUnique(submissions, item.id, field);
    if (!STAGES.includes(item.stage)) {
      throw new Error(`${field}.stage must be initial, revision, or transfer`);
    }
    requireText(item.text, `${field}.text`, 16000);
  }
}

function validateProposals(proposals, criteria, submissions) {
  requireObject(proposals, 'proposals', ['findings']);
  requireList(proposals.findings, 'proposals.findings', 0, 100);
  const findings = new Set();
  for (const [index, item] of proposals.findings.entries()) {
    const field = `proposals.findings[${index}]`;
    requireObject(item, field, ['id', 'criterionId', 'diagnosis', 'question', 'evidence']);
    requireId(item.id, `${field}.id`);
    requireUnique(findings, item.id, field);
    requireId(item.criterionId, `${field}.criterionId`);
    if (!criteria.has(item.criterionId)) {
      throw new Error(`${field} refers to unknown criterion ${item.criterionId}`);
    }
    requireText(item.diagnosis, `${field}.diagnosis`, 4000);
    requireText(item.question, `${field}.question`, 4000);
    requireList(item.evidence, `${field}.evidence`, 1, 20);

    const citations = new Set();
    for (const [index, evidence] of item.evidence.entries()) {
      const locator = `${field}.evidence[${index}]`;
      requireObject(evidence, locator, ['submissionId', 'quote']);
      requireId(evidence.submissionId, `${locator}.submissionId`);
      requireText(evidence.quote, `${locator}.quote`, 1500);
      const source = submissions.get(evidence.submissionId);
      if (!source) throw new Error(`${locator} refers to unknown submission ${evidence.submissionId}`);
      if (!source.text.includes(evidence.quote)) {
        throw new Error(`${locator}.quote is not a verbatim excerpt from submission ${source.id}`);
      }
      const citation = JSON.stringify([evidence.submissionId, evidence.quote]);
      if (citations.has(citation)) throw new Error(`${locator} is duplicate evidence`);
      citations.add(citation);
    }
  }
  return findings;
}

function validateReview(review, fingerprint, findings) {
  requireObject(review, 'review', ['fingerprint', 'approvedFindingIds']);
  if (review.fingerprint !== fingerprint) {
    throw new Error('Review fingerprint does not match these inputs. Generate and inspect a fresh review.');
  }
  requireList(review.approvedFindingIds, 'review.approvedFindingIds', 0, 100);
  const approved = new Set();
  for (const id of review.approvedFindingIds) {
    requireId(id, 'review.approvedFindingIds');
    if (!findings.has(id)) throw new Error(`Review refers to unknown finding ${id}`);
    requireUnique(approved, id, 'review.approvedFindingIds');
  }
  return approved;
}

function reviewFingerprint(activity, proposals) {
  // Length prefixes keep the original byte streams unambiguous in the hash.
  return createHash('sha256')
    .update('claudian-plus:teaching-diagnosis:review:v1\n')
    .update(`${activity.length}\n`)
    .update(activity)
    .update(`${proposals.length}\n`)
    .update(proposals)
    .digest('hex');
}

function literalText(label, value) {
  // Indented Markdown code keeps arbitrary text inert, even when it contains fences or embeds.
  const lines = value.split(/\r\n?|\n/).map((line) => `    ${line}`);
  return [label, '', ...lines].join('\n');
}

function reviewWidget(findings, fingerprint) {
  const choices = findings.map(({ id }, index) => ({ id, state: `$choice${index + 1}` }));
  const widgets = choices.map(({ id, state }) => `Checkbox(${state}, ${JSON.stringify(`Approve ${id}`)})`);
  const selectedIds = choices.map(({ id, state }) => `${state} ? ${JSON.stringify(JSON.stringify(id))} : ""`);
  const prefix = JSON.stringify(`{"fingerprint":"${fingerprint}","approvedFindingIds":[`);
  return [
    '```claudian-ui',
    `root = Col([Text("Select findings to approve."), ${widgets.join(', ')}, Button("Copy review decision", @Copy(decision))])`,
    ...choices.map(({ state }) => `${state} = false`),
    `selection = [${selectedIds.join(', ')}]`,
    `decision = ${prefix} + @Join(@Filter(selection, "", "!=", ""), ",") + "]}"`,
    '```',
  ].join('\n');
}

function formatReport({ activity, proposals, criteria, submissions, fingerprint, approved, mode }) {
  const isDraft = mode !== 'approve';
  const findings = isDraft ? proposals.findings : proposals.findings.filter(({ id }) => approved.has(id));
  const sections = [
    isDraft ? '# Teaching diagnosis review' : '# Approved teaching diagnosis',
    literalText('Activity', activity.title),
    `Review fingerprint: \`${fingerprint}\``,
  ];
  if (isDraft) {
    sections.push('Pending teacher review. Check the rubric, source excerpts, and questions before selecting findings.');
  }
  if (findings.length === 0) {
    sections.push(isDraft ? 'No findings proposed.' : 'No findings approved.');
  }

  for (const finding of findings) {
    const criterion = criteria.get(finding.criterionId);
    sections.push(
      `## Finding \`${finding.id}\``,
      literalText(`Criterion \`${criterion.id}\``, `${criterion.label}\n${criterion.description}`),
      literalText('Diagnosis', finding.diagnosis),
      literalText('Follow-up question', finding.question),
    );
    for (const evidence of finding.evidence) {
      const source = submissions.get(evidence.submissionId);
      const start = source.text.indexOf(evidence.quote);
      const firstLine = source.text.slice(0, start).split(/\r\n?|\n/).length;
      const lastLine = firstLine + evidence.quote.split(/\r\n?|\n/).length - 1;
      const locator = firstLine === lastLine ? `line ${firstLine}` : `lines ${firstLine}–${lastLine}`;
      sections.push(literalText(`Evidence from \`${source.id}\` (${source.stage}, ${locator})`, evidence.quote));
    }
  }
  if (mode === 'review-ui' && findings.length > 0) sections.push(reviewWidget(findings, fingerprint));
  return `${sections.join('\n\n')}\n`;
}

function run([mode, activityPath, proposalsPath, reviewPath, ...extra]) {
  if (!activityPath || !proposalsPath || extra.length > 0
    || (mode !== 'approve' && reviewPath !== undefined)
    || (mode === 'approve' && !reviewPath)
    || !['review', 'review-ui', 'approve'].includes(mode)) {
    throw new Error(USAGE);
  }

  const activity = readJson(activityPath, 'activity');
  const proposals = readJson(proposalsPath, 'proposals');
  validateActivity(activity.data);
  const criteria = new Map(activity.data.rubric.map((item) => [item.id, item]));
  const submissions = new Map(activity.data.submissions.map((item) => [item.id, item]));
  const findings = validateProposals(proposals.data, criteria, submissions);
  const fingerprint = reviewFingerprint(activity.bytes, proposals.bytes);
  const approved = mode === 'approve'
    ? validateReview(readJson(reviewPath, 'review').data, fingerprint, findings)
    : null;
  return formatReport({
    activity: activity.data, proposals: proposals.data, criteria, submissions, fingerprint, approved, mode,
  });
}

try {
  process.stdout.write(run(process.argv.slice(2)));
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
