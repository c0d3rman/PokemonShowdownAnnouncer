// Keep the original, uncompressed recordings usable in an unpacked checkout.
// Release builds use the same catalogue with compressed file paths.
async function loadRecordings() {
	const [clips, levels] = await Promise.all(['assetMap', 'levels'].map(async name => {
		const response = await fetch(chrome.runtime.getURL('assets/' + name + '.json'));
		if (!response.ok) throw new Error('Could not read ' + name);
		return response.json();
	}));
	return {clips, levels};
}

class AnnouncerPlayer {
	constructor({clips, levels}, duckMusic, createAudio = () => new Audio()) {
		this.clips = clips;
		this.levels = levels;
		this.duckMusic = duckMusic;
		this.createAudio = createAudio;
		this.history = [];
		this.queue = [];
		this.lastIdle = -Infinity;
		this.volume = 0;
		this.current = null;
	}

	// Match Showdown's perceived-loudness curve. Level each line to -14 LUFS
	// before applying the slider, capping at the original recording's gain.
	gain(path) {
		if (!this.volume) return 0;
		const level = this.levels[path.split('/').pop()] ?? -14;
		const dB = 10 * Math.log2(this.volume / 100) - 14 - level;
		return Math.min(1, 10 ** (dB / 20));
	}

	configure({volume, duck}) {
		this.volume = volume;
		this.duck = duck;
		if (!volume) return this.stop();
		if (this.current) {
			this.current.audio.volume = this.gain(this.current.path);
			if (this.current.started) this.duckMusic(duck);
		}
	}

	// Stadium 2 picks an unseen variant or falls back to the least recent.
	// Fixed calls (including move and species names) bypass this ring.
	choose(paths) {
		if (paths.length === 1) return paths[0];
		const fresh = paths.filter(path => !this.history.includes(path));
		if (fresh.length) return fresh[Math.floor(Math.random() * fresh.length)];
		return this.history.find(path => paths.includes(path));
	}

	cancelIdle(room) {
		if (this.room !== room) return;
		clearTimeout(this.idleTimer);
		this.idle = null;
	}

	offer(room, cues) {
		if (!this.volume || !cues.length) return;
		if (this.room !== room) this.stop();
		this.room = room;
		const now = performance.now();
		this.queue = this.queue.filter(entry => entry.expires > now);
		for (const {id, priority} of cues) {
			if (!Object.hasOwn(this.clips, id)) continue;
			if (priority <= 20) {
				// Situation calls belong in a lull between actions. Give a KO
				// time to finish, but cancel if play has already moved on.
				if (now - this.lastIdle < 12000) continue;
				this.cancelIdle(room);
				this.idle = {id, expires: now + 6000};
				this.idleTimer = setTimeout(() => {
					this.idle.ready = true;
					if (!this.current && !this.timer) this.next();
				}, 1500);
				continue;
			}
			this.cancelIdle(room);
			if (this.queue.some(entry => entry.id === id)) continue;
			// An outcome supersedes earlier minor reactions. Keep at most
			// two waiting calls, so a spread attack can't narrate the next turn.
			this.queue = this.queue.filter(entry => entry.priority >= 70 || entry.priority > priority);
			const lifetime = priority === 100 ? 10000 : priority >= 70 ? 4500 : 1900;
			this.queue.push({id, priority, expires: now + lifetime});
			if (this.queue.length > 2) {
				const lowest = Math.min(...this.queue.map(entry => entry.priority));
				this.queue.splice(this.queue.findIndex(entry => entry.priority === lowest), 1);
			}
		}
		if (!this.current && !this.timer && this.queue.length) {
			// Coalesce simultaneous results without delaying the battle.
			this.timer = setTimeout(() => this.next(), 45);
		}
	}

	next() {
		this.timer = null;
		const now = performance.now();
		this.queue = this.queue.filter(entry => entry.expires > now);
		let entry = this.queue.shift();
		if (!entry && this.idle?.ready) {
			if (this.idle.expires > now) {
				entry = this.idle;
				this.lastIdle = now;
			}
			this.idle = null;
		}
		if (!entry) {
			this.duckMusic(false);
			return;
		}
		const {id} = entry;
		const paths = this.clips[id];
		const path = this.choose(paths);
		const audio = this.createAudio();
		this.current = {audio, path, started: false};
		const done = () => {
			if (this.current?.audio !== audio) return;
			this.release();
			this.next();
		};
		audio.onended = audio.onerror = done;
		audio.onplaying = () => {
			if (this.current?.audio !== audio || this.current.started) return;
			this.current.started = true;
			if (paths.length > 1) {
				this.history = this.history.filter(old => old !== path);
				this.history.push(path);
				if (this.history.length > 24) this.history.shift();
			}
			this.duckMusic(this.duck);
		};
		audio.volume = this.gain(path);
		audio.src = chrome.runtime.getURL(path.split('/').map(encodeURIComponent).join('/'));
		this.timeout = setTimeout(done, 15000);
		// A blocked autoplay request should not trigger more attempts for
		// every queued call. A future action can try again after a click.
		audio.play().catch(error => {
			if (this.current?.audio !== audio) return;
			if (error.name === 'NotAllowedError') this.stop();
			else done();
		});
	}

	release() {
		clearTimeout(this.timeout);
		if (!this.current) return;
		const {audio} = this.current;
		this.current = null;
		audio.onended = audio.onerror = audio.onplaying = null;
		audio.pause();
	}

	stop(room) {
		if (room && this.room !== room) return;
		this.cancelIdle(this.room);
		this.queue.length = 0;
		this.room = null;
		clearTimeout(this.timer);
		this.timer = null;
		this.release();
		this.duckMusic(false);
	}
}

if (typeof module !== 'undefined') module.exports = AnnouncerPlayer;
