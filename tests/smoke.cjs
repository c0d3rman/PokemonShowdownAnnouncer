// Opt-in integration test. Use a clean Chrome for Testing profile, mute its
// output, and drive only local rooms with synthetic battle protocol.
const {chromium} = require('playwright-core');
const assert = require('node:assert/strict');
const {resolve} = require('node:path');

async function smoke(context) {
	const manager = await context.newPage();
	await manager.goto('chrome://extensions');
	const extension = await manager.evaluate(() => {
		const root = document.querySelector('extensions-manager').shadowRoot;
		const list = root.querySelector('extensions-item-list').shadowRoot;
		return [...list.querySelectorAll('extensions-item')].map(node => node.data)
			.find(item => item.name === 'Pokemon Showdown Announcer');
	});
	assert.ok(extension, 'extension installed');
	assert.deepEqual(extension.manifestErrors, []);
	await manager.close();
	const url = 'chrome-extension://' + extension.id;
	const options = await context.newPage();
	await options.goto(url + '/settings.html');
	await options.waitForSelector('#sample:enabled');
	await options.locator('#sample').click();
	await options.waitForFunction(() => preview.current?.audio.currentTime > 0);
	await options.locator('#volume').press('Home');
	await options.waitForSelector('#sample:disabled');
	await options.locator('#reset').click();
	await options.waitForSelector('#sample:enabled');

	const manifest = await options.evaluate(() => chrome.runtime.getManifest());
	assert.equal(manifest.action.default_popup, 'settings.html');
	assert.equal(manifest.options_ui.page, 'settings.html');
	await options.evaluate(() => chrome.action.openPopup());
	await options.waitForFunction(() => chrome.extension.getViews({type: 'popup'})[0]?.document.querySelector('#volume:enabled'));
	await options.evaluate(() => {
		const popup = chrome.extension.getViews({type: 'popup'})[0];
		const input = popup.document.querySelector('#volume');
		input.value = '32';
		input.dispatchEvent(new popup.Event('input', {bubbles: true}));
	});
	await options.waitForFunction(() => document.querySelector('#volume').value === '32');
	await options.locator('#reset').click();
	const page = await context.newPage();
	const cdp = await context.newCDPSession(page);
	const worlds = [];
	cdp.on('Runtime.executionContextCreated', ({context}) => worlds.push(context));
	await cdp.send('Runtime.enable');
	await page.goto('https://play.pokemonshowdown.com/', {waitUntil: 'domcontentloaded'});
	await page.waitForFunction(() => window.app?.curRoom && window.Battle && window.BattleSound);

	async function isolated(expression) {
		const world = worlds.findLast(w => w.origin === url);
		assert.ok(world, 'isolated extension world');
		const {result, exceptionDetails} = await cdp.send('Runtime.evaluate', {
			expression, contextId: world.id, awaitPromise: true, returnByValue: true,
		});
		assert.ok(!exceptionDetails, JSON.stringify(exceptionDetails));
		return result.value;
	}
	// Observe native media playback, including actual decode success and volume.
	const observeAudio = () => isolated(`globalThis.samples = [];
		const play = HTMLMediaElement.prototype.play;
		HTMLMediaElement.prototype.play = function (...args) {
			samples.push(this);
			return play.apply(this, args);
		}; true`);
	await observeAudio();
	const samples = () => isolated(`samples.map(a => ({
		file:decodeURIComponent(a.src.split('/').pop()), volume:a.volume, time:a.currentTime,
		paused:a.paused, error:a.error?.message, duration:a.duration,
	}))`);
	// Verify each web-accessible recording, including non-ASCII filenames.
	const files = await isolated(`(async () => {
		const {clips} = await loadRecordings();
		const decoder = new OfflineAudioContext(1, 1, 44100);
		const paths = Object.values(clips).flat();
		for (const path of paths) {
			const url = chrome.runtime.getURL(path.split('/').map(encodeURIComponent).join('/'));
			const response = await fetch(url);
			if (!response.ok) throw new Error(path);
			const audio = await decoder.decodeAudioData(await response.arrayBuffer());
			if (!(audio.duration > 0)) throw new Error(path);
		}
		return paths.length;
	})()`);
	assert.equal(files, 1004);
	console.log(files, 'recordings decoded in the extension context');
	const slider = page.locator('.ps-announcer-volume input');
	const mute = page.locator('input[name=muted]');
	await page.locator('[name=openSounds]').first().click();
	await slider.waitFor();
	assert.equal(await slider.inputValue(), '55');
	await slider.press('ArrowRight');
	await options.waitForFunction(() => document.querySelector('#volume').value === '56');
	await options.locator('#reset').click();
	await page.waitForFunction(() => document.querySelector('.ps-announcer-volume input')?.value === '55');
	await mute.check();
	assert.ok(await slider.isDisabled());
	await mute.uncheck();
	assert.equal(await slider.count(), 1);
	await page.keyboard.press('Escape');
	await page.bringToFront();

	const start = [
		'|init|battle', '|player|p1|Alpha|1|', '|player|p2|Beta|2|', '|teamsize|p1|2', '|teamsize|p2|2',
		'|gametype|singles', '|gen|9', '|tier|[Gen 9] OU', '|start',
		'|switch|p1a: Pikachu|Pikachu|100/100', '|switch|p2a: Squirtle|Squirtle|100/100', '|turn|1',
	].join('\n');
	await page.evaluate(log => {
		// nojoin prevents a network join, block any follow-up sends too.
		app.send = () => {};
		window.testRoom = app.joinRoom('battle-gen9ou-123456789', 'battle', true);
		testRoom.receive(log);
	}, start);
	await page.waitForTimeout(350);
	assert.deepEqual(await samples(), [], 'silent initial catch-up');
	async function receive(...lines) {
		await page.evaluate(data => testRoom.receive(data), lines.join('\n'));
	}
	await receive('|move|p1a: Pikachu|Thunderbolt|p2a: Squirtle', '|-supereffective|p2a: Squirtle',
		'|-damage|p2a: Squirtle|0 fnt', '|faint|p2a: Squirtle', '|');
	await page.waitForTimeout(450);
	const first = await samples();
	console.log('First call', first);
	assert.match(first[0]?.file, /^Thunderbolt\./);
	assert.ok(first[0].time > 0 && first[0].volume < 0.6);
	const bgm = () => page.evaluate(() => {
		const audio = BattleSound.currentBgm()?.sound;
		return [audio?.volume, BattleSound.bgmVolume / 100];
	});
	const [actual, normal] = await bgm();
	assert.ok(Math.abs(actual - normal * 0.4) < 0.001, JSON.stringify([actual, normal]));
	await page.waitForFunction(() => testRoom.battle.atQueueEnd);
	await page.waitForTimeout(500);
	const played = await samples();
	console.log('KO', played);
	assert.equal(played.length, 2, 'no duplicated calls on message-bar retries');
	assert.match(played[1].file, /BANK_419/);
	assert.ok(played[1].time > 0);
	await page.waitForFunction(() => {
		const music = BattleSound.currentBgm();
		return music?.sound.volume === BattleSound.bgmVolume / 100;
	}, null, {timeout: 8000});
	assert.deepEqual(await bgm(), [normal, normal]);
	await receive('|switch|p2a: Farfetch’d|Farfetch’d|100/100', '|turn|2');
	await page.waitForTimeout(350);
	await page.evaluate(() => BattleSound.setMute(true));
	assert.ok((await samples()).every(sample => sample.paused));
	await page.waitForFunction(() => testRoom.battle.atQueueEnd);
	const mutedCount = (await samples()).length;
	await receive('|move|p1a: Pikachu|Tackle|p2a: Farfetch’d', '|-miss|p1a: Pikachu|p2a: Farfetch’d', '|');
	await page.waitForFunction(() => testRoom.battle.atQueueEnd);
	assert.equal((await samples()).length, mutedCount);
	await page.evaluate(() => {
		BattleSound.setMute(false);
		testRoom.battle.seekTurn(1);
		testRoom.battle.seekTurn(Infinity);
	});
	await page.waitForTimeout(400);
	assert.equal((await samples()).length, mutedCount);
	await receive('|move|p2a: Farfetch’d|Fly|p1a: Pikachu', '|-prepare|p2a: Farfetch’d|Fly|p1a: Pikachu', '|');
	await page.waitForTimeout(450);
	assert.ok((await samples()).length > mutedCount);
	await page.evaluate(() => app.focusRoom(''));
	await page.waitForTimeout(300);
	assert.ok((await samples()).every(sample => sample.paused && !sample.error));
	const prior = (await samples()).length;
	await page.evaluate(() => {
		Storage.prefs('noanim', true);
		app.focusRoom(testRoom.id);
	});
	await receive('|turn|3', '|move|p1a: Pikachu|Quick Attack|p2a: Farfetch’d',
		'|-damage|p2a: Farfetch’d|0 fnt', '|faint|p2a: Farfetch’d', '|', '|win|Alpha');
	await page.waitForTimeout(400);
	assert.ok((await samples()).length > prior, 'live updates with animations disabled');
	assert.ok((await samples()).at(-1).time > 0);
	await page.evaluate(() => {
		app.focusRoom('');
		Storage.prefs('noanim', false);
	});
	await page.goto('https://play.pokemonshowdown.com/beta/', {waitUntil: 'domcontentloaded'});
	await page.locator('[data-href=volume]').first().click();
	await slider.waitFor();
	assert.equal(await slider.inputValue(), '55');
	const betaMute = page.locator('input[name=mute]');
	await betaMute.check();
	assert.ok(await slider.isDisabled());
	await betaMute.uncheck();
	assert.equal(await slider.count(), 1);
	assert.ok(await slider.isEnabled());
	await slider.press('ArrowLeft');
	await options.waitForFunction(() => document.querySelector('#volume').value === '54');
	await observeAudio();
	await page.evaluate(log => {
		PS.send = () => {};
		PS.join('battle-uploaded-1', {title: 'Local replay', connectMode: null});
		PS.receive('>battle-uploaded-1\n' + log.slice(log.indexOf('\n') + 1) +
			'\n|move|p1a: Pikachu|Thunderbolt|p2a: Squirtle\n|-damage|p2a: Squirtle|0 fnt\n|faint|p2a: Squirtle\n|win|Alpha');
	}, start);
	await page.waitForFunction(() => PS.rooms['battle-uploaded-1']?.battle?.stepQueue.length);
	await page.evaluate(() => {
		const battle = PS.rooms['battle-uploaded-1'].battle;
		battle.pause();
		battle.seekTurn(0);
	});
	const beforeReplay = (await samples()).length;
	await page.evaluate(() => PS.rooms['battle-uploaded-1'].battle.play());
	await page.waitForTimeout(180);
	// A late translation load can trigger several redraws of turn zero.
	await page.evaluate(() => PS.updateTranslatedText());
	await page.waitForTimeout(470);
	const replay = (await samples()).slice(beforeReplay);
	console.log('Beta replay', replay);
	assert.equal(replay.length, 1);
	assert.ok(replay[0].time > 0 && !replay[0].paused);
	await page.evaluate(() => PS.prefs.set('mute', true));
	assert.ok((await samples()).every(sample => sample.paused));
	console.log('Classic and beta controls, playback, ducking, mute, seek and room changes passed.');
}

(async () => {
	const extension = resolve(process.argv[2] || '.');
	const context = await chromium.launchPersistentContext('', {
		channel: 'chromium', headless: true,
		args: ['--mute-audio', '--load-extension=' + extension, '--disable-extensions-except=' + extension],
	});
	try {
		await smoke(context);
	} finally {
		await context.close();
	}
})();
