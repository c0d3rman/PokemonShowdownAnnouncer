'use strict';

const volume = document.querySelector('#volume');
const percent = document.querySelector('#percent');
const duck = document.querySelector('#duck');
const sample = document.querySelector('#sample');
const reset = document.querySelector('#reset');
const alertBox = document.querySelector('[role=alert]');
let preview;

const settings = new AnnouncerSettings(values => {
	volume.disabled = duck.disabled = reset.disabled = false;
	volume.value = values.volume;
	percent.value = values.volume + '%';
	duck.checked = values.duck;
	sample.disabled = !preview || !values.volume;
	preview?.configure(values);
});
volume.addEventListener('input', () => settings.save({volume: volume.valueAsNumber}));
duck.addEventListener('change', () => settings.save({duck: duck.checked}));
reset.addEventListener('click', () => settings.save(AnnouncerSettings.defaults));

Promise.all([loadRecordings(), settings.ready]).then(([recordings]) => {
	preview = new AnnouncerPlayer(recordings, () => {});
	preview.configure(settings);
	sample.disabled = !settings.volume;
	sample.addEventListener('click', () => {
		preview.stop();
		preview.offer(document, [{id: 'supereffective', priority: 50}]);
	});
}).catch(() => {
	alertBox.textContent = 'Could not load the announcer settings or recordings.';
});
