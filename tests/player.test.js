const test = require('node:test');
const assert = require('node:assert/strict');
const Player = require('../player.js');

function setup(t) {
	t.mock.timers.enable({apis: ['setTimeout']});
	global.chrome = {runtime: {getURL: path => 'extension:///' + path}};
	const calls = [];
	const fades = [];
	const clips = {
		move: ["assets/A b/Farfetch’d.wav"], hit: ['a', 'b', 'c'], ko: ['faint'],
		end: ['winner'], talk: ['crowd'], quiet: ['low'],
	};
	const levels = {'Farfetch’d.wav': -14, low: -18.5, faint: -10};
	const player = new Player({clips, levels}, lower => fades.push(lower), () => ({
		paused: true,
		play() {
			calls.push(this);
			this.paused = false;
			this.onplaying();
			return Promise.resolve();
		},
		pause() { this.paused = true; },
	}));
	player.configure({volume: 55, duck: true});
	t.after(() => {
		player.stop();
		delete global.chrome;
	});
	const cue = (id, priority = 40, room = 'room') => player.offer(room, [{id, priority}]);
	const tick = (ms = 50) => t.mock.timers.tick(ms);
	return {player, calls, fades, clips, cue, tick};
}

test('level compensation and perceived volume take effect mid-clip, including zero', t => {
	const {player, calls, fades, cue, tick} = setup(t);
	cue('move');
	tick();
	assert.match(calls[0].src, /A%20b\/Farfetch%E2%80%99d.wav$/);
	assert.equal(fades.at(-1), true);
	assert.ok(player.gain('faint') < calls[0].volume && calls[0].volume < player.gain('low'));
	player.configure({volume: 50, duck: false});
	assert.ok(Math.abs(calls[0].volume - Math.sqrt(0.1)) < 1e-9);
	assert.equal(fades.at(-1), false);
	player.configure({volume: 100, duck: true});
	assert.equal(player.gain('low'), 1);
	cue('ko', 85);
	player.configure({volume: 0, duck: true});
	assert.equal(player.gain('low'), 0);
	assert.ok(calls[0].paused);
	assert.equal(fades.at(-1), false);
	player.configure({volume: 55, duck: true});
	tick(5000);
	assert.equal(calls.length, 1);
});

test('choose fresh variants, then the least recent, with a 24-entry history', t => {
	const {player, calls, clips, cue, tick} = setup(t);
	for (let i = 0; i < 4; i++) {
		cue('hit');
		tick();
		calls.at(-1).onended();
	}
	assert.equal(new Set(calls.map(call => call.src)).size, 3);
	assert.equal(calls[3].src, calls[0].src);
	clips.hit = Array.from({length: 25}, (_, i) => 'variant' + i);
	for (let i = 0; i < 25; i++) {
		cue('hit');
		tick();
		calls.at(-1).onended();
	}
	assert.equal(player.history.length, 24);
	assert.equal(new Set(calls.slice(4).map(call => call.src)).size, 25);
	cue('move');
	tick();
	assert.ok(player.history.every(file => file.startsWith('variant')));
});

test('bound bursts, drop stale calls, and retain the knockout before the ending', t => {
	const {player, calls, cue, tick} = setup(t);
	cue('move');
	tick();
	for (let i = 0; i < 30; i++) {
		cue('hit', 55);
		cue('move');
	}
	cue('ko', 85);
	cue('end', 100);
	assert.equal(calls.length, 1);
	assert.deepEqual(player.queue.map(c => c.id), ['ko', 'end']);
	calls[0].onended();
	calls[1].onended();
	assert.match(calls[2].src, /winner$/);
	cue('hit', 60);
	player.queue[0].expires = 0;
	calls[2].onended();
	assert.equal(calls.length, 3);
});

test('a lull can get a follow-up, but the next action cancels it', t => {
	const {calls, cue, tick} = setup(t);
	cue('talk', 15);
	tick(1000);
	assert.equal(calls.length, 0);
	cue('ko', 85);
	cue('talk', 15);
	tick(1600);
	assert.equal(calls.length, 1);
	calls[0].onended();
	assert.match(calls[1].src, /crowd$/);
	calls[1].onended();
	cue('talk', 15);
	tick(2000);
	assert.equal(calls.length, 2);
});

test('room changes, stop and late callbacks never resurrect discarded calls', t => {
	const {player, calls, cue, tick} = setup(t);
	cue('move');
	tick();
	const oldEnd = calls[0].onended;
	cue('hit', 50);
	cue('ko', 85, 'second');
	assert.ok(calls[0].paused);
	tick();
	oldEnd();
	player.stop('room');
	assert.ok(!calls[1].paused);
	player.stop('second');
	assert.ok(calls[1].paused);
	assert.equal(calls.length, 2);
});

test('invalid entries, playback failure and stalls recover without wedging the queue', async t => {
	const {player, calls, fades, cue, tick} = setup(t);
	cue('constructor');
	cue('../outside');
	tick();
	assert.equal(calls.length, 0);
	const original = player.createAudio;
	player.createAudio = () => ({play: () => Promise.reject(new Error('autoplay')), pause() {}});
	cue('move');
	tick();
	await Promise.resolve();
	assert.equal(player.current, null);
	player.createAudio = original;
	cue('hit');
	tick();
	calls[0].onerror();
	assert.equal(fades.at(-1), false);
	cue('hit');
	tick();
	tick(15000);
	assert.ok(calls[1].paused);
	assert.equal(fades.at(-1), false);
	assert.equal(player.current, null);
});

test('an autoplay denial drops the blocked queue and the next interaction can play', async t => {
	const {player, calls, cue, tick} = setup(t);
	const original = player.createAudio;
	let denied = 0;
	player.createAudio = () => ({
		play() {
			denied++;
			return Promise.reject(new DOMException('user gesture required', 'NotAllowedError'));
		},
		pause() {},
	});
	cue('ko', 85);
	cue('end', 100);
	tick();
	await Promise.resolve();
	assert.equal(denied, 1);
	assert.equal(player.queue.length, 0);
	player.createAudio = original;
	cue('move');
	tick();
	assert.equal(calls.length, 1);
});
