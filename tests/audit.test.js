// 効果の読み落としの疑いが残っていないか（node tools/automation-audit.js --check）
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const path = require('path');

test('監査：言い回しから見て、文のとおりに処理していない疑いのある行がない', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '../tools/automation-audit.js'), '--check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
});
