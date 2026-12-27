// Runs in Showdown's main world. Observe the animation engine, leaving the
// network receiver, battle log and Showdown's own subscriptions intact.
(() => {
	'use strict';

	// The standalone extension and Guzztool share this page hook.
	const installed = Symbol.for('ps-announcer:installed');
	if (window[installed]) return;
	window[installed] = true;

	const commands = new Set([
		'', 'teampreview', 'start', 'gametype', 'tier', 'teamsize', 'rated', 'turn', 'upkeep',
		'inactive', 'inactiveoff', 'move', 'cant', 'switch', 'drag', 'replace', 'detailschange',
		'swap', 'faint', 'win', 'tie',
	]);

	function send({frame = window, ...detail}) {
		// Use the frame as the event target. DOM nodes in CustomEvent.detail
		// cannot be cloned into Chrome's isolated extension world.
		frame.dispatchEvent(new CustomEvent('ps-announcer:battle', {detail, bubbles: true}));
	}

	// Don't let a change to the client's internals interrupt a battle.
	let warned = false;
	function report(error) {
		if (warned) return;
		warned = true;
		console.warn('Showdown Announcer could not observe a client event', error);
	}

	function observe(object, method, callback, before = false) {
		const original = object?.[method];
		if (typeof original !== 'function') return;
		object[method] = function (...args) {
			if (before) {
				try { callback(this, ...args); } catch (error) { report(error); }
			}
			const result = original.apply(this, args);
			if (!before) {
				try { callback(this, ...args); } catch (error) { report(error); }
			}
			return result;
		};
	}

	function foreground(battle) {
		// The classic client can put battles in the right-hand pane.
		const app = window.app;
		const selected = app?.curRoom?.battle || app?.curSideRoom?.battle;
		if (selected) return selected === battle;
		if (app?.rooms?.[battle.roomid]) return false;
		const ps = window.PS;
		const active = ps?.room?.battle || ps?.leftRoom?.battle || ps?.rightRoom?.battle;
		return active ? active === battle : !!battle.scene.$frame[0]?.getClientRects().length;
	}

	function relay(battle, line, silent, last) {
		const frame = battle.scene.$frame?.[0];
		if (!frame || typeof line !== 'string' || line[0] !== '|') return;
		const [command, , name] = line.slice(1).split('|', 3);
		// Never forward chat, requests or the rest of the room data.
		if (!commands.has(command) && !/^-[a-z]+$/.test(command)) return;
		if (command === '-hint') return;
		if (command === '-message' && !/( lost due to inactivity\.|\|All players are inactive\.)$/.test(line)) return;
		let info;
		if (command === 'move') {
			info = battle.dex?.moves?.get(name)?.category;
		} else if (['switch', 'drag', 'replace', 'detailschange'].includes(command)) {
			info = battle.dex?.species?.get(name?.split(',')[0])?.types;
		}
		send({type: 'line', frame, line, info, last, skipped: silent, audible: !silent && foreground(battle) && !muted()});
	}

	function attachBattle(proto) {
		// With animations disabled Showdown uses the same seek API to finish
		// each live update as it uses for replay navigation and reconnects.
		const fast = new WeakSet();
		const refresh = new WeakMap();
		const run = proto.run;
		proto.run = function (line, preempt) {
			const step = this.currentStep;
			const silent = this.paused || (this.seeking != null && !fast.has(this));
			const catchup = !preempt && this.preemptStepQueue?.[0] === line;
			const result = run.apply(this, arguments);
			// A forced refresh can redraw the opening while translation
			// data loads. Preserve the current voice and skip the same steps.
			if (refresh.has(this)) {
				if (step < refresh.get(this)) return result;
				refresh.delete(this);
			}
			// Showdown decrements currentStep and retries after closing the
			// message bar. Announce only after a step has actually run.
			if (!catchup && this.currentStep === step) {
				try {
					relay(this, line, silent, !preempt && step === this.stepQueue.length - 1);
				} catch (error) { report(error); }
			}
			return result;
		};
		for (const method of ['pause', 'seekTurn', 'resetStep', 'destroy']) {
			observe(proto, method, (battle, turn, forceReset) => {
				fast.delete(battle);
				if (method === 'seekTurn' && forceReset && turn === 0 && battle.turn === 0) {
					refresh.set(battle, Math.max(battle.currentStep, refresh.get(battle) || 0));
					return;
				}
				if (method === 'resetStep' && refresh.has(battle)) return;
				refresh.delete(battle);
				if (method === 'seekTurn' && turn === Infinity && !forceReset && battle.turn >= 0 &&
					!battle.isReplay && !battle.paused &&
					(window.PS?.prefs?.getBattleSpeed?.() === 'off' || window.Dex?.prefs?.('noanim'))) {
					fast.add(battle);
					return;
				}
				const frame = battle.scene.$frame?.[0];
				if (frame) send({type: method === 'resetStep' || method === 'destroy' ? 'reset' : 'stop', frame});
			}, true);
		}
	}

	function muted() {
		return !!(window.BattleSound?.muted || window.PS?.prefs?.mute);
	}

	function updateMute() {
		if (muted()) fadeMusic(false, true);
		send({type: 'mute', muted: muted()});
	}

	// Only fade the current music element. Don't change saved preferences,
	// effects, or an element whose gain was subsequently changed elsewhere.
	let fading;
	let safety;
	function fadeMusic(lower, immediate = false) {
		clearTimeout(safety);
		const sound = lower && window.BattleSound?.currentBgm?.()?.sound;
		if (fading && (immediate || (lower && fading.sound !== sound))) {
			cancelAnimationFrame(fading.animation);
			if (fading.sound.volume === fading.last) fading.sound.volume = fading.base;
			fading = null;
		}
		if (sound && !sound.paused) {
			fading ||= {sound, base: sound.volume, last: sound.volume};
			safety = setTimeout(() => fadeMusic(false, true), 16000);
		}
		if (!fading) return;
		const track = fading;
		track.lower = lower;
		cancelAnimationFrame(track.animation);
		const from = track.last;
		const target = track.base * (lower ? 0.4 : 1);
		const start = performance.now();
		function tick(now) {
			if (track.sound.volume !== track.last) {
				fading = null;
				return;
			}
			const position = Math.max(0, Math.min(1, (now - start) / (lower ? 75 : 550)));
			track.last = track.sound.volume = position === 1 ? target : from + (target - from) * position;
			if (position < 1) track.animation = requestAnimationFrame(tick);
			else if (!lower) fading = null;
		}
		track.animation = requestAnimationFrame(tick);
	}
	window.addEventListener('ps-announcer:duck', e => fadeMusic(e.detail === true));
	window.addEventListener('pagehide', () => fadeMusic(false, true));
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) fadeMusic(false, true);
	});

	function updateMusic() {
		if (!fading) return;
		fading.base = window.BattleSound.bgmVolume / 100;
		fadeMusic(fading.lower);
	}

	let battle, sound, prefs;
	function install() {
		const proto = window.Battle?.prototype;
		if (typeof proto?.run === 'function' && battle !== proto) {
			battle = proto;
			attachBattle(proto);
		}
		if (window.BattleSound && sound !== window.BattleSound) {
			sound = window.BattleSound;
			observe(sound, 'setMute', updateMute);
			observe(sound, 'setBgmVolume', updateMusic);
			updateMute();
		}
		if (window.PS?.prefs?.subscribe && prefs !== window.PS.prefs) {
			prefs = window.PS.prefs;
			prefs.subscribe(key => {
				// Our subscription can run before BattleSound's. Read the
				// final state after both subscribers have finished.
				if (!key || key === 'mute') queueMicrotask(updateMute);
				if (key === 'musicvolume') queueMicrotask(updateMusic);
			});
			updateMute();
		}
	}
	// Catch parser-loaded scripts before any battle starts, including lazy
	// loads. No timer scanning rooms or list of stale room IDs.
	document.addEventListener('load', e => {
		if (e.target instanceof HTMLScriptElement) install();
	}, true);
	document.addEventListener('DOMContentLoaded', install, {once: true});
	install();
})();
