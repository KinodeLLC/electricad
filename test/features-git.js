const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../main/git');

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'electricad-git-features-')));
const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true }).trim();

(async () => {
  try {
    run('init', '-b', 'main');
    run('config', 'user.name', 'Test User');
    run('config', 'user.email', 'test@example.invalid');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha\n');
    run('add', 'a.txt');
    run('commit', '-m', 'First commit');
    const hash = run('rev-parse', 'HEAD');

    assert((await git.trackedFiles(dir)).includes('a.txt'));
    assert.strictEqual((await git.search(dir, 'alpha'))[0].line, 1);
    assert.strictEqual((await git.fileHistory(dir, 'a.txt'))[0].subject, 'First commit');
    assert.strictEqual((await git.logSearch(dir, 'First'))[0].hash, hash);
    assert((await git.branchContains(dir, hash)).includes('main'));
    assert((await git.worktrees(dir)).some((x) => path.resolve(x.path) === dir));

    await git.createTag(dir, 'v1', 'First release');
    assert((await git.tags(dir)).some((x) => x.name === 'v1'));

    run('switch', '-c', 'feature');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha\nbeta\n');
    assert.strictEqual((await git.diffStat(dir))[0].added, 1);
    assert((await git.search(dir, 'beta')).length === 1); // grep reads the tracked worktree file
    assert((await git.search(dir, 'alpha')).length > 0);
    assert((await git.compareBranches(dir, 'main', 'feature')).length === 0);
    run('add', 'a.txt');
    run('commit', '-m', 'Second commit');
    assert((await git.compareBranches(dir, 'main', 'feature')).includes('a.txt'));

    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha\nbeta\ngamma\n');
    const stashed = await git.stashSave(dir, 'checkpoint');
    assert(stashed.created);
    assert((await git.stashes(dir)).some((x) => x.message.includes('checkpoint')));
    await git.stashApply(dir, 0);
    assert(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').includes('gamma'));
    run('restore', 'a.txt');
    await git.stashPop(dir, 0);
    assert.strictEqual((await git.stashes(dir)).length, 0);

    fs.writeFileSync(path.join(dir, '.gitignore'), '*.tmp\n');
    assert.strictEqual((await git.ignored(dir, ['sample.tmp']))[0].path, 'sample.tmp');
    await git.addRemote(dir, 'upstream', 'https://example.invalid/repo.git');
    assert.strictEqual((await git.remotes(dir)).upstream, 'https://example.invalid/repo.git');
    await git.removeRemote(dir, 'upstream');
    assert(!('upstream' in await git.remotes(dir)));
    assert.deepStrictEqual(await git.remoteBranches(dir), []);
    await assert.rejects(git.createTag(dir, '--bad'), /invalid tag name/);
    await assert.rejects(git.stashApply(dir, -1), /invalid stash index/);
    console.log('Git feature checks passed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
