// Shared by the extension pages and the isolated content script. Only these
// two preferences go into local storage. Battle events stay in the tab.
class AnnouncerSettings {
	static defaults = {volume: 55, duck: true};
	volume = AnnouncerSettings.defaults.volume;
	duck = AnnouncerSettings.defaults.duck;

	constructor(render) {
		this.render = render;
		chrome.storage.local.onChanged.addListener(changes => {
			this.apply(Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.newValue])));
		});
		this.ready = chrome.storage.local.get(AnnouncerSettings.defaults).then(values => this.apply(values));
	}

	apply(values) {
		if ('volume' in values) {
			this.volume = Number.isFinite(values.volume) ?
				Math.max(0, Math.min(100, Math.round(values.volume))) : AnnouncerSettings.defaults.volume;
		}
		if ('duck' in values) {
			this.duck = typeof values.duck === 'boolean' ? values.duck : AnnouncerSettings.defaults.duck;
		}
		this.render(this);
	}

	save(values) {
		this.apply(values);
		return chrome.storage.local.set(values);
	}
}
