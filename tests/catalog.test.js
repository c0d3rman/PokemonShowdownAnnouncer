const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { statSync } = require('node:fs');
const path = require('node:path');
const index = require('../assets/assetMap.json');
const levels = require('../assets/levels.json');

test('the committed index matches the recordings and assignments', () => {
	execFileSync('python3', [path.join(__dirname, '..', 'generateAssetMap.py'), '--check']);
});

test('each recording is a unique, local WAV with a valid cue', () => {
	// Playback levels and the compressed distribution key recordings by basename.
	const filenames = new Set();
	const banks = new Set();
	for (const [cue, choices] of Object.entries(index)) {
		assert.match(cue, /^(?:(?:move|pokemon):[a-z0-9]+|[a-z0-9_]+)$/);
		assert.ok(choices.length, cue);
		for (const file of choices) {
			assert.match(file, /^assets(?:_raw)?\/[^?#%\\]+\.wav$/);
			assert.equal(path.posix.normalize(file), file);
			assert.ok(statSync(path.join(__dirname, '..', file)).size > 44, file);
			const name = path.basename(file);
			assert.ok(!filenames.has(name), file);
			assert.ok(Number.isFinite(levels[name]), 'Missing loudness measurement for ' + file);
			filenames.add(name);
			const bank = /\/BANK_([0-9A-F]+)_/.exec(file)?.[1];
			if (!bank) continue;
			assert.ok(!banks.has(bank), bank);
			banks.add(bank);
		}
	}
	assert.equal(banks.size, 537);
	assert.equal(filenames.size, 1004);
	assert.equal(Object.keys(levels).length, filenames.size);
});

test('canonical Showdown IDs keep gender, punctuation and renamed moves straight', () => {
	const names = Object.keys(index);
	assert.equal(names.filter(id => id.startsWith('pokemon:')).length, 251);
	assert.equal(names.filter(id => id.startsWith('move:')).length, 208);
	assert.deepEqual(index['pokemon:nidoranf'], ['assets/pokemon/Nidoran-F.wav']);
	assert.deepEqual(index['pokemon:nidoranm'], ['assets/pokemon/Nidoran-M.wav']);
	assert.deepEqual(index['pokemon:farfetchd'], ['assets/pokemon/Farfetch’d.wav']);
	assert.deepEqual(index['move:lockon'], ['assets/moves/Lock-On.wav']);
	assert.deepEqual(index['move:highjumpkick'], ['assets/moves/High Jump Kick.wav']);
	assert.deepEqual(index['move:feintattack'], ['assets/moves/Feint Attack.wav']);
	assert.deepEqual(index['move:visegrip'], ['assets/moves/Vise Grip.wav']);
});

test('distinguish combined hits, weak hits and OHKO moves from ordinary KOs', () => {
	const ids = cue => index[cue].map(file => /BANK_(\w{3})_/.exec(file)[1]);
	assert.deepEqual(ids('attack_crit_super'), ['373', '374', '375', '376', '377', '378']);
	assert.deepEqual(ids('attack_weak_super'), ['3A9', '3AA', '3AB']);
	assert.deepEqual(ids('attack_ohko'), ['3B2', '3B3', '3B4']);
	assert.deepEqual(ids('ko_ohko'), ['410', '411', '412', '413']);
	assert.deepEqual(ids('ko_firstturn'), ['417', '418']);
	assert.deepEqual(ids('ko_firstturn_ohko'), ['419']);
});
