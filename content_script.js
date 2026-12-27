// Isolated world. Only local catalogue entries can become audio URLs.
(() => {
	'use strict';
	const sessions = new WeakMap();
	let player;
	let muted = false;
	const settings = new AnnouncerSettings(values => {
		player?.configure(values);
		renderVolume(values);
	});
	Promise.all([loadRecordings(), settings.ready]).then(([recordings]) => {
		player = new AnnouncerPlayer(recordings, lower => {
			window.dispatchEvent(new CustomEvent('ps-announcer:duck', {detail: lower}));
		});
		player.configure(settings);
	}).catch(error => console.warn('Showdown Announcer could not start', error));

	window.addEventListener('ps-announcer:battle', ({target: frame, detail}) => {
		if (!detail || !chrome.runtime?.id) return;
		const {type, line, info, last, skipped, audible} = detail;
		if (type === 'mute') {
			muted = !!detail.muted;
			if (muted) player?.stop();
			renderVolume(settings);
			return;
		}
		if (!player || !(frame instanceof Element)) return;
		if (type === 'reset' || type === 'stop') {
			player.stop(frame);
			if (type === 'reset') sessions.delete(frame);
			return;
		}
		if (type !== 'line' || typeof line !== 'string' || line.length > 4096) return;
		if (!sessions.has(frame)) {
			sessions.set(frame, new AnnouncerCommentary(id => Object.hasOwn(player.clips, id)));
		}
		const engine = sessions.get(frame);
		const cues = engine.line(line, info, skipped);
		if (last) cues.push(...engine.flush());
		if (audible && !muted && !document.hidden) {
			if (/^\|(move|switch|drag|cant|win|tie)(?:\||$)/.test(line)) player.cancelIdle(frame);
			player.offer(frame, cues);
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) player?.stop();
	});
	window.addEventListener('pagehide', () => player?.stop());

	// Both the classic and new clients build the sound menu on demand.
	const selector = 'p.music-volume, input[name=musicvolume], input[name=mute]';
	function installVolume(row) {
		if (!row || row.parentElement?.querySelector('.ps-announcer-volume')) return;
		const container = document.createElement('p');
		container.className = 'ps-announcer-volume volume';
		const label = document.createElement('label');
		label.className = 'optlabel';
		const value = document.createElement('span');
		value.className = 'value';
		label.append('Announcer ', value);
		const slider = document.createElement('input');
		slider.type = 'range';
		slider.id = label.htmlFor = 'ps-announcer-volume';
		slider.min = '0';
		slider.max = '100';
		slider.setAttribute('aria-label', 'Announcer volume');
		slider.addEventListener('input', event => {
			if (event.isTrusted) settings.save({volume: slider.valueAsNumber});
		});
		container.append(label, slider);
		row.after(container);
		renderVolume(settings);
	}

	function renderVolume({volume}) {
		for (const row of document.querySelectorAll('.ps-announcer-volume')) {
			const slider = row.querySelector('input');
			const value = row.querySelector('.value');
			if (!slider || !value) continue;
			slider.value = volume;
			slider.disabled = muted;
			value.textContent = muted ? '(muted)' : volume + '%';
		}
	}

	new MutationObserver(records => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node.nodeType !== Node.ELEMENT_NODE) continue;
				const anchor = node.matches(selector) ? node : node.querySelector(selector);
				if (!anchor) continue;
				// The new client removes all three ranges while muted.
				const row = anchor.name === 'mute' ?
					anchor.closest('.pad')?.querySelectorAll('p.volume')[1] : anchor.closest('p');
				installVolume(row);
			}
		}
	}).observe(document, {childList: true, subtree: true});
})();
