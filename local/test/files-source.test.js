import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { finishReview } from './helpers.js';
import { createMatter } from '../matter.js';
import { nameChosenFiles } from '../run.js';

// A run whose source is individual files, not a folder. Made-up files only.

const FAST = { N: 2 ** 12, r: 8, p: 1 };
const PASSWORD = 'a long test password';

async function snapshot(dir) {
  const out = {};
  async function visit(p) {
    const st = await lstat(p);
    const rel = path.relative(dir, p) || '.';
    if (st.isDirectory()) {
      out[rel] = { entries: (await readdir(p)).sort(), mtime: st.mtimeMs };
      for (const name of out[rel].entries) await visit(path.join(p, name));
    } else out[rel] = { sha: createHash('sha256').update(await readFile(p)).digest('hex'), mtime: st.mtimeMs, size: st.size };
  }
  await visit(dir);
  return out;
}

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cloak-files-'));
  const a = path.join(root, 'Client papers');
  const b = path.join(root, 'Other side');
  await mkdir(a);
  await mkdir(b);
  const letterA = path.join(a, 'Letter.txt');
  const letterB = path.join(b, 'Letter.txt');
  await writeFile(letterA, 'Dear Encik Rahman bin Salleh, the deposit of RM 12,500.00 was paid on 3 March 2023.\n');
  await writeFile(letterB, 'Puan Tan Siew Lan writes: the sale of Lot 4821 stands. Contact siew.lan@mail.example.\n');
  const boundary = 'XBOUNDARYX';
  const email = ['From: "Rahman bin Salleh" <rahman@mail.example>', 'To: office@firm.example', 'Subject: The deposit', `Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`, 'Content-Type: text/plain', '', 'Please see the note attached.', `--${boundary}`, 'Content-Type: text/plain; name="note.txt"', 'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment; filename="note.txt"', '', Buffer.from('Note: Puan Aminah binti Yusof will sign on Friday.').toString('base64'), `--${boundary}--`, ''].join('\r\n');
  const mail = path.join(a, 'The deposit.eml');
  await writeFile(mail, email);
  const bad = path.join(b, 'Old memo.doc');
  await writeFile(bad, Buffer.from('old word bytes that Cloak cannot read'));
  const { session } = await createMatter({ testMatter: true, dir: path.join(root, 'matter'), password: PASSWORD, user: 'tester', kdf: FAST });
  return { root, a, b, letterA, letterB, mail, bad, session };
}

test('the names of chosen files: base names, with the parent folder only where two clash, the same every time', () => {
  const r1 = nameChosenFiles(['/x/one/Letter.txt', '/x/two/Letter.txt', '/x/two/Other.txt']);
  assert.deepEqual(r1.map((f) => f.rel).sort(), ['Other.txt', 'one/Letter.txt', 'two/Letter.txt']);
  const r2 = nameChosenFiles(['/x/two/Other.txt', '/x/two/Letter.txt', '/x/one/Letter.txt', '/x/one/Letter.txt']);
  assert.deepEqual(r2.map((f) => f.rel).sort(), r1.map((f) => f.rel).sort());
  // Same parent name too: more of the path is used.
  assert.deepEqual(nameChosenFiles(['/p/a/x/Letter.txt', '/q/a/x/Letter.txt']).map((f) => f.rel), ['p/a/x/Letter.txt', 'q/a/x/Letter.txt']);
});

test('a run from chosen files: same names kept apart, an email with its attachment, an unreadable file blocked, originals untouched', async () => {
  const { root, a, b, letterA, letterB, mail, bad, session } = await setup();
  const before = { a: await snapshot(a), b: await snapshot(b) };
  const run = await session.cloakFolder({ files: [letterB, mail, letterA, bad] });
  const rels = run.files.map((f) => f.rel);
  assert.ok(rels.includes('Client papers/Letter.txt') && rels.includes('Other side/Letter.txt'), 'two files with one name are told apart by their folder');
  assert.ok(rels.includes('The deposit.eml'), 'a file with a unique name keeps its base name');
  const att = run.files.find((f) => f.inside && /note\.txt$/.test(f.rel));
  assert.ok(att, 'the attachment inside the email is read as its own file');
  assert.equal(att.status, 'cloaked');
  assert.equal(run.files.find((f) => f.rel === 'Old memo.doc').status, 'unreadable', 'an unreadable file is blocked');
  assert.equal(run.total, 4);
  assert.equal(run.report.source.kind, '4 individual files');
  assert.equal(run.report.totals.unreadable_blocked, 1);
  for (const f of run.files.filter((x) => x.status === 'cloaked')) assert.ok(f.fingerprint && f.out && /^\d{3}-/.test(f.out), 'numbers come from the content fingerprint');

  // A second run with the files in another order: same names, same numbers.
  const again = await session.cloakFolder({ files: [bad, letterA, mail, letterB] });
  const key = (r) => r.files.map((f) => `${f.rel}=${f.out}`).sort().join('|');
  assert.equal(key(again), key(run));

  // The review and export work; the files are not changed, nothing is written beside them.
  await finishReview(session);
  await assert.rejects(session.export({ outDir: a }), /same folder as one of the documents/);
  const out = path.join(root, 'cloaked');
  await session.export({ outDir: out });
  const written = await readdir(out);
  assert.ok(written.filter((n) => n.endsWith('.cloaked.txt')).length >= 4);
  const text = (await Promise.all(written.filter((n) => n.endsWith('.txt')).map((n) => readFile(path.join(out, n), 'utf8')))).join('\n');
  for (const real of ['Rahman', 'Siew Lan', 'Aminah', '12,500.00', 'siew.lan@mail.example']) assert.ok(!text.includes(real), `${real} is hidden`);
  const report = JSON.parse(await readFile(path.join(out, 'cloak-report.json'), 'utf8'));
  assert.equal(report.source.read_only, true);
  assert.deepEqual({ a: await snapshot(a), b: await snapshot(b) }, before, 'the chosen files and their folders are exactly as they were');
  assert.deepEqual((await readdir(root)).sort(), ['Client papers', 'Other side', 'cloaked', 'matter']);
});

test('adding a file to a run keeps the existing files\' numbers and the key', async () => {
  const { letterA, letterB, session } = await setup();
  const first = await session.cloakFolder({ files: [letterA] });
  const numberA = first.files[0].out;
  const second = await session.cloakFolder({ files: [letterA, letterB] });
  assert.equal(second.files.find((f) => f.rel.endsWith('Client papers/Letter.txt')).out, numberA);
  assert.equal(second.files.length, 2);
});

test('a chosen file in a synced folder is refused for the matter and the export, and a folder is not accepted as a file', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cloak-files-sync-'));
  const drive = path.join(root, 'iManage Drive', 'Library', 'Workspace');
  await mkdir(drive, { recursive: true });
  const synced = path.join(drive, 'Letter.txt');
  await writeFile(synced, 'Dear Encik Rahman bin Salleh, thank you.\n');
  const plain = path.join(root, 'Plain.txt');
  await writeFile(plain, 'Puan Tan Siew Lan agrees.\n');
  const inDrive = path.join(root, 'iManage Drive', 'matter');
  await assert.rejects(createMatter({ testMatter: true, dir: inDrive, password: PASSWORD, kdf: FAST }), /iManage Drive/);
  const { session } = await createMatter({ testMatter: true, dir: path.join(root, 'work', 'matter'), password: PASSWORD, user: 'tester', kdf: FAST });
  const run = await session.cloakFolder({ files: [plain, synced] });
  assert.equal(run.locations.length, 1);
  assert.equal(run.locations[0].label, 'iManage Drive');
  assert.match(run.report.source.kind, /some in iManage Drive/);
  await finishReview(session);
  await assert.rejects(session.export({ outDir: path.join(root, 'iManage Drive', 'out') }), /Choose a folder outside iManage Drive/);
  await assert.rejects(session.cloakFolder({ files: [path.join(root, 'work')] }), /folder, not a file/);
  await assert.rejects(session.cloakFolder({ files: [path.join(root, 'work', 'matter', 'log.jsonl')] }), /inside the matter folder/);
});

test('a chosen file that is only a placeholder in a synced folder is asked about and not opened', async () => {
  const { letterA, letterB, session } = await setup();
  let asked = null;
  const run = await session.cloakFolder({ files: [letterA, letterB], detectStubs: async (dir, files) => files.filter((f) => f === letterB), onCloudOnly: async (n) => { asked = n; return false; } });
  assert.deepEqual(asked, ['Other side/Letter.txt']);
  assert.match(run.files.find((f) => f.rel === 'Other side/Letter.txt').reasons[0], /Not downloaded yet/);
  assert.equal(run.files.find((f) => f.rel === 'Client papers/Letter.txt').status, 'cloaked');
});
