const test = require('node:test');
const assert = require('node:assert/strict');
const AnnouncerCommentary = require('../commentary.js');
const catalog = require('../assets/assetMap.json');

const fresh = () => new AnnouncerCommentary(id => Object.hasOwn(catalog, id));
const ids = cues => cues.map(cue => cue.id);
function play(engine, ...lines) {
	return ids(lines.flatMap(line => engine.line(line)).concat(engine.flush()));
}
function singles(turn = 4, hp = '100/100') {
	const engine = fresh();
	play(engine, '|switch|p1a: X|Meowscarada|100/100', '|switch|p2a: Y|Incineroar|' + hp, '|turn|' + turn);
	return engine;
}
const attack = '|move|p1a: X|Tackle|p2a: Y';
const reply = '|move|p2a: Y|Surf|p1a: X';
const damage = hp => '|-damage|p2a: Y|' + hp;
const faint = '|faint|p2a: Y';
const ko = [damage('0 fnt'), faint];
const crit = '|-crit|p2a: Y';
const strong = '|-supereffective|p2a: Y';
const resisted = '|-resisted|p2a: Y';

test('each battle starts and ends once, with or without team preview', () => {
	const e = fresh();
	assert.deepEqual(play(e, '|tier|[Gen 9] LC', '|teampreview', '|start', '|win|A', '|win|B', attack),
		['battle_start_lc', 'battle_end']);
	assert.deepEqual(play(fresh(), '|start', '|tie'), ['battle_start', 'battle_end']);
	assert.deepEqual(play(fresh(), '|rated|Tournament battle', '|start'), ['battle_start_tournament']);
	assert.deepEqual(play(fresh(), '|tier|[Gen 2] NC 2000', '|start'), ['battle_start_pokecup']);
	assert.deepEqual(play(fresh(), '|tier|[Gen 8] Custom Game', '|start'), ['battle_start_custom']);
});

test('a silent team preview leaves the intro available for a live start', () => {
	const e = fresh();
	assert.deepEqual(e.line('|teampreview', undefined, true), []);
	assert.deepEqual(play(e, '|start'), ['battle_start']);
});

test('only a damaging move targeting a weakened last opponent can merit a finisher question', () => {
	for (const [name, category, target, expected] of [
		['Moonblast', 'Special', 'p2a: Y', true], ['Taunt', 'Status', 'p2a: Y', false],
		['Hold Back', 'Physical', 'p2a: Y', false], ['Ruination', 'Special', 'p2a: Y', false],
		['Moonblast', undefined, 'p2a: Y', false], ['Moonblast', 'Special', 'p1a: X', false],
	]) {
		const e = singles(4, '8/100');
		play(e, '|teamsize|p2|1');
		const calls = ids(e.line('|move|p1a: X|' + name + '|' + target, category));
		assert.equal(calls.includes('move_finisher'), expected, name);
	}
});

test('unknown names, malformed lines, chat and missing recordings are harmless', () => {
	assert.deepEqual(play(fresh(), null, 'not a line', '|c|Player|move|Thunder', '|move|', '|-miss',
		'|switch||', '|-damage|p1a: X|1/0', '|-activation|p2a: Y|constructor'), []);
	const silent = new AnnouncerCommentary(() => false);
	assert.deepEqual(play(silent, '|start', attack, ...ko, '|win|A'), []);
	assert.deepEqual(play(singles(), '|move|p1a: X|Salt Cure|p2a: Y'), ['move_unknown']);
});

test('all recorded names resolve, including forms, nicknames and legacy spellings', () => {
	for (const [key, [file]] of Object.entries(catalog)) {
		const name = file.split('/').pop().slice(0, -4);
		if (key.startsWith('pokemon:')) {
			assert.deepEqual(play(fresh(), '|switch|p1a: Nickname|' + name + ', M, shiny|100/100'), [key]);
		} else if (key.startsWith('move:')) {
			const line = '|move|p1a: X|' + name + '|p2a: Y';
			assert.ok(play(fresh(), line, line).includes(key), key);
		}
	}
	assert.deepEqual(play(fresh(), "|switch|p1a: Duck|Farfetch'd-Galar, F|48/48",
		'|switch|p2a: Cat|Meowth-Alola, shiny|100/100'), ['pokemon:farfetchd', 'pokemon:meowth']);
	for (const [name, key] of [['Hi Jump Kick', 'highjumpkick'], ['Faint Attack', 'feintattack'],
		['Vice Grip', 'visegrip'], ['Hidden Power Ice', 'hiddenpower'], ['Z-Thunder Wave', 'thunderwave']]) {
		assert.deepEqual(play(fresh(), '|move|p1a: X|' + name + '|p2a: Y'), ['move:' + key]);
	}
});

test('only the first use of a move in a battle gets its name, regardless of side', () => {
	const e = singles(1);
	assert.deepEqual(play(e, attack), ['move:tackle']);
	assert.deepEqual(play(e, '|move|p2a: Y|Tackle|p1a: X'), ['move_reply']);
	assert.deepEqual(play(singles(), attack), ['move:tackle']);
	assert.deepEqual(play(e, '|switch|p1a: Buddy|Pikachu|60/100', '|switch|p1a: Buddy|Pikachu|60/100'),
		['pokemon:pikachu', 'send_return']);
});

test('Stadium hit tiers use HP lost, floor percentages, and distinguish exact 5% from below it', () => {
	for (const [hp, key] of [['70/100', 'attack_lighthit'], ['69/100', 'attack'], ['30/100', 'attack'],
		['29/100', 'attack_strong'], ['5/100 par', 'attack_strong'], ['4/100', 'attack_redhealth'],
		['8/48y', 'attack_strong'], ['139/200', 'attack_lighthit']]) {
		assert.deepEqual(play(singles(), attack, damage(hp)), ['move:tackle', key], hp);
	}
	const e = singles();
	play(e, damage('48/100'), '|-heal|p2a: Y|80/100|[silent]');
	assert.deepEqual(play(e, attack, damage('45/100')), ['move:tackle', 'attack']);
	assert.deepEqual(play(e, '|-sethp|p1a: X|60/100|p2a: Y|60/100|[from] move: Pain Split'), ['pain_split']);
	assert.deepEqual(play(e, reply, '|-damage|p1a: X|32/100'), ['move:surf', 'attack_lighthit']);
});

test('crit, effectiveness and Endure are resolved once, after damage', () => {
	const cases = [
		[[crit], '50/100', 'attack_crit'], [[strong], '50/100', 'supereffective'],
		[[strong], '85/100', 'attack_weak_super'], [[crit, strong], '50/100', 'attack_crit_super'],
		[[resisted], '70/100', 'not_very_effective'], [[resisted], '29/100', 'attack_strong_nve'],
		[['|-activate|p2a: Y|move: Endure'], '1/100', 'endured_hit'],
		[['|-enditem|p2a: Y|Focus Sash'], '1/100', 'survived'],
		[['|-ability|p2a: Y|Sturdy'], '1/100', 'survived'],
	];
	for (const [flags, hp, key] of cases) {
		assert.deepEqual(play(singles(), attack, ...flags, damage(hp)), ['move:tackle', key]);
	}
	assert.deepEqual(play(singles(1), attack, crit, strong, damage('70/100')), ['move:tackle', 'attack_strong_firstturn']);
});

test('zero HP, single-hit, last, long-lived, and simultaneous KOs beat ordinary hits', () => {
	for (const [turn, hp, key] of [[1, '100/100', 'ko_firstturn_ohko'], [1, '80/100', 'ko_firstturn'],
		[2, '100/100', 'ko_ohko'], [4, '70/100', 'ko'], [13, '50/100', 'ko_longlived'], [15, '12/100', 'ko_lighthit']]) {
		assert.deepEqual(play(singles(turn, hp), attack, crit, ...ko), ['move:tackle', key]);
	}
	assert.deepEqual(play(singles(), attack, damage('0 fnt')), ['move:tackle', 'ko_ohko']);
	assert.deepEqual(play(singles(), attack, damage('50/100'), damage('0 fnt'), '|-hitcount|p2a: Y|2', faint), ['move:tackle', 'ko']);
	assert.deepEqual(play(singles(), attack, damage('0 fnt'), '|-ohko', faint), ['move:tackle', 'attack_ohko']);
	assert.deepEqual(play(singles(), attack, ...ko, '|faint|p1a: X'), ['move:tackle', 'ko_double']);
	assert.deepEqual(play(singles(), attack, ...ko, '|-activate|p2a: Y|move: Destiny Bond', '|faint|p1a: X'), ['move:tackle', 'ko_together']);
	assert.deepEqual(play(singles(), damage('0 fnt|[from] confusion'), faint), ['ko_self']);
	const e = singles();
	play(e, '|teamsize|p2|2', attack, ...ko, '|switch|p2a: Z|Vaporeon|100/100');
	assert.deepEqual(play(e, '|move|p1a: X|Cut|p2a: Z', '|-damage|p2a: Z|0 fnt', '|faint|p2a: Z', '|', '|win|A'),
		['move:cut', 'ko_last', 'battle_end']);
});

test('spread attacks tolerate partial misses, slot swaps, and multihits without double calls', () => {
	const e = singles();
	play(e, '|gametype|doubles', '|switch|p2b: Z|Ting-Lu|50/100');
	assert.deepEqual(play(e, '|move|p1a: X|Earthquake|p2a: Y|[spread] p2b', '|-miss|p1a: X|p2a: Y',
		'|-damage|p2b: Z|30/100'), ['move:earthquake', 'attack_lighthit']);
	play(e, '|swap|p2b: Z|0');
	assert.deepEqual(play(e, attack, '|-damage|p2a: Z|12/100'), ['move:tackle', 'attack_lighthit']);
	assert.deepEqual(play(e, '|move|p1a: X|Double Kick|p2b: Y', '|-damage|p2b: Y|62/100',
		'|-damage|p2b: Y|22/100', '|-hitcount|p2b: Y|2'), ['move:doublekick', 'attack_strong']);
	assert.deepEqual(play(e, damage('9/100|[from] psn'), '|turn|5').filter(key => key.startsWith('attack')), []);
});

test('repeated misses or failures are scoped to the user, not chat, another side or another battle', () => {
	for (const key of ['miss', 'fail']) {
		const e = singles();
		const result = '|-' + key + '|p1a: X';
		assert.deepEqual(play(e, attack, result, '|', reply, '|-' + key + '|p2a: Y'), ['move:tackle', key, 'move:surf', key]);
		assert.ok(play(e, attack, result).includes(key + '_again'));
		assert.deepEqual(e.flush(), []);
	}
	const e = singles();
	assert.deepEqual(e.line(attack)[0].id, 'move:tackle');
	assert.deepEqual(e.line('|-immune|p2a: Y'), []);
	assert.deepEqual(ids(e.line(reply)), ['no_effect', 'move:surf']);
});

test('switch, replacement, phazing, Baton Pass and Illusion are distinct', () => {
	const e = singles();
	assert.deepEqual(play(e, '|switch|p1a: A|Greninja|100/100', '|switch|p2a: B|Blissey|100/100'), ['switch', 'switch_double']);
	play(e, '|turn|5');
	assert.deepEqual(play(e, '|switch|p1a: C|Garchomp|100/100'), ['switch_again']);
	assert.deepEqual(play(e, '|replace|p1a: D|Zoroark|80/100', '|detailschange|p2a: B|Blissey, F'), []);
	assert.deepEqual(play(e, '|drag|p1a: E|Pikachu|70/100'), ['switch_forced']);
	assert.deepEqual(play(e, '|switch|p2a: F|Snorlax|100/100|[from] Baton Pass'), ['switch_baton_pass']);
	assert.deepEqual(play(e, '|drag|p2a: G|Feraligatr|90/100|[from] move: Whirlwind'), ['switch_blown']);
	assert.deepEqual(play(e, '|-damage|p2a: G|78/100|[from] Spikes'), ['send_spikes']);
});

test('weather changes, ability weather, silent fields and upkeep have separate behavior', () => {
	const e = singles();
	assert.deepEqual(play(e, '|-weather|RainDance|[from] ability: Drizzle', '|', '|-weather|RainDance|[upkeep]',
		'|upkeep', '|-weather|RainDance|[upkeep]', '|', '|-weather|none'), ['rain_start', 'rain_continues', 'rain_end']);
	assert.deepEqual(play(e, '|-weather|DesolateLand', '|', '|-weather|Snowscape', '|', '|-weather|none'), ['sun_start']);
	assert.deepEqual(play(e, '|-weather|Sandstorm|[silent]', '|-weather|none'), ['sand_end']);
});

test('held items and side effects use observed results rather than guessed triggers', () => {
	for (const item of ['Berry', 'Bitter Berry', 'Burnt Berry', 'Gold Berry', 'Ice Berry', 'Mint Berry',
		'Miracle Berry', 'Mystery Berry', 'PRZ Cure Berry', 'PSN Cure Berry']) {
		assert.deepEqual(play(singles(), '|-enditem|p1a: X|' + item + '|[eat]'), ['item_' + item.replaceAll(' ', '').toLowerCase()]);
	}
	assert.deepEqual(play(singles(), '|-enditem|p2a: Y|Focus Sash|[from] move: Knock Off'), []);
	assert.deepEqual(play(singles(), '|-enditem|p2a: Y|Lum Berry|[eat]', '|-curestatus|p2a: Y|par'), ['item_cure']);
	assert.deepEqual(play(singles(), '|-enditem|p2a: Y|Sitrus Berry|[eat]', '|-heal|p2a: Y|75/100|[from] item: Sitrus Berry'), ['item_heal']);
	assert.deepEqual(play(singles(), '|-status|p1a: X|slp|[from] move: Rest', '|-heal|p1a: X|100/100 slp|[silent]'), ['rest']);
});

test('minor events use both modern and legacy effect syntax', () => {
	for (const [line, key] of [
		['|-singleturn|p1a: X|Protect', 'protect'], ['|-activate|p1a: X|move: Burning Bulwark', 'blocked'],
		['|-block|p1a: X|move: Protect', 'blocked'], ['|-activate|p1a: X|Substitute|[damage]', 'sub_hit'],
		['|-start|p1a: X|move: Substitute', 'sub_start'], ['|-end|p1a: X|Substitute', 'sub_end'],
		['|-sidestart|p2: Y|move: Light Screen', 'light_screen_start'], ['|-sideend|p2: Y|Reflect', 'reflect_end'],
		['|-start|p1a: X|Disable|Tackle', 'disable_start'], ['|-end|p1a: X|Disable', 'disable_end'],
		['|-activate|p1a: X|move: Spite', 'pp_drained'], ['|-activate|p1a: X|move: Eerie Spell', 'pp_drained'],
		['|-damage|p1a: X|50/100|[from] move: Bind|[partiallytrapped]', 'trap_damage'],
		['|-end|p1a: X|Wrap|[partiallytrapped]', 'trap_end'], ['|-nothing', 'splash'],
		['|-item|p1a: X|Leftovers|[from] move: Thief', 'item_stolen'], ['|cant|p1a: X|flinch', 'flinch'],
	]) assert.deepEqual(play(singles(), line), [key], line);
});

test('stat batches and repeat statuses do not narrate each individual change', () => {
	const e = singles();
	assert.deepEqual(play(e, '|-boost|p1a: X|atk|1', '|-boost|p1a: X|spe|1'), ['boost_multi']);
	assert.deepEqual(play(e, '|-unboost|p2a: Y|def|0', '|-boost|p1a: X|atk|1|[silent]'), []);
	assert.deepEqual(play(e, '|-unboost|p2a: Y|spa|2'), ['unboost_spa']);
	play(e, '|turn|5');
	assert.deepEqual(play(e, '|-unboost|p2a: Y|spa|2'), ['unboost_again']);
	assert.deepEqual(play(e, '|-status|p2a: Y|slp'), ['status_slp']);
	play(e, '|turn|10');
	assert.deepEqual(play(e, '|-curestatus|p2a: Y|slp'), ['cure_slp_long']);
	assert.deepEqual(play(e, '|-status|p2a: Y|slp'), ['status_slp_again']);
	assert.deepEqual(play(e, '|-curestatus|p2a: Y|slp'), ['cure_slp_quick']);
});

test('match summaries require visible state and update after Revival Blessing', () => {
	const e = singles();
	play(e, '|teamsize|p1|3', '|teamsize|p2|3', attack, ...ko);
	assert.deepEqual(play(e, '|upkeep', '|switch|p2a: Z|Gengar|100/100', '|turn|5'), ['ko_next', 'pokemon:gengar', 'score_32']);
	play(e, '|turn|8', '|-heal|p2: Y|50/100|[from] move: Revival Blessing', '|faint|p2a: Z');
	assert.deepEqual(play(e, '|upkeep'), ['ko_next']);
	const d = singles();
	assert.deepEqual(play(d, '|gametype|doubles', '|turn|6'), []);
});

test('one double KO is distinct from two unrelated knockouts in a turn', () => {
	const together = singles();
	play(together, attack, ...ko, '|faint|p1a: X');
	assert.deepEqual(play(together, '|turn|5'), ['turn_doubleko']);
	const separately = singles();
	play(separately, attack, ...ko, '|', '|-damage|p1a: X|0 fnt|[from] psn', '|faint|p1a: X');
	assert.ok(!play(separately, '|turn|5').includes('turn_doubleko'));
});

test('time calls use actual clock messages and do not repeat for successive warnings', () => {
	const e = singles();
	const clock = seconds => '|inactive|Time left: 60 sec this turn | ' + seconds + ' sec total';
	assert.deepEqual(play(e, clock(200), clock(160), clock(150), clock(100)), ['time_plenty', 'time_half']);
	assert.deepEqual(play(e, '|inactive|A has 30 seconds left.', '|inactive|A has 10 seconds left.',
		'|inactive|A has 5 seconds left.'), ['turn_idle', 'time_almost']);
	assert.deepEqual(play(e, '|-message|A lost due to inactivity.', '|win|B'), ['time_out']);
});
