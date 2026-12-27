// One instance per battle. Only consume events the client has reached, so a
// later KO (or an opponent's unrevealed team) can't influence an earlier call.
const AnnouncerCommentary = (() => {
	'use strict';

	const boundaries = new Set(['', 'move', 'switch', 'drag', 'cant', 'turn', 'upkeep', 'win', 'tie']);
	const guards = new Set([
		'protect', 'detect', 'banefulbunker', 'burningbulwark', 'craftyshield', 'kingsshield',
		'matblock', 'obstruct', 'quickguard', 'spikyshield', 'wideguard', 'maxguard', 'silktrap',
	]);
	const partialTraps = new Set([
		'bind', 'wrap', 'clamp', 'firespin', 'infestation', 'magmastorm', 'sandtomb',
		'thundercage', 'snaptrap', 'gmaxcentiferno', 'gmaxsandblast',
	]);
	const weatherNames = new Map([
		['raindance', 'rain'], ['primordialsea', 'rain'], ['sunnyday', 'sun'], ['desolateland', 'sun'], ['sandstorm', 'sand'],
	]);
	const aliases = new Map([['faintattack', 'feintattack'], ['hijumpkick', 'highjumpkick'], ['vicegrip', 'visegrip']]);
	const nonFinishers = new Set([
		'falseswipe', 'holdback', 'endeavor', 'superfang', 'naturesmadness', 'ruination', 'guardianofalola',
		'futuresight', 'doomdesire', 'bide', 'present',
	]);
	const cureBerries = new Set(['lumberry', 'chestoberry', 'aspearberry', 'pechaberry', 'cheriberry', 'rawstberry', 'persimberry']);

	// Events with an unambiguous line. Other effects depend on the current move,
	// the target's HP, or previous events and are handled below.
	const effects = {
		'-start': {
			substitute: 'sub_start', confusion: 'status_confusion', disable: 'disable_start',
			attract: 'attract', encore: 'encore_start', nightmare: 'nightmare_start',
			curse: 'curse_start', bide: 'bide_start', mimic: 'mimic', typechange: 'type_change',
			focusenergy: 'charge', foresight: 'foresight', futuresight: 'future_start',
		},
		'-end': {
			substitute: 'sub_end', confusion: 'cure_confusion', disable: 'disable_end',
			encore: 'encore_end', bide: 'bide_end', futuresight: 'future_hit',
		},
		'-activate': {
			substitute: 'sub_hit', safeguard: 'safeguard_block', bide: 'bide_active',
			lockon: 'lock_on', mindreader: 'lock_on', trapped: 'trapped', whirlpool: 'whirlpool',
			spite: 'pp_drained', eeriespell: 'pp_drained', sketch: 'sketch', attract: 'attract',
			leppaberry: 'item_pp', healbell: 'heal_bell', aromatherapy: 'cure_team', splash: 'splash',
		},
		'-sidestart': {
			lightscreen: 'light_screen_start', reflect: 'reflect_start', safeguard: 'safeguard_start',
			spikes: 'spikes', mist: 'mist',
		},
		'-sideend': { lightscreen: 'light_screen_end', reflect: 'reflect_end', safeguard: 'safeguard_end' },
		'-singlemove': { destinybond: 'destiny_start', rage: 'rage' },
		'-singleturn': { endure: 'endure_start', focuspunch: 'charge' },
	};

	const id = value => value.toLowerCase().replace('♀', 'f').replace('♂', 'm').replace(/[^a-z0-9]/g, '');
	const effect = value => id(value.replace(/^(?:move|item|ability):\s*/i, ''));
	const slotOf = who => /^p[1-4][a-c](?=:|$)/.exec(who)?.[0];
	const otherSide = side => side === 'p1' ? 'p2' : 'p1';

	function hpRatio(condition) {
		// Showdown can send exact HP, percentages, or a 48-pixel bar with a color suffix.
		const parts = /^(\d+)(?:\/(\d+)[gy]?)?(?: |$)/.exec(condition);
		if (!parts) return;
		const hp = Number(parts[1]);
		if (!hp) return 0;
		if (hp <= Number(parts[2])) return hp / Number(parts[2]);
	}

	function newAction() {
		return { hits: new Map(), stats: new Map(), faints: [], best: null };
	}

	function newTurn() {
		return { moves: 0, damage: new Map(), misses: new Set(), boosts: new Set(), changes: new Set(), faints: 0 };
	}

	return class AnnouncerCommentary {
		constructor(hasCue) {
			this.hasCue = hasCue;
			this.active = new Map();
			this.teams = new Map();
			this.visits = new Set();
			this.usedMoves = new Set();
			this.recent = new Map();
			this.turn = 0;
			this.singles = true;
			this.action = newAction();
			this.round = newTurn();
		}

		// Filler and incidental lines can sit out a few turns. Never suppress
		// important outcomes just because they happened twice in a row.
		choose(priority, ...choices) {
			const key = choices.find(key => key && this.hasCue(key) &&
				(priority >= 40 || !this.recent.has(key) || this.turn - this.recent.get(key) >= 3));
			if (key) return { id: key, priority };
		}

		emit(cue) {
			if (!cue) return [];
			this.recent.set(cue.id, this.turn);
			return [cue];
		}

		// One reaction per action, even for spread attacks, multihits, and
		// chained effects. Keep the more specific line when priorities tie.
		offer(priority, ...choices) {
			if (this.action.best && priority <= this.action.best.priority) return;
			const cue = this.choose(priority, ...choices);
			if (cue) this.action.best = cue;
		}

		line(raw, metadata, skipped = false) {
			if (this.ended || typeof raw !== 'string' || !raw.startsWith('|')) return [];
			const fields = raw.split('|');
			const [, command, who = '', value = '', extra = ''] = fields;
			const slot = slotOf(who);
			const actor = this.active.get(slot);
			const from = fields.find(field => field.startsWith('[from]'))?.slice(6).trim() || '';
			const silent = fields.includes('[silent]');
			const cues = boundaries.has(command) ? this.flush() : [];
			const action = this.action;
			let next;

			switch (command) {
			case 'tier':
				if (/\b(LC|Little Cup)$/i.test(who)) this.intro = 'battle_start_lc';
				if (/\bCustom Game$/i.test(who)) this.intro = 'battle_start_custom';
				if (/\bNC 2000$/i.test(who)) this.intro = 'battle_start_pokecup';
				break;
			case 'rated':
				if (who === 'Tournament battle') this.intro = 'battle_start_tournament';
				break;
			case 'gametype':
				this.singles = who === 'singles';
				break;
			case 'teamsize':
				if (/^p[1-4]$/.test(who) && Number(value) > 0) {
					this.teams.set(who, { size: +value, left: +value });
				}
				break;
			case 'teampreview':
			case 'start':
				// Joining during team selection can replay the preview silently
				// but still leave the actual start of play ahead of us.
				if (skipped && command === 'teampreview') break;
				if (!this.started) next = this.choose(55, this.intro, 'battle_start');
				this.started = true;
				break;
			case 'turn':
				if (+who <= this.turn || !Number.isInteger(+who)) break;
				this.turn = +who;
				next = this.situation();
				this.round = newTurn();
				break;
			case 'upkeep':
				if (this.singles) {
					for (const [position, mon] of this.active) {
						const left = this.teams.get(position.slice(0, 2))?.left;
						if (mon?.fainted && left > 0) next = this.choose(17, left === 1 && 'ko_remaining', 'ko_next');
					}
				}
				break;
			case 'win':
			case 'tie':
				this.ended = true;
				next = this.choose(100, this.timedOut && 'time_out', 'battle_end');
				break;
			case 'inactive':
				next = this.timer(who, value);
				break;
			case '-message':
				if (/ lost due to inactivity\.$|^All players are inactive\.$/.test(who)) this.timedOut = true;
				break;
			case 'switch':
			case 'drag':
			case 'replace':
			case 'detailschange':
				if (slot && value) next = this.sendOut(command, who, value, extra, metadata, effect(from));
				break;
			case 'swap': {
				const dest = slotOf(value) || (/^[0-2]$/.test(value) && who.slice(0, 2) + 'abc'[value]);
				if (dest && slot) {
					this.active.set(slot, this.active.get(dest));
					this.active.set(dest, actor);
				}
				break;
			}
			case 'move':
				if (slot && value) {
					action.miss = fields.includes('[miss]');
					next = this.move(slot, value, extra, metadata, fields.includes('[still]'));
				}
				break;
			case 'cant':
				if (slot) next = this.cant(slot, effect(value));
				break;
			case 'faint':
				if (slot) this.faint(slot);
				break;
			case '-damage':
			case '-heal':
			case '-sethp':
				this.health(command, slot, value, from, fields, silent);
				if (command === '-sethp' && extra && fields[5]) {
					const second = this.active.get(slotOf(extra));
					if (second) second.hp = hpRatio(fields[5]);
				}
				break;
			case '-status':
			case '-curestatus':
				if (actor) actor.status = command === '-status' ? value : '';
				if (!silent) this.status(command, slot, value, from);
				break;
			case '-weather': {
				const weather = weatherNames.get(id(who));
				if (!silent) {
					if (who === 'none' && this.weather) this.offer(53, this.weather + '_end');
					else if (weather && fields.includes('[upkeep]')) this.offer(16, weather + '_continues');
					else if (weather) this.offer(58, weather + '_start');
				}
				this.weather = weather;
				break;
			}
			default:
				if (command === '-start' && actor && /^perish[0-3]$/.test(value)) actor.perish = true;
				if (!silent && command.startsWith('-')) {
					this.minor(command, slot, effect(value), extra, from, fields);
				}
			}
			return cues.concat(this.emit(next));
		}

		sendOut(command, who, details, condition, types, source) {
			const slot = slotOf(who);
			const side = slot.slice(0, 2);
			const old = this.active.get(slot);
			const species = details.split(',')[0];
			const key = side + who.slice(3) + '|' + species;
			const first = !this.visits.has(key);
			const level = +(details.match(/, L(\d+)/)?.[1] || 100);
			const changed = command === 'replace' || command === 'detailschange';
			const mon = changed && old ? old : { entered: this.turn };
			const hp = hpRatio(condition);
			if (command !== 'detailschange' || hp !== undefined) {
				mon.hp = hp;
				mon.status = condition.split(' ')[1];
			}
			mon.level = level;
			const tera = details.match(/, tera:([A-Za-z]+)/)?.[1];
			mon.types = tera ? [tera] : Array.isArray(types) ? types : [];
			this.active.set(slot, mon);
			this.visits.add(key);
			if (changed) return;

			const team = this.teams.get(side);
			const foe = this.singles ? this.active.get(otherSide(side) + 'a') : null;
			const replacement = old?.fainted;
			const voluntary = this.turn && !replacement && command === 'switch' && !source;
			const double = voluntary && this.round.switchSide && this.round.switchSide !== side;
			if (voluntary) this.round.switchSide = side;
			const name = first && this.choose(40, 'pokemon:' + id(species), 'pokemon:' + id(species.split('-')[0]));
			if (command === 'drag') return this.choose(55, source === 'whirlwind' && 'switch_blown', 'switch_forced');
			if (source === 'batonpass' || old?.baton) return this.choose(55, 'switch_baton_pass');
			if (old?.perish && !replacement) return this.choose(55, 'perish_switch');
			if (double) return this.choose(52, 'switch_double');
			if (source === 'teleport') return this.choose(50, 'switch_flee');
			if (!this.turn) return name || this.choose(22, 'send');
			if (team?.size > 1 && team.left === 1 && replacement) return this.choose(58, 'send_last');
			if (voluntary && old?.entered && old.entered === this.turn - 1) return this.choose(48, 'switch_again');
			if (name) return name;
			const other = this.teams.get(otherSide(side));
			return this.choose(40,
				mon.status && 'send_' + (mon.status === 'tox' ? 'psn' : mon.status),
				mon.hp < 0.2 && 'send_low',
				level > foe?.level * 1.2 && 'send_strong',
				this.singles && team?.size === other?.size && team?.left + 2 === other?.left && 'send_behind',
				foe?.hp > 0 && foe.hp < 0.1 && 'send_opportunity',
				mon.hp < 0.5 && 'send_weakened',
				!first && 'send_return',
				replacement ? 'switch_replace' : 'switch', 'send');
		}

		move(slot, move, target, category, preparing) {
			const raw = id(move.replace(/^Z-/, '').replace(/^Hidden Power .+$/, 'Hidden Power'));
			const name = aliases.get(raw) || raw;
			const user = this.active.get(slot);
			const foe = this.active.get(slotOf(target));
			const repeated = user?.lastMove === name && user?.prepared !== name;
			const first = !this.usedMoves.has(name);
			this.usedMoves.add(name);
			this.action.move = name;
			this.action.source = slot;
			if (user) {
				user.lastMove = name;
				user.baton = name === 'batonpass';
				user.cant = '';
			}
			this.round.moves++;
			if (name === 'struggle' && first) return this.choose(52, 'no_moves', 'move:struggle');
			if (name === 'struggle' && !this.recent.has('move:struggle')) return this.choose(40, 'move:struggle');
			if (first && this.hasCue('move:' + name)) return this.choose(40, 'move:' + name);
			const attack = category === 'Physical' || category === 'Special';
			const finisher = attack && !preparing && !nonFinishers.has(name) && this.singles &&
				target.startsWith(otherSide(slot.slice(0, 2))) && foe?.hp > 0 && foe.hp < 0.2 &&
				this.teams.get(target.slice(0, 2))?.left === 1;
			return this.choose(28,
				this.turn === 1 && this.round.moves === 1 && 'move_first',
				this.turn === 1 && this.round.moves === 2 && 'move_reply',
				finisher && 'move_finisher',
				repeated && 'move_repeat',
				attack && this.round.damage.has(slot) && 'move_counter',
				attack && 'move_attack', 'move_unknown');
		}

		cant(slot, reason) {
			const actor = this.active.get(slot);
			const both = this.singles && this.round.cant && this.round.cant !== slot;
			this.round.cant = slot;
			if (reason === 'slp' && actor?.slept === this.turn) return;
			const again = actor?.cant === reason;
			if (actor) {
				actor.cant = reason;
				actor.result = undefined;
			}
			return this.choose(55, reason === 'flinch' && 'flinch', reason === 'nopp' && 'no_pp',
				reason === 'attract' && 'attract', both && 'cant_both', again && 'cant_again', 'cant_' + reason);
		}

		health(command, slot, condition, from, fields, silent) {
			const source = effect(from);
			const actor = this.active.get(slot);
			const before = actor?.hp;
			const after = hpRatio(condition);
			if (after === undefined) return;
			if (actor) actor.hp = after;
			if (source === 'revivalblessing') {
				const team = this.teams.get(fields[2].slice(0, 2));
				if (team && team.left < team.size) team.left++;
			}
			if (silent) return;
			const { move, hits } = this.action;
			if (command === '-sethp') {
				if (source === 'painsplit' || move === 'painsplit') this.offer(62, 'pain_split');
				return;
			}
			if (command === '-heal') {
				if (source === 'leftovers') this.offer(18, 'item_leftovers');
				else if (source === 'berryjuice') this.offer(66, 'item_berryjuice');
				else if (from.startsWith('item:')) this.offer(61, 'item_heal');
				else if (move === 'present') this.offer(63, 'present_heal');
				else if (source === 'grassyterrain' || source === 'aquaring' || source === 'ingrain') this.offer(16, 'heal');
				else if (source !== 'drain') this.offer(45, 'heal');
				return;
			}

			if (!slot) return;
			if (from) {
				if (source === 'spikes') this.offer(56, 'send_spikes');
				else if (source === 'stealthrock' || source === 'steelsurge') this.offer(55, 'send_hazard');
				else if (source === 'confusion') {
					this.action.confused = slot;
					this.offer(60, 'confusion_hit');
				} else if (source === 'sandstorm') this.offer(29, 'sand_damage');
				else if (fields.includes('[partiallytrapped]')) this.offer(38, 'trap_damage');
				else if (source === 'curse' || source === 'nightmare') this.offer(47, source + '_damage');
				else if (after < 0.2) this.offer(25, 'residual');
			} else if (move && slot !== this.action.source) {
				// The target in |move| is only a hint for spread moves. Match
				// each damage report to the actual slot, not the side's lead.
				const hit = hits.get(slot) || {};
				if (!hit.count) hit.before = before;
				hit.after = after;
				hit.count = (hit.count || 0) + 1;
				hits.set(slot, hit);
				if (before > after) this.round.damage.set(slot, (this.round.damage.get(slot) || 0) + before - after);
			}
		}

		status(command, slot, status, from) {
			const actor = this.active.get(slot);
			if (command === '-curestatus') {
				this.offer(59, from.startsWith('item:') && 'item_cure',
					status === 'slp' && actor?.slept === this.turn && 'cure_slp_quick',
					status === 'slp' && this.turn - actor?.slept >= 5 && 'cure_slp_long',
					'cure_' + status, 'cure');
				if (actor && status === 'slp') actor.woke = this.turn;
			} else if (status === 'slp') {
				this.offer(63, (effect(from) === 'rest' || this.action.move === 'rest') && 'rest',
					this.turn - actor?.woke <= 2 && 'status_slp_again', 'status_slp');
				if (actor) actor.slept = this.turn;
			} else {
				this.offer(63, 'status_' + status);
			}
		}

		minor(command, slot, value, extra, from, fields) {
			const action = this.action;
			const actor = this.active.get(slot);
			const source = effect(from);
			switch (command) {
			case '-miss':
				action.miss = true;
				break;
			case '-fail':
			case '-notarget':
				action.fail = true;
				break;
			case '-immune':
				this.offer(49, 'no_effect');
				break;
			case '-crit':
			case '-resisted':
			case '-supereffective':
				if (slot) {
					const hit = action.hits.get(slot) || {};
					hit[command.slice(1)] = true;
					action.hits.set(slot, hit);
				}
				break;
			case '-ohko':
				action.ohko = true;
				break;
			case '-hitcount':
				if (+value > 1) this.offer(54, 'move_multi');
				break;
			case '-block':
				this.offer(61, fields[3]?.startsWith('item:') && 'item_protect', 'blocked');
				break;
			case '-ability':
				if (value === 'sturdy' && action.move && !from) this.offer(69, 'survived');
				break;
			case '-activate':
				if (guards.has(value)) this.offer(59, 'blocked');
				if (partialTraps.has(value)) this.offer(57, 'trap_start');
				if (value === 'confusion') this.offer(26, 'confusion_active');
				if (value === 'destinybond') action.destiny = true;
				if (value === 'endure') this.offer(69, 'endured_hit');
				if (value === 'sturdy' || value === 'focusband') this.offer(69, 'survived');
				break;
			case '-singleturn':
				if (guards.has(value)) this.offer(45, 'protect');
				break;
			case '-start':
				if (value === 'confusion' && action.move === 'swagger') this.offer(64, 'swagger');
				if (value === 'perish1' || value === 'perish0') this.offer(66, 'perish_' + value.at(-1));
				if (value === 'leechseed' || value === 'taunt') this.offer(49, 'success');
				if (value === 'typechange' && actor) actor.types = extra.startsWith('[') ? [] : extra.split('/');
				if (value === 'typeadd' && actor) actor.types = actor.types.concat(extra);
				break;
			case '-end':
				if (fields.includes('[partiallytrapped]')) this.offer(51, 'trap_end');
				if (value === 'leechseed' && source.endsWith('spin')) this.offer(61, 'spin_seed');
				break;
			case '-sideend':
				if (value === 'spikes' && source.endsWith('spin')) this.offer(61, 'spin_spikes');
				break;
			case '-fieldactivate':
				if (action.move === 'perishsong' && this.singles && this.active.get('p1a')?.perish && this.active.get('p2a')?.perish) {
					this.offer(65, 'perish_3');
				}
				break;
			case '-prepare':
				if (value === 'fly' || value === 'dig') {
					this.offer(53, actor?.prepared === value && value + '_again', value);
					if (actor) actor.prepared = value;
				} else {
					this.offer(46, 'charge');
				}
				break;
			case '-item':
				if (['thief', 'covet', 'magician', 'pickpocket'].includes(source)) this.offer(64, 'item_stolen');
				break;
			case '-enditem':
				if (from) break; // knocked off, stolen, etc.
				if (value === 'focussash' || value === 'focusband') this.offer(69, 'survived');
				else if (fields.includes('[weaken]')) this.offer(62, 'item_protect');
				else if (fields.includes('[eat]') || value === 'berryjuice') {
					this.offer(65, 'item_' + value);
					if (cureBerries.has(value)) this.offer(65, 'item_cure');
					this.offer(47, 'item_used');
				} else if (value === 'whiteherb' || value === 'powerherb') this.offer(47, 'item_used');
				break;
			case '-boost':
			case '-unboost':
			case '-setboost': {
				if (!slot || !+extra) break;
				const up = command === '-boost' || (command === '-setboost' && +extra > 0);
				const kind = up ? 'boost' : 'unboost';
				const key = slot + kind;
				const stats = action.stats.get(key) || new Set();
				stats.add(value);
				action.stats.set(key, stats);
				this.round.changes.add(slot);
				if (up) this.round.boosts.add(slot);
				if (action.move === 'bellydrum' && up) this.offer(65, 'belly_drum');
				if (action.move === 'curse' && !up && value === 'spe') this.offer(65, 'curse_boost');
				if (stats.size >= 5 && up) this.offer(64, 'boost_all');
				if (stats.size > 1) this.offer(58, kind + '_multi');
				const again = actor?.[kind] === this.turn - 1;
				this.offer(55, again && kind + '_again',
					this.recent.has(kind + '_' + value) && (up ? 'boost' : 'stat_change'),
					kind + '_' + value, 'stat_change');
				if (actor) actor[kind] = this.turn;
				break;
			}
			case '-clearallboost': this.offer(58, 'clear_stats'); break;
			case '-copyboost': this.offer(58, 'copy_stats'); break;
			case '-transform':
				if (actor) actor.types = this.active.get(slotOf(fields[3]))?.types || [];
				this.offer(61, 'transform');
				break;
			case '-formechange':
				if (actor) actor.types = [];
				break;
			case '-cureteam': this.offer(61, 'cure_team'); break;
			case '-nothing': this.offer(53, 'splash'); break;
			case '-terastallize':
				if (actor) actor.types = [fields[3]];
				this.offer(29, 'reaction');
				break;
			case '-mega':
			case '-zpower':
			case '-primal':
				this.offer(29, 'reaction');
				break;
			}
			const fixed = effects[command]?.[value];
			if (typeof fixed === 'string') this.offer(60, fixed);
		}

		faint(slot) {
			const actor = this.active.get(slot);
			if (actor?.fainted || this.action.faints.includes(slot)) return;
			this.action.faints.push(slot);
			if (actor) {
				actor.hp = 0;
				actor.fainted = true;
			}
			const team = this.teams.get(slot.slice(0, 2));
			if (team?.left) team.left--;
			this.round.faints++;
		}

		knockout(slot) {
			const action = this.action;
			const actor = this.active.get(slot);
			const hit = action.hits.get(slot);
			const team = this.teams.get(slot.slice(0, 2));
			const attacker = this.active.get(action.source);
			const singleHit = hit?.count === 1 && hit.before === 1 && hit.after === 0;
			const outleveled = singleHit && attacker?.level > actor?.level * 1.2;
			const long = this.turn - actor?.entered >= 13;
			this.round.ohko ||= singleHit;
			this.round.double ||= action.faints.length === 2;
			this.offer(85,
				action.faints.length > 1 && action.destiny && 'ko_together',
				action.faints.length === 2 && 'ko_double',
				action.ohko && 'attack_ohko',
				slot === action.source && ['explosion', 'selfdestruct', 'mistyexplosion'].includes(action.move) && 'explode',
				slot === action.confused && 'ko_self',
				this.turn === 1 && singleHit && 'ko_firstturn_ohko',
				this.turn === 1 && 'ko_firstturn',
				team?.size >= 2 && !team.left && 'ko_last',
				outleveled && (this.recent.has('ko_level') ? 'ko_easy' : 'ko_level'),
				singleHit && 'ko_ohko',
				long && hit?.before < 0.31 && hit.after === 0 && 'ko_lighthit',
				long && 'ko_longlived', 'ko');
		}

		impact(slot, hit) {
			if (!hit.count) return;
			// Stadium 2 floors positive damage to an integer percent (minimum 1).
			// The epsilon avoids moving exactly 31% down a tier after subtraction.
			const damage = Math.max(1, Math.floor((hit.before - hit.after) * 100 + 1e-8));
			if (hit.after > 0 && hit.after < 0.05) this.offer(65, 'attack_redhealth');
			if (hit.crit && hit.supereffective && damage >= 30) {
				if (this.turn === 1) this.offer(64, 'attack_strong_firstturn');
				if (this.active.get(slot)?.entered >= this.turn - 1) this.offer(63, 'switch_bad');
				this.offer(62, 'attack_crit_super');
			}
			if (hit.crit && (damage >= 31 || hit.before === undefined)) this.offer(62, 'attack_crit');
			if (hit.supereffective) this.offer(59, damage < 31 && 'attack_weak_super', 'supereffective');
			if (hit.resisted) this.offer(57, damage >= 71 && 'attack_strong_nve', 'not_very_effective');
			if (damage >= 71) this.offer(56, 'attack_strong');
			this.offer(50, damage < 31 && 'attack_lighthit', 'attack');
		}

		// A new major action, a message spacer, or reaching the end of the
		// animation queue (including mid-turn choice requests) closes a batch.
		flush() {
			const action = this.action;
			// Some older logs have a zero-HP report but no separate faint line.
			for (const [slot, hit] of action.hits) {
				if (hit.after === 0) this.faint(slot);
			}
			if (action.faints.length) {
				this.knockout(action.faints[0]);
			} else {
				for (const [slot, hit] of action.hits) this.impact(slot, hit);
			}
			const user = this.active.get(action.source);
			if (action.move) {
				let result;
				if ((action.miss || action.fail) && !action.hits.size) {
					result = action.miss ? 'miss' : 'fail';
					if (action.miss) this.round.misses.add(action.source);
					this.offer(48, action.move === 'present' && 'present_fail',
						user?.result === result && result + '_again', result);
				}
				if (user) {
					user.result = result;
					if (result) user.baton = false;
				}
			}
			this.action = newAction();
			return this.emit(action.best);
		}

		situation() {
			const p1 = this.active.get('p1a');
			const p2 = this.active.get('p2a');
			if (!this.singles || !p1 || !p2) return;
			if (this.turn === 1) return this.choose(15, 'turn_start');
			const a = this.teams.get('p1')?.left;
			const b = this.teams.get('p2')?.left;
			const round = this.round;
			const high = Math.max(p1.hp, p2.hp);
			const low = Math.min(p1.hp, p2.hp);
			const heavy = round.damage.get('p1a') >= 0.31 && round.damage.get('p2a') >= 0.31;
			const different = p1.types.length && p2.types.length && !p1.types.some(type => p2.types.includes(type));
			const levelGap = Math.max(p1.level, p2.level) > Math.min(p1.level, p2.level) * 1.2;
			const score = round.faints && a <= 3 && b <= 3 && 'score_' + a + b;
			const bothMissed = round.misses.size === 2;
			const missedAgain = this.bothMissed && bothMissed;
			this.bothMissed = bothMissed;
			if (round.double) return this.choose(20, 'turn_doubleko', 'turn_surprise', score);
			if (round.faints) {
				return this.choose(20, score, round.ohko && 'turn_ohko',
					Math.abs(a - b) >= 2 && this.turn < 7 && 'turn_sweep',
					Math.abs(a - b) >= 2 && 'turn_behind', 'turn_general');
			}
			return this.choose(15, missedAgain && 'turn_miss_again', bothMissed && 'turn_miss',
				round.boosts.size >= 2 && 'turn_boost', round.changes.size >= 2 && 'turn_stats',
				round.switchSide && 'turn_switch', [p1.status, p2.status].includes('slp') && 'turn_slp',
				[p1.status, p2.status].includes('frz') && 'turn_frz',
				heavy && this.turn === 2 && 'turn_opening', heavy && 'turn_heavy',
				high < 0.2 && a === 1 && b === 1 && 'turn_close', high < 0.2 && 'turn_low',
				high >= 0.71 && low < 0.2 && a === 1 && b === 1 && 'turn_end',
				high >= 0.71 && low < 0.2 && 'turn_gap',
				low >= 0.71 && high < 1 && 'turn_fresh', levelGap && 'turn_level',
				this.turn === 2 && 'turn_early', different && 'turn_different',
				round.damage.size === 0 && round.moves >= 2 && 'turn_quiet',
				this.turn % 5 === 0 && 'turn_tip', this.turn % 3 === 0 && 'turn_general');
		}

		timer(text, total) {
			// Showdown has player clocks, not a single match clock. Only the
			// private "sec total" reading provides a useful fraction of the bank.
			const seconds = /^\s*(\d+) sec total/.exec(total);
			let key;
			if (/^Time left:/.test(text) && seconds) {
				const left = +seconds[1];
				this.clock = Math.max(this.clock || 0, left);
				const fraction = left / this.clock;
				if (fraction > 0.70 && fraction < 0.90) key = 'time_plenty';
				if (fraction > 0.45 && fraction <= 0.50) key = 'time_half';
				if (fraction > 0 && fraction < 0.15) key = 'time_almost';
			} else {
				const match = / has (\d+) seconds left(?: this turn)?\.$/.exec(text);
				if (!match) return;
				if (+match[1] <= 10) key = 'time_almost';
				else if (text.endsWith('left.')) return this.choose(12, 'turn_idle');
			}
			if (key && !this.recent.has(key)) return this.choose(key === 'time_almost' ? 50 : 18, key);
		}
	};
})();

if (typeof module !== 'undefined') module.exports = AnnouncerCommentary;
